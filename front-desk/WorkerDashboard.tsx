'use client';
import { robotForRoom } from '../ROS2 Simulation/phase4b/routes';
import { departments } from '../lib/service-departments';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useStore } from '../lib/store';
import { dispatchStatus, workerRequestNeedsAttention, type WorkerRequest, type WorkerUpdate } from '../lib/worker-requests';
import GroundFloorPreview from '../ROS2 Simulation/phase3/GroundFloorPreview';
import { resolutionNoteLimit, serviceCompletionError, serviceWorkOutstanding, type ServiceCompletion } from '../lib/service-resolution';
import Pal from './Pal';
import { SignOut } from './StayAccess';
import { WorkerDeliveryControls, WorkerDeliveryRecovery } from './WorkerDeliveryControls';
import { MyDay, NoticeMessage, Notifications, WorkforceHistory } from './WorkforcePanels';
import { useWorkerNotificationText, useWorkforce, useWorkforceSpeech, type WorkerView } from './useWorkforce';
import WorkerDayCalendar from './WorkerDayCalendar';
import Housekeeping from './Housekeeping';

const tabs = { day: 'My Day', queue: 'Request Queue', prepare: 'Prepare & Load', fleet: 'Fleet & Deliveries',
  completed: 'Completed', notifications: 'Notifications', performance: 'Performance', history: 'Work History', voice: 'Assistant' } as const;
const queueFilters = { all: 'All requests', waiting: 'Waiting', mine: 'Mine', attention: 'Needs attention' } as const;

function requestAnchor(id: string) {
  return `worker-request-${id}`;
}

function timeWaiting(createdAt: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 60_000));
  if (!Number.isFinite(minutes)) return 'Unknown';
  if (minutes < 1) return '< 1 min';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function description(row: WorkerRequest) {
  if (row.type === 'service') return row.relatedOrderId ? `${row.description} · Order ${row.relatedOrderId.slice(0, 8)}` : row.description;
  const items = row.items.map(({ name, quantity }) => `${quantity} × ${name}`).join(', ');
  return row.preferences?.length ? `${items} · Preferences: ${row.preferences.map(({ text }) => text).join(', ')}` : items;
}

function ServiceResolution({ id, busy, onComplete }: { id: string; busy: boolean; onComplete: (completion: ServiceCompletion) => void }) {
  const [note, setNote] = useState('');
  const [completed, setCompleted] = useState(false);
  const outstanding = serviceWorkOutstanding(note);
  const completion = { note, completed };
  return <form className="field" onSubmit={(event) => {
    event.preventDefault();
    if (!busy && !serviceCompletionError(completion)) onComplete(completion);
  }}>
    <label htmlFor={`resolution-${id}`}>Resolution note</label>
    <textarea className="input" id={`resolution-${id}`} value={note} maxLength={resolutionNoteLimit}
      placeholder="Describe the completed work" required onChange={(event) => setNote(event.target.value)} />
    <label>
      <input type="checkbox" checked={completed} required onChange={(event) => setCompleted(event.target.checked)} />
      {' '}I confirm the issue is resolved.
    </label>
    {outstanding && <p role="status">Leave the request open until the work is complete.</p>}
    <button type="submit" className="btn btn-primary" disabled={busy || Boolean(serviceCompletionError(completion))}>Mark complete</button>
  </form>;
}

export default function WorkerDashboard({ workerId }: { workerId: string }) {
  const { state, actor, department, workerRequests, request, storageIssue, robotStatuses } = useStore();
  const [tab, setTab] = useState<keyof typeof tabs>('day');
  const [calendarDate, setCalendarDate] = useState<string>();
  const [activityPage, setActivityPage] = useState(0);
  const calendarQuery = tab === 'day' ? '?' + new URLSearchParams({
    calendar: '1', page: String(activityPage), ...(calendarDate && { date: calendarDate }),
  }) : '';
  const workforce = useWorkforce<WorkerView>(actor?.id, calendarQuery);
  const speech = useWorkforceSpeech(workforce.view, workforce.send, actor?.id);
  const [navigationOpen, setNavigationOpen] = useState(true);
  const [focusedRequest, setFocusedRequest] = useState<string>();
  const [filter, setFilter] = useState<keyof typeof queueFilters>('all');
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const queue = workerRequests.filter(({ status }) => status !== 'Completed' && status !== 'Cancelled');
  const mine = queue.filter(({ claimedBy }) => claimedBy === workerId);
  const waiting = queue.filter(({ status }) => status === 'Waiting');
  const attention = queue.filter(workerRequestNeedsAttention);
  const completed = workerRequests.filter(({ status }) => status === 'Completed' || status === 'Cancelled').reverse();
  const interrupted = queue.filter((row) => row.type === 'order' && row.delivery?.interrupted);
  const workforceView = useWorkerNotificationText(workforce.view, actor?.id);
  const workforceReady = Boolean(workforceView);
  const unread = workforceView?.notices.filter(row => !row.readAt && !row.archivedAt).length ?? 0;
  const pendingAlerts = workforceView?.notices.filter(row => !row.archivedAt && !row.resolvedAt && !row.acknowledgedAt) ?? [];
  const urgent = pendingAlerts.find(row => row.priority === 'Critical') ?? pendingAlerts.find(row => row.priority === 'High');
  const onBreak = Boolean(workforceView?.shift?.breaks.at(-1) && !workforceView?.shift?.breaks.at(-1)?.end);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (focusedRequest) document.getElementById(requestAnchor(focusedRequest))?.focus();
  }, [focusedRequest, tab, workforceReady]);

  function navigate(destination: string, reference?: string) {
    if (!Object.hasOwn(tabs, destination)) return;
    setTab(destination as keyof typeof tabs);
    if (destination === 'day') { setCalendarDate(undefined); setActivityPage(0); }
    if (destination !== 'voice') speech.suspendAssistant(false);
    setFocusedRequest(reference);
    if (reference && destination === 'queue') { setFilter('all'); setSearch(''); }
    setIssue('');
  }

  async function update(kind: WorkerUpdate['kind'], { type, id }: WorkerRequest, completion?: ServiceCompletion) {
    setBusy(true);
    setIssue('');
    const result = await request({ op: 'worker-request', requestId: crypto.randomUUID(), action: { kind, type, id, completion } });
    if (result.applied && kind === 'claim') navigate('prepare', id);
    if (result.applied && kind === 'complete') navigate('completed', id);
    if (!result.applied) setIssue(result.error ?? 'The request has changed. Check its current status and try again.');
    setBusy(false);
  }

  const filteredQueue = { all: queue, waiting, mine, attention }[filter].filter((row) => {
    const query = search.trim().toLowerCase();
    return [row.room, row.id, description(row)].some((value) => value.toLowerCase().includes(query));
  });
  const rows = tab === 'queue' ? filteredQueue : completed;
  return <div className="ops-container">
    <div className={`ops-shell${navigationOpen ? ' ops-shell-sidebar' : ''}`}>
      {navigationOpen && <aside className="ops-sidebar" id="worker-navigation">
        <Link href="/login" className="ops-brand ops-home-link" prefetch={false} aria-label="Mehmaan dashboard">
          <span className="ops-brand-mark" aria-hidden="true">M</span>Mehmaan
        </Link>
        <nav className="ops-nav" aria-label="Worker dashboard">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map((id) => <button key={id} type="button"
            aria-current={tab === id ? 'page' : undefined} onClick={() => navigate(id)}>
            {tabs[id]}{(id === 'queue' || id === 'prepare') && <span className="ops-nav-count">{id === 'queue' ? queue.length : mine.length}</span>}
          </button>)}
        </nav>
      </aside>}
      <main className="ops-main">
        <header className="ops-toolbar workforce-toolbar">
          <button type="button" className="btn btn-secondary" aria-controls="worker-navigation" aria-expanded={navigationOpen}
            onClick={() => setNavigationOpen(!navigationOpen)}>{navigationOpen ? 'Hide menu' : 'Show menu'}</button>
          <span className="tag tag-neutral">{department && ['worker', 'worker-1'].includes(workerId) ? 'Worker 1' :
            department && workerId === 'worker-2' ? 'Worker 2' : `Worker · ${workerId}`}</span>
          {department && <><span>{departments[department].name} · {departments[department].preparation}</span>
            <label>Availability <select disabled={workforceView?.availabilityLocked} value={state.workerAvailability?.[workerId] ?? 'AVAILABLE'} onChange={event => {
              const availability = event.target.value as 'AVAILABLE' | 'BUSY' | 'OFFLINE';
              void request({ op: 'worker-availability', availability }).then(result => {
                if (!result.applied) setIssue(result.error ?? 'Availability could not be updated.');
              });
            }}><option value="AVAILABLE">Available</option><option value="BUSY">Busy</option><option value="OFFLINE">Offline</option></select></label></>}
          {workforceView && <>
            <span>{onBreak ? 'On break' : workforceView.shift ? 'On shift' : 'No active shift'}</span>
            <time dateTime={new Date(now).toISOString()}>{new Intl.DateTimeFormat('en-IN', {
              timeZone: workforceView.zone, dateStyle: 'medium', timeStyle: 'short',
            }).format(now)}</time>
            <button type="button" className="btn btn-secondary" onClick={() => navigate('notifications')} aria-label={`Notifications, ${unread} unread`}>
              <span aria-hidden="true">🔔</span> Notifications · {unread}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => {
              if (!speech.unlocked || !workforceView.preferences.enabled) {
                speech.replay('Voice notifications enabled.');
                void workforce.send({ kind: 'preferences', enabled: true, muted: false });
              } else void workforce.send({ kind: 'preferences', muted: !workforceView.preferences.muted });
            }}>{!speech.unlocked || !workforceView.preferences.enabled ? 'Enable voice notifications' :
              workforceView.preferences.muted ? 'Unmute voice' : 'Mute voice'}</button>
            <button type="button" className="btn btn-secondary" onClick={() => navigate('voice')}>Open Assistant</button>
          </>}
          <SignOut />
        </header>
        {workforceView && !workforceView.preferences.languageConfigured && tab === 'day' &&
          <div className="ops-panel workforce-urgent">
            <span>Choose your preferred notification language.</span>
            <button className="btn btn-secondary" onClick={() => navigate('notifications')}>Language &amp; Notifications</button>
          </div>}
        {speech.issue && tab !== 'notifications' && <p role="status">{speech.issue}</p>}
        {urgent && <div className="ops-panel workforce-urgent" role="status">
          <strong><NoticeMessage row={urgent} /></strong>
          <button className="btn btn-secondary" onClick={() => navigate('notifications', urgent.id)}>Review alert</button>
        </div>}
        {tab === 'voice' ? <h1 className="talk-sr">Talk to the Worker Assistant</h1> :
          <div className="ops-section-head"><h1>{tabs[tab]}</h1></div>}
        {(issue || storageIssue || workforce.error) && <p role="alert">{issue || storageIssue || workforce.error}</p>}
        {tab === 'voice' ? <Pal onNavigate={(destination, options) => navigate(destination, options?.reference)}
          onAssistantAudio={speech.suspendAssistant} /> :
          tab === 'day' ? workforceView ? <WorkerDayCalendar view={workforceView} selected={calendarDate ?? workforceView.date}
            page={activityPage} now={now} error={workforce.error} navigate={navigate} setPage={setActivityPage}
            select={date => { setCalendarDate(date === workforceView.date ? undefined : date); setActivityPage(0); }}>
            <MyDay view={workforceView} now={now} navigate={navigate} send={workforce.send} />
          </WorkerDayCalendar> : <p role="status">{workforce.error ? 'My Day is unavailable.' : 'Loading your work…'}</p> :
          tab === 'notifications' ? workforceView ? <Notifications view={workforceView} speech={speech} navigate={navigate} send={workforce.send} /> : <p>Loading notifications…</p> :
          tab === 'history' || tab === 'performance' ? workforceView && actor &&
            <WorkforceHistory key={tab} actor={actor.id} date={workforceView.date} zone={workforceView.zone} performance={tab === 'performance'} /> :
          tab === 'fleet' ? <div className="ops-delivery-sections">
          <GroundFloorPreview />
          {interrupted.length > 0 && <section className="ops-delivery-sections" aria-label="Interrupted deliveries">
            <h2 className="card-title">Needs attention</h2>
            {interrupted.map((order) => order.type === 'order' && <WorkerDeliveryRecovery key={order.id} order={order} />)}
          </section>}
        </div> : tab === 'prepare' ? <section className="ops-delivery-sections" aria-label="Claimed requests">
          {mine.length ? mine.map((row) => <article className="ops-panel ops-robot" key={`${row.type}:${row.id}`}
            id={requestAnchor(row.id)} tabIndex={-1}>
            <h2 className="card-title">Room {row.room} · {row.type === 'order' ? 'Delivery order' : 'Service request'}</h2>
            <div className="ops-delivery-actions"><span className="tag tag-neutral">{row.status}</span>
              <small className="ops-order-id text-muted">{row.type === 'order' ? 'Order' : 'Request'} {row.id.slice(0, 8)}</small></div>
            {row.type === 'order' ? <>
              <ul>{row.items.map(({ name, quantity }, index) => <li key={`${name}:${index}`}>
                {quantity} × {name}
              </li>)}</ul>
              {row.preferences?.length ? <p>Preferences: {row.preferences.map(({ text }) => text).join(', ')}</p> : null}
            </> : <p>{description(row)}</p>}
            {row.type === 'order' && <>
              {row.service && <div className="ops-delivery-actions">
                <p>{row.service.pickup ?? 'Pickup unavailable'} · {row.service.robot?.replace('robot_', 'Robot ') ?? 'No robot'} · Parent {row.service.parentId}</p>
                <p>Due {new Date(row.service.dueAt).toLocaleTimeString()} · {Math.max(0, Math.ceil((Date.parse(row.service.dueAt) - now) / 1000))} s remaining</p>
                {row.service.warnedAt && <p role="status">{row.service.breachedAt ? 'Service deadline exceeded' : 'Service deadline approaching'}</p>}
                {!row.service.readyAt && !row.issue && <button type="button" className="btn btn-primary" disabled={busy || !row.service.pickup && Boolean(row.service.preparedAt)}
                  onClick={() => void update(row.service?.preparedAt ? 'handoff' : row.service?.preparingAt ? 'prepared' : 'prepare', row)}>
                  {row.service.preparedAt ? 'Confirm items at pickup station' : row.service.preparingAt ? 'Mark preparation complete' : 'Start preparation'}
                </button>}
              </div>}
              {row.issue && <p role="status">Missing items reported.</p>}
              {(row.status === 'Claimed' || row.delivery?.phase === 'COLLECTING' && !row.delivery.loadConfirmed && !row.delivery.interrupted) &&
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void update(row.issue ? 'clear-issue' : 'report-missing', row)}>
                  {row.issue ? 'Clear missing items' : 'Report missing items'}
                </button>}
              <WorkerDeliveryControls order={row} />
            </>}
            {row.status === 'Claimed' && <>
              {row.type === 'service' && <ServiceResolution id={row.id} busy={busy} onComplete={(completion) => void update('complete', row, completion)} />}
              {(row.type !== 'order' || !row.service) && <div className="ops-delivery-actions"><button type="button" className="btn btn-secondary" disabled={busy}
                onClick={() => void update('release', row)}>Return to queue</button></div>}
            </>}
          </article>) : <div className="ops-empty">Claim a request from the queue to see it here.</div>}
        </section> : <div className="ops-delivery-sections">
          {tab === 'queue' && <>
            <Housekeeping />
            <div className="ops-stats stay-summary" aria-label="Request totals">
              {[['Waiting', waiting.length], ['Mine', mine.length], ['Needs attention', attention.length]].map(([label, count]) =>
                <div key={label} className="ops-panel ops-stat"><div className="ops-stat-label">{label}</div><div className="ops-stat-value">{count}</div></div>)}
            </div>
            <section className="ops-panel stay-panel stay-actions" aria-label="Request filters">
              <div className="field"><label htmlFor="worker-request-search">Search requests</label>
                <input className="input" id="worker-request-search" type="search" placeholder="Room, item, or order reference"
                  value={search} onChange={(event) => setSearch(event.target.value)} />
              </div>
              <div className="field"><label htmlFor="worker-request-filter">Show</label>
                <select className="input" id="worker-request-filter" value={filter} onChange={(event) => setFilter(event.target.value as keyof typeof queueFilters)}>
                  {Object.entries(queueFilters).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </div>
            </section>
          </>}
          <section className="ops-panel ops-table" aria-label={tabs[tab]} tabIndex={0}>
          {rows.length ? <table className="table">
            <thead><tr><th>Room</th><th>Request</th>{tab === 'queue' && <th>Waiting</th>}<th>Status</th><th>Worker</th>
              {tab === 'queue' && <th>Action</th>}</tr></thead>
            <tbody>{rows.map((row) => <tr key={`${row.type}:${row.id}`} id={requestAnchor(row.id)} tabIndex={-1}>
              <td>{row.room}</td><td>{description(row)}{row.type === 'service' && workerRequestNeedsAttention(row) &&
                <> <span className="tag tag-accent-2">{row.urgency === 'emergency' ? 'Emergency' : 'High urgency'}</span></>}
                {row.type === 'service' && row.access?.mode === 'awaiting-guest' &&
                  <p>Do not visit until the guest gives permission. {row.access.instruction}</p>}
                {row.type === 'service' && row.access?.mode === 'guest-cleared' && <p>The guest has cleared the access restriction.</p>}
                {row.type === 'service' && row.resolution && <p>{row.resolution.note}</p>}
                <small className="ops-order-id text-muted ops-record-meta">{row.type === 'order' ? 'Order' : 'Request'} {row.id.slice(0, 8)}</small></td>
              {tab === 'queue' && <td>{timeWaiting(row.createdAt, now)}</td>}
              <td><span className={`tag ${workerRequestNeedsAttention(row) && row.status !== 'Completed' ? 'tag-accent-2' :
                row.status === 'Claimed' || row.status === 'In progress' ? 'tag-accent' : 'tag-neutral'}`}>{row.type === 'order' ? dispatchStatus(row, robotStatuses.find(r => r.id === robotForRoom(row.room))) : row.status}</span></td>
              <td>{row.claimedBy === workerId ? 'You' : row.claimedBy ?? '—'}</td>
              {tab === 'queue' && <td>{row.status === 'Waiting' ? <button type="button" className="btn btn-secondary" disabled={busy ||
                row.type === 'order' && Boolean(row.service && (row.service.assignedTo !== workerId || ['BUSY', 'OFFLINE'].includes(state.workerAvailability?.[workerId] ?? 'AVAILABLE')))}
                onClick={() => void update('claim', row)}>Claim request</button> : row.claimedBy === workerId &&
                <button type="button" className="folio-link" onClick={() => navigate('prepare', row.id)}>Open request</button>}</td>}
            </tr>)}</tbody>
          </table> : <div className="ops-empty">{tab === 'queue' ?
            (queue.length ? 'No requests match these filters.' : 'No open requests.') : 'No completed or cancelled requests.'}</div>}
          </section>
        </div>}
      </main>
    </div>
  </div>;
}
