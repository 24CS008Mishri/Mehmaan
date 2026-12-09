'use client';

import { useState } from 'react';
import { chargeForOrder } from '../../lib/billing';
import { displayOrderItems } from '../../lib/order-details';
import { canDispatch, useStore, type Order, type StoreAction } from '../../lib/store';
import { hasDeliveryRoute, robotForRoom, floorNames } from '../phase4b/routes';
import { robotId, type Stage } from './profile';
import styles from './desk.module.css';

const status: Record<Stage, [string, string]> = {
  dispatch: ['Assignment reserved', 'Reception is contacting the food robot.'],
  loading: ['Approaching the loading bay', 'The robot is moving onto the loading pad and preparing its bin.'],
  load: ['Ready to load', 'The robot is stopped at the loading bay with its bin open.'],
  departing: ['Securing the load', 'The robot waits for its lid to close before departure.'],
  outbound: ['On the way', 'Your delivery is travelling along your floor’s corridor.'],
  collection: ['At your door', 'The robot is stopped at your door. Take your items from the open bin.'],
  securing: ['Collection acknowledged', 'The robot is securing the bin for its return.'],
  returning: ['Returning to the dock', 'Your items have been collected. The robot is returning to its dock.'],
  docked: ['Docking verified', 'Delivery complete. The robot is back at its charging dock.'],
  recovery: ['Recovery required', 'Reception needs to verify the robot before continuing.'],
};
const connectionText = { offline: 'Bridge offline · Waiting for a fresh robot report.',
  busy: 'Food robot busy · Your order can be dispatched when the robot is free.',
  unverified: 'Recovery required · Waiting for verified robot sensors and pose.' };

export default function DeliveryDesk() {
  const { state, actor, dispatch } = useStore();
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState('');
  const staff = actor?.role === 'staff';
  const link = state.connection ?? 'offline';
  const available = link === 'ready' && !pending;
  async function submit(action: StoreAction) {
    setPending(true);
    try {
      setIssue(await dispatch(action) ? '' : 'The robot could not accept this command. Check its current status and try again.');
    } finally { setPending(false); }
  }
  function ticket(order: Order) {
    const job = order.ros;
    const stage = job?.stage;
    const waiting = chargeForOrder(state.billing, order.id)?.status === 'choice';
    const [title, detail] = stage ? status[stage] : waiting ? ['Payment choice needed', 'Choose how to pay before dispatch.'] :
      ['Awaiting assignment', 'Your order is waiting for a robot assignment.'];
    const active = Boolean(order.assignment);
    return <article key={order.id} className={styles.ticket} aria-label={'Delivery for ' + order.id}>
      <div className={styles.heading}><strong>{displayOrderItems(order)}</strong><span>Room {order.room}</span></div>
      <h3>{title}</h3><p>{job?.reason ?? detail}</p>
      {stage && <ol className={styles.route} aria-label="Delivery stops">
        {['Loading bay', 'Room ' + order.room, 'Dock'].map((name, i) => <li key={name}
          aria-current={i === (['outbound', 'collection', 'securing'].includes(stage) ? 1 :
            ['returning', 'docked'].includes(stage) ? 2 : 0) ? 'step' : undefined}>{name}</li>)}
      </ol>}
      {staff && !job && canDispatch(state, order) && <button className="btn btn-primary" type="button" disabled={!available || state.orders.some(o => o.assignment)}
        onClick={() => void submit({ type: 'ASSIGN_ORDER', id: order.id, missionId: 'dispatch-' + order.id, robotId })}>Assign food robot</button>}
      {staff && active && stage === 'load' && <button className="btn btn-primary" type="button" disabled={!available}
        onClick={() => void submit({ type: 'CONFIRM_LOAD', id: order.id, missionId: job!.mission })}>Confirm bin loaded</button>}
      {!staff && active && stage === 'collection' && <button className="btn btn-primary" type="button" disabled={!available}
        onClick={() => void submit({ type: 'CONFIRM_HANDOVER', id: order.id, missionId: job!.mission })}>Confirm items collected</button>}
      <small>Order {order.id}</small>
      <a href={`/simulation/${staff ? 'staff' : 'guest'}?order=${encodeURIComponent(order.id)}`}>
        {staff ? 'Open simulation' : 'Watch delivery'}</a>
    </article>;
  }
  const orders = state.orders.filter(o => hasDeliveryRoute(o.room) && o.phase !== 'CANCELLED').toReversed();
  return <section className={styles.desk} aria-label="Room service deliveries">
    <header><div><span className={styles.plaque}>{actor?.role === 'guest' ? actor.room : 'G'}</span></div><div><h2>Room service deliveries</h2>
      <p>{actor?.role === 'guest' && robotForRoom(actor.room) ? floorNames[robotForRoom(actor.room)!] : 'Reception'} · Delivery service</p></div></header>
    {link !== 'ready' && <p className={styles.notice} role="status">{connectionText[link]}</p>}
    {issue && <p role="status">{issue}</p>}
    {orders.length ? orders.map(ticket) : <p>No deliveries for this stay yet.</p>}
  </section>;
}
