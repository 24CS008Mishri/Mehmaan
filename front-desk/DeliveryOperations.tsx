'use client';

import { useEffect, useState } from 'react';
import { displayOrderItems, robotRoster } from '../lib/order-details';
import { chargeForOrder } from '../lib/billing';
import { needsRecovery, orderPhase, useStore, type Order } from '../lib/store';
import LiveRobotViewport from './LiveRobotViewport';
import RobotSimulation from './RobotSimulation';
import SimulationPlaceholder, { simulationHeight } from './SimulationPlaceholder';
import type { useFleet } from './useFleet';

type Fleet = ReturnType<typeof useFleet>;

const phaseLabels: Record<string, string> = {
  QUEUED: 'Waiting for assignment', COLLECTING: 'Waiting for staff to load', EN_ROUTE: 'En route',
  ARRIVED: 'At room', RETURNING: 'Returning to desk', RECALLED: 'Recalled · returning to desk',
  PARKING: 'Parking at desk', DONE: 'Delivered', AT_DESK: 'At desk', CANCELLED: 'Cancelled',
};

export function phaseLabel(phase: string) {
  return phaseLabels[phase] ?? phaseLabels[orderPhase(phase)] ?? phase;
}

export function orderStatus(order: Order) {
  const last = order.assignment?.loadConfirmed && order.phase === 'COLLECTING'
    ? 'Load confirmed · preparing departure' : phaseLabel(order.phase);
  return needsRecovery(order) ? `Recovery needed · last status ${last.toLowerCase()}` : last;
}

function Handover({ order, fleet }: { order: Order; fleet: Fleet }) {
  const assignment = order.assignment;
  if (!assignment || assignment.interrupted) return null;
  const { id, robotId, binOpen, loadConfirmed } = assignment;
  if (order.phase === 'COLLECTING') return <div className="ops-delivery-actions">
    {!loadConfirmed && <button type="button" className="btn btn-primary" disabled={!binOpen}
      onClick={() => fleet.confirm(order.id, robotId, id, 'COLLECTING')}>Confirm bin loaded</button>}
    <button type="button" className="btn btn-secondary"
      onClick={() => fleet.release(order.id, robotId, id)}>Release assignment</button>
    {!loadConfirmed && <small className="text-muted">{binOpen ? 'Load the listed items before confirming.' : 'The robot is opening the bin.'}</small>}
  </div>;
  if (order.phase === 'ARRIVED' && !order.collected) return <button type="button" className="btn btn-secondary"
    onClick={() => fleet.confirm(order.id, robotId, id, 'ARRIVED')}>Confirm items collected</button>;
  return null;
}

function Recovery({ order }: { order: Order }) {
  const { dispatch } = useStore();
  const phase = orderPhase(order.phase);
  const terminal = order.collected || ['DONE', 'RETURNING', 'PARKING', 'CANCELLED'].includes(phase);
  return <div className="ops-delivery-actions">
    <small className="text-muted">The simulation stopped. Check the handover before continuing.</small>
    {phase === 'ARRIVED' && !order.collected && <button type="button" className="btn btn-secondary"
      onClick={() => dispatch({ type: 'RECOVER_ORDER', id: order.id, delivered: true })}>Record delivered</button>}
    <button type="button" className="btn btn-secondary"
      onClick={() => dispatch({ type: 'RECOVER_ORDER', id: order.id })}>
      {terminal ? 'Clear interrupted delivery' : 'Return order to queue'}
    </button>
  </div>;
}

function waitingTime(createdAt: string, now: number) {
  const elapsed = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 60_000));
  if (!Number.isFinite(elapsed)) return 'Unknown';
  if (elapsed < 1) return '< 1 min';
  if (elapsed < 60) return `${elapsed} min`;
  if (elapsed < 1440) return `${Math.floor(elapsed / 60)} h ${elapsed % 60} min`;
  return `${Math.floor(elapsed / 1440)} days`;
}

export function OrderQueue({ fleet }: { fleet: Fleet }) {
  const { state, hydrated } = useStore();
  const [selectedId, setSelectedId] = useState('');
  const [selectedRobot, setSelectedRobot] = useState('');
  const [notice, setNotice] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const paymentPending = state.orders.filter((order) => chargeForOrder(state.billing, order.id)?.status === 'choice');
  const waiting = state.orders.filter((order) => orderPhase(order.phase) === 'QUEUED' && !order.assignment &&
    chargeForOrder(state.billing, order.id)?.status !== 'choice')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const assigned = state.orders.filter((order) => order.assignment || needsRecovery(order));
  const available = robotRoster.filter(({ id }) => fleet.robots[id].handle &&
    !assigned.some(({ assignment }) => assignment?.robotId === id));
  const selected = waiting.find(({ id }) => id === selectedId);
  const allBusy = robotRoster.every(({ id }) => assigned.some(({ assignment }) => assignment?.robotId === id));
  const choosingRobot = available.some(({ id }) => id === selectedRobot) ? selectedRobot : '';

  if (!hydrated) return <p role="status">Loading saved orders…</p>;
  return <div className="ops-delivery-sections">
    <section className="ops-panel ops-robot" aria-labelledby="waiting-title">
      <h2 className="card-title" id="waiting-title">Waiting orders</h2>
      {waiting.length ? <div className="ops-table" tabIndex={0}>
        <table className="table">
          <thead><tr><th>Room</th><th>Items</th><th>Waiting</th><th>Status</th><th>Assignment</th></tr></thead>
          <tbody>{waiting.map((order) => <tr key={order.id}>
            <td>{order.room}<br /><small className="ops-order-id text-muted">{order.id}</small></td>
            <td>{displayOrderItems(order)}</td><td>{waitingTime(order.createdAt, now)}</td>
            <td>{orderStatus(order)}</td>
            <td><button type="button" className="btn btn-secondary" aria-pressed={selected?.id === order.id}
              onClick={() => { setSelectedId(order.id); setSelectedRobot(''); setNotice(''); }}>Select order</button></td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="text-muted">No orders waiting.</p>}
      {paymentPending.length > 0 && <p className="text-muted">
        {paymentPending.length} {paymentPending.length === 1 ? 'order is' : 'orders are'} awaiting a guest payment choice.
      </p>}
      {selected && <form className="field" onSubmit={async (event) => {
        event.preventDefault();
        if (!choosingRobot || assigning) return;
        setAssigning(true);
        setNotice('Waiting for the robot to acknowledge the assignment…');
        const result = await fleet.assign(selected.id, choosingRobot);
        setAssigning(false);
        if (result === 'accepted') {
          setNotice(`Room ${selected.room} assigned to ${available.find(({ id }) => id === choosingRobot)?.name}.`);
          setSelectedId('');
          setSelectedRobot('');
        } else if (result === 'interrupted') {
          setNotice('The robot did not confirm the assignment. Check Active assignments and recovery.');
        } else {
          setNotice('The assignment could not be made. Choose an available robot and try again.');
        }
      }}>
        <strong>Assign room {selected.room} · {displayOrderItems(selected)}</strong>
        {available.length ? <>
          <label htmlFor="dispatch-robot">Available robots</label>
          <select id="dispatch-robot" className="input" value={choosingRobot}
            onChange={(event) => setSelectedRobot(event.target.value)}>
            <option value="">Choose a robot</option>
            {available.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          <button type="submit" className="btn btn-primary" disabled={!choosingRobot || assigning}>Confirm assignment</button>
        </> : <p role="status">{allBusy ? 'All robots are busy. This order will stay in the queue.' :
          'No robot is ready. This order will stay in the queue.'}</p>}
      </form>}
      {notice && <p role="status">{notice}</p>}
      {robotRoster.filter(({ id }) => fleet.robots[id].error).map(({ id, name }) =>
        <div className="ops-delivery-actions" key={id}>
          <span>{name} is unavailable.</span>
          <button type="button" className="btn btn-secondary" onClick={() => fleet.reset(id)}>Retry {name}</button>
        </div>)}
    </section>
    {assigned.length > 0 && <section className="ops-panel ops-robot" aria-labelledby="handover-title">
      <h2 className="card-title" id="handover-title">Active assignments and recovery</h2>
      {assigned.map((order) => <article key={order.id} className="ops-delivery-row" aria-label={`Assignment for room ${order.room}`}>
        <strong>Room {order.room} · {displayOrderItems(order)}</strong>
        <div>{robotRoster.find(({ id }) => id === order.assignment?.robotId)?.name ?? order.assignment?.robotId}
          {order.assignment && ' · '}{orderStatus(order)}</div>
        {needsRecovery(order) ? <Recovery order={order} /> : <Handover order={order} fleet={fleet} />}
      </article>)}
    </section>}
  </div>;
}

export function FleetSimulations({ fleet }: { fleet: Fleet }) {
  return robotRoster.map(({ id }) => {
    const { generation, error } = fleet.robots[id];
    if (error) return null;
    return <RobotSimulation key={`${id}:${generation}`} robotId={id}
      onReady={(handle) => fleet.ready(id, generation, handle)}
      onState={(state) => fleet.update(id, generation, state)}
      onError={(message) => fleet.fail(id, generation, message)}
      onCommandError={(orderId, taskId) =>
        fleet.commandError(id, generation, orderId, taskId, 'The simulator rejected a delivery command.')}
      onReleased={(orderId, taskId) => fleet.released(id, generation, orderId, taskId)} />;
  });
}

export function RobotFleet({ fleet }: { fleet: Fleet }) {
  const { state, hydrated } = useStore();
  return <section aria-label="Robot fleet">
    {robotRoster.length > 1 && <p className="text-muted">Each robot simulates its route in a separate MuJoCo world.</p>}
    <div className="ops-fleet-grid">
      {robotRoster.map(({ id, name }) => {
        const { generation, handle, error } = fleet.robots[id];
        const order = hydrated ? state.orders.find(({ assignment }) => assignment?.robotId === id) : undefined;
        const assignment = order?.assignment;
        const status = assignment && order
          ? assignment.interrupted || order.phase === 'COLLECTING' ? orderStatus(order) : phaseLabel(assignment.phase)
          : error ? 'Unavailable' : handle ? 'Available at desk' : 'Starting simulator';
        return <article className="ops-panel ops-robot" key={id} aria-label={name}>
          <div className="ops-robot-heading"><h2 className="card-title">{name}</h2><span>{status}</span></div>
          {order && <div>Room {order.room} · {displayOrderItems(order)}<br />
            <small className="ops-order-id text-muted">Order {order.id}</small>
          </div>}
          {assignment && <label className="ops-delivery-progress">
            {assignment.interrupted ? 'Last progress' : 'Current leg progress'} · {assignment.progress}%
            <progress value={assignment.progress} max={100} />
          </label>}
          {handle ? <LiveRobotViewport key={generation} source={handle} style={{ height: simulationHeight }} /> :
            <SimulationPlaceholder message={error ?? 'Starting simulator…'} />}
          {error && <button type="button" className="btn btn-secondary"
            onClick={() => fleet.reset(id)}>Retry simulator</button>}
          {order && (needsRecovery(order) ? <Recovery order={order} /> : <Handover order={order} fleet={fleet} />)}
        </article>;
      })}
    </div>
  </section>;
}
