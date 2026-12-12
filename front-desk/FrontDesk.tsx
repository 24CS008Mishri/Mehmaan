'use client';

import CoreIndicator from './intelligence/CoreIndicator';
import { robotForRoom } from '../ROS2 Simulation/phase4b/routes';

import DeliveryDesk from '../ROS2 Simulation/phase2/DeliveryDesk';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { orderPhase, orderStatus, StoreProvider, useStore, type Order } from '../lib/store';
import { dispatchStatus } from '../lib/worker-requests';
import { guestOrders, guestOrderStatus } from '../lib/guest-tracking';
import { guestCollectionRecorded } from '../lib/guest-order-policy';
import { deliveryCompleteText, notificationLanguage } from '../lib/voice/notification-languages';
import type { ReplyLocale } from '../lib/voice/languages';
import { departments } from '../lib/service-departments';
import { belongsToStay, chargeForOrder, currentStay, type BillLine } from '../lib/billing';
import { assistantName } from '../lib/pal/contracts';
import { displayOrderItems } from '../lib/order-details';
import { inventoryFor, lineTotal, orderLines } from '../lib/inventory';
import GroundFloorPreview from '../ROS2 Simulation/phase3/GroundFloorPreview';
import { CashConfirmations, ChargeStatus, Checkout, OrderPayment, RoomBill } from './RoomBilling';
import Accounting from './Accounting';
import InventoryOperations from './InventoryOperations';
import GuestMenu, { OrderReview } from './GuestMenu';
import Pal from './Pal';
import { GuestInviteSignIn, Rooms, SignOut, StaySignIn } from './StayAccess';
import { useGuestInviteHash } from './useGuestInviteHash';
import WorkerDashboard from './WorkerDashboard';
import { ReceptionWorkforce } from './WorkforcePanels';
import { useWorkforce, type ReceptionView } from './useWorkforce';

type View = 'Staff' | 'Guest';
const navigationItems = [
  { id: 'voice', label: 'Assistant', icon: 'M12 18v4m-4 0h8M5 11v1a7 7 0 0 0 14 0v-1M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z' },
  { id: 'rooms', label: 'Rooms', icon: 'M4 20h16M6 20V4h12v16M10 12h1' },
  { id: 'menu', label: 'Menu', icon: 'M5 4h14v16H5zm3 4h8m-8 4h8m-8 4h5' },
  { id: 'queue', label: 'Order Queue', icon: 'M5 5h14v14H5zM8 9h8m-8 3h8m-8 3h5' },
  { id: 'fleet', label: 'Fleet', icon: 'M4 8h16v11H4zM12 8V4M8 13h.01M16 13h.01M8 16h8' },
  { id: 'orders', label: 'Orders', icon: 'M4 7l8-4 8 4v10l-8 4-8-4zm0 0l8 4 8-4m-8 4v10' },
  { id: 'bill', label: 'Room bill', icon: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3 5h6m-6 4h6m-6 4h3' },
  { id: 'checkout', label: 'Checkout', icon: 'M11 5H5v14h6m-2-7h11m-4-4 4 4-4 4' },
  { id: 'cash', label: 'Cash confirmations', icon: 'M3 6h18v12H3zm9 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6z' },
  { id: 'accounting', label: 'Accounting', icon: 'M5 4h14v16H5zm3 4h8m-8 4h3m2 0h3m-8 4h3m2 0h3' },
  { id: 'escalations', label: 'Requests', icon: 'M12 9v4m0 4h.01M3 19l9-15 9 15z' },
  { id: 'stock', label: 'Stock', icon: 'M3 6h18v4H3zm2 4v10h14V10M10 14h4' },
  { id: 'workforce', label: 'Workforce', icon: 'M7 4h10v16H7zm2 5h6m-6 4h6' },
] as const;
type Tab = (typeof navigationItems)[number]['id'];

function ReceptionWorkforceTab({ actor }: { actor: string }) {
  const { view, error, send } = useWorkforce<ReceptionView>(actor);
  if (error) return <p role="alert">{error}</p>;
  return view ? <ReceptionWorkforce view={view} actor={actor} send={send} /> : <p>Loading workforce…</p>;
}

function DeskLoading({ issue }: { issue?: string }) {
  if (issue) return <main className="folio-card" role="status">{issue}</main>;

  return (
    <main className="desk-loading">
      <div role="status">
        <span className="talk-sr">Loading Mehmaan</span>
        <span className="desk-loading-dots" aria-hidden="true"><span /><span /><span /></span>
      </div>
    </main>
  );
}

export default function FrontDesk({ hotel }: { hotel: boolean }) {
  const hash = useGuestInviteHash();
  if (hash === null) return <DeskLoading />;
  if (new URLSearchParams(hash.slice(1)).has('guest')) return <GuestInviteSignIn hotel={hotel} />;
  return <StoreProvider><Desk hotel={hotel} /></StoreProvider>;
}

function Desk({ hotel }: { hotel: boolean }) {
  const { hydrated, storageIssue } = useStore();
  return hydrated ? <FleetDesk hotel={hotel} /> : <DeskLoading issue={storageIssue} />;
}

function FleetDesk({ hotel }: { hotel: boolean }) {
  const { actor, storageIssue, guestSessionEnded } = useStore();
  if (actor?.role === 'worker') return <WorkerDashboard key={actor.id} workerId={actor.workerId} />;
  if (actor) return <Dashboard key={actor.role === 'guest' ? actor.id + ':' + actor.room : actor.id} hotel={hotel} />;
  return hotel && !storageIssue ? <StaySignIn ended={guestSessionEnded} /> : <DeskLoading issue={storageIssue} />;
}

function GuestDeliveryUpdate({ orders, conversationLocale }: { orders: Order[]; conversationLocale?: ReplyLocale }) {
  const prior = useRef<Set<string>>(undefined);
  const [completed, setCompleted] = useState<string>();
  const update = useEffectEvent(() => {
    const delivered = orders.filter(guestCollectionRecorded).map(order => order.id);
    const previous = prior.current;
    prior.current = new Set(delivered);
    if (previous) {
      const latest = delivered.find(id => !previous.has(id));
      if (latest) setCompleted(latest);
      else if (completed && !prior.current.has(completed)) setCompleted(undefined);
    }
  });
  useEffect(() => { update(); }, [orders]);
  if (!completed) return null;
  const requested = conversationLocale === 'hi-IN-x-hinglish' ? 'hi-IN' : conversationLocale ?? 'en-IN';
  const locale = deliveryCompleteText[requested] ? requested : 'en-IN';
  return <p className="ops-panel" role="status" lang={locale} dir={notificationLanguage(locale).dir}>{deliveryCompleteText[locale]}</p>;
}

function Dashboard({ hotel }: { hotel: boolean }) {
  const { state, dispatch: apply, getState, hydrated, storageIssue, actor, switchRole, workerRequests, robotStatuses,
    serviceAnalytics, serviceWorkers, request, last, guestLocale } = useStore();
  const search = useSearchParams();
  const staff = actor?.role === 'staff';
  const view: View = staff ? 'Staff' : 'Guest';
  const room = actor?.role === 'guest' ? actor.room ?? '' : '';
  const [navigationOpen, setNavigationOpen] = useState(true);
  const [liveCall, setLiveCall] = useState(false);
  const updateLiveCall = useCallback((active: boolean) => {
    setLiveCall(active);
    if (active && window.matchMedia('(max-width: 700px)').matches) setNavigationOpen(false);
  }, []);
  const [draft, setDraft] = useState<Order>();
  const [notice, setNotice] = useState('');
  const [voicePayment, setVoicePayment] = useState<{ orderId: string; attemptId: string }>();
  const [itemLink, setItemLink] = useState<{ id: string; at: number }>();
  const navItems = navigationItems.filter(({ id }) => staff ? !['bill', 'checkout', 'menu'].includes(id) &&
    (hotel ? !['queue', 'escalations'].includes(id) : !['rooms', 'workforce'].includes(id)) :
    ['voice', 'menu', 'orders', 'fleet', 'bill', 'checkout', 'escalations'].includes(id));
  const tab = navItems.find(({ id }) => id === search.get('tab'))?.id ?? (staff && hotel ? 'rooms' : 'voice');

  function tabHref(destination: Tab, dashboardView: View, paymentId?: string) {
    const params = new URLSearchParams({ tab: destination, view: dashboardView.toLowerCase() });
    if (paymentId) params.set('payment', paymentId);
    return '?' + params.toString();
  }
  function goGuest(destination: Tab, paymentId?: string) {
    window.history.pushState(null, '', tabHref(destination, 'Guest', paymentId));
  }
  function setGuestContext(name: string, value: string) {
    const params = new URLSearchParams(window.location.search);
    if (value) params.set(name, value);
    else params.delete(name);
    window.history.replaceState(null, '', '?' + params.toString());
  }
  function openReceipt(destination: string, options?: { reference?: string; room?: string; itemId?: string }) {
    if (!navItems.some(({ id }) => id === destination)) return;
    const params = new URLSearchParams(tabHref(destination as Tab, view).slice(1));
    if (destination === 'orders' && options?.reference) {
      const charge = chargeForOrder(getState().billing, options.reference);
      if (!staff && charge?.status === 'choice') params.set('payment', options.reference);
      else if (!staff) { params.set('tab', 'fleet'); params.set('order', options.reference); }
    }
    if (destination === 'fleet' && options?.reference) params.set('order', options.reference);
    if (destination === 'stock' && options?.itemId) {
      const id = options.itemId;
      setItemLink((previous) => ({ id, at: (previous?.at ?? 0) + 1 }));
    }
    if (destination === 'accounting' && options?.room) params.set('ledgerRoom', options.room);
    window.history.pushState(null, '', '?' + params.toString());
  }
  async function confirmOrder(order: Order, lines: BillLine[]) {
    const created = await apply({ type: 'PLACE_ORDER', order, expectedLines: lines });
    if (!created) { setNotice('The menu or stock changed. Review the order before confirming.'); return; }
    setDraft(undefined);
    if (chargeForOrder(getState().billing, order.id)?.status === 'choice') setGuestContext('payment', order.id);
    else setNotice('Complimentary order received.');
  }
  function reviewMenuOrder(units: string[]) {
    const lines = orderLines(inventoryFor(getState()), units);
    if (!room || !lines) return;
    setNotice('');
    setDraft({
      id: crypto.randomUUID(), room, stayId: currentStay(getState().billing, room).id,
      items: units, lines, total: lineTotal(lines) / 100, phase: 'QUEUED', eta: '?', createdAt: new Date().toISOString(),
    });
  }
  const navCounts: Partial<Record<Tab, number>> = {
    queue: state.orders.filter(({ id, phase }) =>
      orderPhase(phase) === 'QUEUED' && chargeForOrder(state.billing, id)?.status !== 'choice').length,
    cash: Object.values(state.billing?.attempts ?? {}).filter(({ method, status }) => method === 'cash' && status === 'pending').length,
    orders: state.orders.length, escalations: state.escalations.filter(({ status }) => status !== 'Resolved').length,
    stock: Object.values(inventoryFor(state).items).filter(({ availability }) => availability !== 'archived').length,
  };
  const assistant = assistantName(actor?.role);
  const title = tab === 'voice' ? assistant
    : !staff && tab === 'orders' ? 'My orders'
    : !staff && tab === 'fleet' ? 'My Fleet' : navigationItems.find(({ id }) => id === tab)?.label;
  const stockOrder = staff && tab === 'orders' ? search.get('stockOrder') : null;
  const showQueue = staff && !hotel && !state.simulation && tab === 'queue';
  const visibleOrders = showQueue ? state.orders.filter(o => orderPhase(o.phase) === 'QUEUED') : staff ? state.orders.filter(({ id }) => !stockOrder || id === stockOrder).reverse() :
    guestOrders(state.orders, room, state.billing);
  const paymentOrder = !staff && state.orders.find((order) =>
    order.id === search.get('payment') && belongsToStay(state.billing, order, room));
  const paymentCharge = paymentOrder ? chargeForOrder(state.billing, paymentOrder.id) : undefined;
  const voiceCall = tab === 'voice' && liveCall;
  const emergencyReports = staff && hotel ? state.escalations.filter(({ urgency, status }) =>
    urgency === 'emergency' && status !== 'Resolved') : [];
  const paymentPanel = paymentCharge && <OrderPayment key={paymentCharge.id} charge={paymentCharge} room={room}
    inline={voiceCall} initialAttemptId={voicePayment?.orderId === paymentCharge.orderId ? voicePayment.attemptId : undefined}
    onClose={() => { setVoicePayment(undefined); setGuestContext('payment', ''); }} onBill={() => goGuest('bill')} />;

  return (
    <div className="ops-container">
      <div className={`ops-shell${navigationOpen ? ' ops-shell-sidebar' : ''}${voiceCall ? ' ops-shell-live' : ''}`}>
        {navigationOpen && <aside className="ops-sidebar" id="ops-navigation">
          <Link href="/login" className="ops-brand ops-home-link" prefetch={false} aria-label="Mehmaan dashboard">
            <span className="ops-brand-mark" aria-hidden="true">M</span>Mehmaan
          </Link>
          <nav className="ops-nav" aria-label={staff ? (hotel ? 'Reception' : 'Staff operations') : 'Guest services'}>
            {navItems.map(({ id, label, icon }) => {
              const href = tabHref(id, view);
              return <Link key={id} href={href} prefetch={false} onNavigate={(event) => {
                event.preventDefault();
                if (id !== tab) window.history.pushState(null, '', href);
              }} aria-current={tab === id ? 'page' : undefined}>
              <svg className="ops-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
              {id === 'voice' ? assistant : !staff && id === 'orders' ? 'My orders' :
                !staff && id === 'fleet' ? 'My Fleet' : label}
              {staff && navCounts[id] !== undefined && <span className="ops-nav-count">{navCounts[id]}</span>}
              </Link>;
            })}
            <Link href={state.simulation || state.hotelSimulation ? `/simulation/${staff ? 'staff' : 'guest'}` : '/simulation/preview'} prefetch={false}>Simulation</Link>
            {staff && <CoreIndicator hotel={hotel} />}
          </nav>
        </aside>}

        <main className="ops-main">
          <header className="ops-toolbar">
            <button type="button" className="btn btn-secondary btn-icon" onClick={() => setNavigationOpen(!navigationOpen)}
              aria-label={navigationOpen ? 'Hide menu' : 'Show menu'} aria-expanded={navigationOpen}
              aria-controls={navigationOpen ? 'ops-navigation' : undefined}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
            {!navigationOpen && <Link href="/login" className="ops-home-link" prefetch={false} aria-label="Mehmaan dashboard"><strong>Mehmaan</strong></Link>}
            {tab !== 'voice' && <span className="tag tag-neutral">{staff ? (hotel ? 'Reception' : 'Staff session') : 'Room ' + room}</span>}
            {hotel ? <SignOut /> : <div className="ops-role-switch" role="group" aria-label="Dashboard role">
              <button type="button" className="btn btn-secondary" aria-pressed={!staff}
                onClick={() => void switchRole('guest')}>Guest</button>
              <button type="button" className="btn btn-secondary" aria-pressed={staff}
                onClick={() => void switchRole('staff')}>Staff</button>
            </div>}
          </header>
          {tab === 'voice' ? <h1 className="talk-sr">Talk to {assistant}</h1> : <div className="ops-section-head"><h1>{title}</h1></div>}
          {storageIssue && <p role="status">{storageIssue}</p>}
          {!staff && <GuestDeliveryUpdate orders={visibleOrders} conversationLocale={guestLocale ?? last?.speechLocale} />}
          {emergencyReports.length > 0 && <section className="ops-panel" role="alert" aria-label="Open emergency reports">
            <h2>Open emergency reports</h2>
            <ul>{emergencyReports.map(({ id, room, englishTranslation, originalText }) =>
              <li key={id}><strong>Room {room}</strong> · {englishTranslation || originalText}</li>)}</ul>
          </section>}
          {!staff && draft && <OrderReview draft={draft} onCancel={() => setDraft(undefined)} onConfirm={confirmOrder} />}
          {notice && <p role="status">{notice}</p>}
          {!staff && tab === 'menu' && <GuestMenu room={room} onReview={reviewMenuOrder} />}
          {tab === 'voice' && <Pal onNavigate={openReceipt} onLiveChange={updateLiveCall} paymentCard={voiceCall ? paymentPanel : undefined}
            onPayment={(payment) => { setVoicePayment(payment); setGuestContext('payment', payment.orderId); }} />}
          {(state.simulation || state.hotelSimulation && !staff) && (tab === 'queue' || tab === 'fleet') && <DeliveryDesk />}
          {staff && hotel && tab === 'rooms' && <Rooms />}
          {staff && tab === 'cash' && hydrated && <CashConfirmations />}
          {staff && tab === 'accounting' && hydrated && <Accounting initialRoom={search.get('ledgerRoom') ?? ''} />}
          {!staff && hydrated && room && tab === 'bill' && <RoomBill key={room} room={room}
            onChoice={(id) => goGuest('orders', id)} onCheckout={() => goGuest('checkout')} />}
          {!staff && hydrated && room && tab === 'checkout' && <Checkout room={room}
            onChoice={(id) => goGuest('orders', id)} onBill={() => goGuest('bill')} />}
          {!voiceCall && paymentPanel}
          {tab === 'fleet' && <GroundFloorPreview />}
          {staff && tab === 'orders' && serviceAnalytics && <section className="ops-panel">
            <h2>MEHMAAN — Intelligent Service Orchestration</h2>
            {serviceAnalytics.map(row => <p key={row.department}>{row.name} · {row.requests} requests · {row.completed} completed · {row.breached} overdue
              {row.averageMinutes !== undefined && ` · ${row.averageMinutes.toFixed(1)} min average service`}</p>)}
            {serviceWorkers?.map(worker => <p key={worker.id}>{worker.id} · {departments[worker.department].name} · {worker.availability.toLowerCase()}</p>)}
          </section>}
          {(tab === 'orders' || showQueue) && <section className="ops-panel ops-table" aria-label="Orders" tabIndex={0}>
            {stockOrder && <div className="ops-toolbar"><button type="button" className="btn btn-secondary"
              onClick={() => window.history.replaceState(null, '', tabHref('orders', 'Staff'))}>Show all orders</button></div>}
            {visibleOrders.length ? <table className="table">
              <thead><tr><th>Room</th><th>Items</th><th>Phase</th><th>ETA</th><th>Payment</th></tr></thead>
              <tbody>{visibleOrders.map((row) => {
                const charge = chargeForOrder(state.billing, row.id);
                const deliveryRequest = staff && hotel ? workerRequests.find(r => r.type === 'order' && r.id === row.id) : undefined;
                return <tr key={row.id}>
                <td>{row.room}<br /><small className="ops-order-id text-muted">{row.id}</small></td>
                <td>{displayOrderItems(row)}
                  {row.serviceProgress?.map(task => {
                    const child = state.orders.find(order => order.id === task.id);
                    return <div key={task.id} aria-live={staff ? undefined : 'polite'}><strong>{departments[task.department].name}</strong> · {task.status}{task.delayed && ' · Delayed'}
                      {!staff && child?.ros?.stage === 'collection' && <button type="button" className="folio-link"
                        onClick={() => void apply({ type: 'CONFIRM_HANDOVER', id: child.id, missionId: child.ros!.mission })}>Confirm items collected</button>}
                    </div>;
                  })}
                  {staff && row.serviceTask && <div>{departments[row.serviceTask.department].name} · Parent {row.serviceTask.parentId} · Due {new Date(row.serviceTask.dueAt).toLocaleTimeString()}
                    {row.serviceTask.warnedAt && <p role="status">{row.serviceTask.breachedAt ? 'Service deadline exceeded' : 'Service deadline approaching'}</p>}
                    {!row.serviceTask.acceptedAt && <label> Assign worker <select value={row.serviceTask.assignedTo ?? ''}
                      onChange={event => void request({ op: 'service-intervention', id: row.id, worker: event.target.value })}>
                      <option value="" disabled>Unassigned</option>
                      {serviceWorkers?.filter(worker => worker.department === row.serviceTask?.department).map(worker =>
                        <option key={worker.id} disabled={worker.availability === 'OFFLINE'} value={worker.id}>{worker.id}</option>)}
                    </select></label>}
                  </div>}
                </td><td>
                  <span className="tag tag-accent">{charge?.status === 'choice' ? 'Awaiting payment choice' :
                    staff ? (deliveryRequest?.type === 'order' && orderPhase(row.phase) === 'QUEUED' ?
                      dispatchStatus(deliveryRequest, robotStatuses.find(r => r.id === robotForRoom(deliveryRequest.room))) : orderStatus(row)) : guestOrderStatus(row, state.billing)}</span>
                </td><td>{row.eta}</td><td>
                  {charge ? <ChargeStatus charge={charge} billing={state.billing} /> :
                    <span>{row.total === 0 && row.stayId ? 'Complimentary' : 'Historical order'}</span>}
                  {!staff && charge?.status === 'choice' && <button type="button" className="folio-link"
                    onClick={() => goGuest('orders', row.id)}>Finish payment choice</button>}
                </td>
              </tr>;
              })}</tbody>
            </table> : <div className="ops-empty">{!staff && !room ? 'Choose a room to see its orders.' : 'No orders yet.'}</div>}
          </section>}

          {tab === 'escalations' && <section className="ops-panel ops-table" aria-label="Escalations" tabIndex={0}>
            {state.escalations.length ? <table className="table">
              <thead><tr><th>Room</th><th>Guest request</th><th>Urgency</th><th>Status</th></tr></thead>
              <tbody>{[...state.escalations.entries()].reverse().sort(([, a], [, b]) =>
                Number(b.urgency === 'emergency' && b.status !== 'Resolved') - Number(a.urgency === 'emergency' && a.status !== 'Resolved'))
                .map(([index, row]) => <tr key={index}>
                <td>{row.room || 'Unknown'}{row.id && <small className="ops-order-id"> {row.id}</small>}</td>
                <td style={{ overflowWrap: 'anywhere' }}>
                  <div>{row.originalText}</div>
                  {row.serviceAlert && <small>{row.serviceAlert.pickup ?? 'No pickup'} · {row.serviceAlert.robot?.replace('robot_', 'Robot ') ?? 'No robot'} · Deadline {new Date(row.serviceAlert.deadline).toLocaleTimeString()}</small>}
                  {row.englishTranslation !== row.originalText && <small className="text-muted" lang="en">
                    {row.englishTranslation || 'English translation unavailable'}
                  </small>}
                </td>
                <td><span className={['high', 'emergency'].includes(row.urgency.toLowerCase()) ? 'tag tag-accent-2' : 'tag tag-neutral'}>
                  {row.urgency === 'emergency' ? 'Emergency' : row.urgency.toLowerCase() === 'high' ? 'High' : 'Normal'}
                </span></td><td>
                  {row.serviceDeadline ? row.status === 'Acknowledged' ? <span className="tag tag-neutral">Acknowledged</span> :
                    <button type="button" className="btn btn-secondary" onClick={() => row.id &&
                      void request({ op: 'service-intervention', id: row.id })}>Acknowledge</button> :
                    row.status === 'Resolved' ? <span className="tag tag-neutral">Resolved</span> :
                    staff ? <button className="btn btn-secondary" onClick={() => apply({
                      type: 'UPDATE_ESCALATION', index, changes: { status: 'Resolved' },
                    })}>Mark resolved</button> : <span>Open</span>}
                </td>
              </tr>)}</tbody>
            </table> : <div className="ops-empty">No requests waiting for staff.</div>}
          </section>}
          {staff && tab === 'stock' && <InventoryOperations openItem={itemLink} voice={<Pal stock onNavigate={openReceipt} />} />}
          {staff && hotel && tab === 'workforce' && <ReceptionWorkforceTab actor={actor.id} />}
        </main>
      </div>
    </div>
  );
}
