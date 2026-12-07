'use client';

import { useState } from 'react';
import { acceptsGuestFrame, deliveryScope, guestOrders, guestOrderStatus } from '../lib/guest-tracking';
import { displayOrderItems } from '../lib/order-details';
import { guestCollectionRecorded } from '../lib/guest-order-policy';
import { needsRecovery, orderPhase, useStore, type Order } from '../lib/store';
import routes from '../public/hotel-world/room-routes.json';
import LiveRobotViewport from './LiveRobotViewport';
import { simulationHeight } from './SimulationPlaceholder';
import type { useFleet } from './useFleet';

const deliverySteps = ['Order received', 'Preparing', 'In transit', 'At room', 'Collected'];

function DeliveryJourney({ order }: { order: Order }) {
  const phase = orderPhase(order.phase);
  if (phase === 'CANCELLED' || needsRecovery(order)) return null;
  const step = guestCollectionRecorded(order) ? 4 :
    ['ARRIVED', 'DONE', 'RETURNING', 'PARKING'].includes(phase) ? 3 : phase === 'EN_ROUTE' ? 2 : phase === 'COLLECTING' ? 1 : 0;
  return <ol className="guest-delivery-steps" aria-label="Delivery progress">
    {deliverySteps.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}
      className={index < step ? 'guest-step-complete' : undefined}>{label}</li>)}
  </ol>;
}

export default function GuestDeliveryTracker({ fleet, room, orderId, onOrderChange }: {
  fleet: ReturnType<typeof useFleet>;
  room: string;
  orderId: string | null;
  onOrderChange: (orderId: string) => void;
}) {
  const { state, hydrated, getState, localDemo } = useStore();
  const orders = guestOrders(state.orders, room, state.billing);
  const order = orders.find(({ id }) => id === orderId) ?? orders[0];
  const scope = order && deliveryScope(order, room);
  const source = scope && fleet.deliverySource(scope.orderId, scope.robotId, scope.taskId);
  const [handover, setHandover] = useState<{ taskId: string; pending?: boolean; issue?: string }>();
  const handoverState = handover?.taskId === scope?.taskId ? handover : undefined;

  async function confirmCollection() {
    if (!scope) return;
    setHandover({ taskId: scope.taskId, pending: true });
    const applied = await fleet.confirm(scope.orderId, scope.robotId, scope.taskId, 'ARRIVED');
    setHandover({ taskId: scope.taskId, issue: applied ? undefined : 'Collection could not be confirmed. Check the delivery status and try again.' });
  }

  return <section className="ops-panel ops-robot" aria-label="Delivery tracker">
    <div className="ops-stats">
      <div className="field">
        <span className="tag tag-accent">Your room {room}</span>
      </div>
      {hydrated && orders.length > 1 && <div className="field">
        <label htmlFor="tracking-order">Order to track</label>
        <select className="input" id="tracking-order" value={order.id} onChange={(event) => onOrderChange(event.target.value)}>
          {orders.map((entry) => <option key={entry.id} value={entry.id}>{displayOrderItems(entry)} · {entry.id}</option>)}
        </select>
      </div>}
    </div>
    {!hydrated ? <p role="status">Loading your orders…</p> : order ? <>
      <strong>{displayOrderItems(order)}</strong>
      <small className="ops-order-id text-muted">Order {order.id}</small>
      <p role="status">{guestOrderStatus(order, state.billing)}</p>
      <DeliveryJourney order={order} />
    </> : <p role="status">{room ? 'There are no orders for this room yet.' : 'Choose your room to find your orders.'}</p>}
    {hydrated && order && scope && source && <>
      <h2 className="card-title">Your delivery robot</h2>
      {order.phase === 'RETURNING' && <p>Returning to the desk</p>}
      {order.phase === 'PARKING' && <p>Parking at the desk</p>}
      <LiveRobotViewport key={`${scope.room}:${scope.taskId}`} source={source}
        acceptsFrame={(frame) => {
          const latest = getState();
          return acceptsGuestFrame(guestOrders(latest.orders, room, latest.billing), scope, frame);
        }}
        style={{ height: simulationHeight }} />
    </>}
    {hydrated && scope && !source && order?.assignment && <div className="ops-robot">
      <h2 className="card-title">Your delivery robot</h2>
      {order.assignment.position && <svg viewBox="-0.6 -0.6 5 3.5" className="pal-route" role="img" aria-label="Last reported position of your assigned robot">
        <polyline points={routes[scope.room as keyof typeof routes]?.map((point) => point.join(',')).join(' ')}
          fill="none" stroke="#b5945a" strokeWidth=".06" strokeDasharray=".12 .08" />
        <circle cx={order.assignment.position.x} cy={order.assignment.position.y} r=".13" fill="#41346a" />
      </svg>}
      <p>{order.phase === 'RETURNING' ? 'Returning to the desk' : order.phase === 'PARKING' ? 'Parking at the desk' :
        order.assignment.position ? 'Latest reported position' : 'Waiting for the simulator to report a position'}</p>
    </div>}
    {hydrated && scope && order?.phase === 'ARRIVED' && order.assignment?.handedOverBy && !order.collected &&
      <p className="text-muted" role="status">Collection confirmed. The robot is preparing to leave.</p>}
    {hydrated && scope && order?.phase === 'ARRIVED' && (localDemo || order.assignment?.binOpen) &&
      !order.collected && !order.assignment?.handedOverBy && <button type="button" className="btn btn-secondary"
        disabled={handoverState?.pending} onClick={() => void confirmCollection()}>
        {handoverState?.pending ? 'Confirming…' : 'Confirm items collected'}</button>}
    {handoverState?.issue && <p role="alert">{handoverState.issue}</p>}
  </section>;
}
