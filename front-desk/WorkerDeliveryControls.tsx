'use client';

import { useState } from 'react';
import { robotRoster } from '../lib/order-details';
import { useStore } from '../lib/store';
import type { WorkerRequest } from '../lib/worker-requests';
import type { useFleet } from './useFleet';
import LiveRobotViewport from './LiveRobotViewport';
import { simulationHeight } from './SimulationPlaceholder';

type OrderRequest = Extract<WorkerRequest, { type: 'order' }>;
type Fleet = ReturnType<typeof useFleet>;

export function WorkerDeliveryControls({ order, fleet }: { order: OrderRequest; fleet: Fleet }) {
  const { dispatch, robotStatuses } = useStore();
  const [robotId, setRobotId] = useState('');
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const { delivery } = order;

  async function apply(action: () => Promise<boolean>) {
    setBusy(true);
    setIssue('');
    if (!(await action())) setIssue('The robot or request has changed. Check its status and try again.');
    setBusy(false);
  }

  if (delivery) {
    const name = robotRoster.find(({ id }) => id === delivery.robotId)?.name ?? delivery.robotId;
    const ownsMission = fleet.ownsMission(delivery.id);
    const source = ownsMission ? fleet.robots[delivery.robotId]?.handle : undefined;
    return <>
      <p>{name} · {delivery.label}</p>
      {source && <LiveRobotViewport key={delivery.id} source={source} style={{ height: simulationHeight }}
        acceptsFrame={(frame) => frame.delivery?.orderId === order.id && frame.delivery.taskId === delivery.id} />}
      {delivery.interrupted ? <p>Review this delivery in Fleet &amp; Deliveries.</p> : ownsMission ?
        <div className="ops-delivery-actions">
          {delivery.phase === 'COLLECTING' && !delivery.loadConfirmed && <button type="button" className="btn btn-primary"
            disabled={busy || !delivery.binOpen || Boolean(order.issue)}
            onClick={() => void apply(() => fleet.confirm(order.id, delivery.robotId, delivery.id, 'COLLECTING'))}>
            Confirm loaded and send
          </button>}
          {delivery.phase === 'COLLECTING' && !delivery.loadConfirmed && <button type="button" className="btn btn-secondary" disabled={busy}
            onClick={() => void apply(() => dispatch({ type: 'RELEASE_ORDER', id: order.id, missionId: delivery.id }))}>
            Release robot
          </button>}
          <button type="button" className="btn btn-secondary" disabled={busy}
            onClick={() => void apply(() => dispatch({ type: 'INTERRUPT_MISSION', id: order.id, missionId: delivery.id }))}>
            Report robot problem
          </button>
        </div> : <p>Use the Worker tab that assigned this robot.</p>}
      {issue && <p role="alert">{issue}</p>}
    </>;
  }

  if (order.status !== 'Claimed') return null;
  if (!order.hasRoute) return <p>This room needs a configured robot route before dispatch.</p>;
  if (order.issue) return null;
  const available = robotStatuses.filter(({ id, available }) => available && fleet.robots[id]?.handle);
  const selected = available.find(({ id }) => id === robotId);
  return <form className="field" onSubmit={(event) => {
    event.preventDefault();
    if (selected && !busy) void apply(async () => await fleet.assign(order.id, selected.id) === 'accepted');
  }}>
    {available.length ? <>
      <label htmlFor={`robot-${order.id}`}>Available robots</label>
      <select className="input" id={`robot-${order.id}`} value={selected?.id ?? ''} onChange={(event) => setRobotId(event.target.value)}>
        <option value="">Choose a robot</option>
        {available.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
      <button type="submit" className="btn btn-primary" disabled={busy || !selected}>Assign robot</button>
    </> : <p role="status">No robots are ready to assign.</p>}
    {issue && <p role="alert">{issue}</p>}
  </form>;
}

export function WorkerDeliveryRecovery({ order }: { order: OrderRequest }) {
  const { dispatch } = useStore();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState(false);
  const { delivery } = order;
  if (!delivery?.interrupted) return null;
  const missionId = delivery.id;

  async function recover(delivered = false) {
    setBusy(true);
    setIssue(!(await dispatch({ type: 'RECOVER_ORDER', id: order.id, missionId, delivered })));
    setBusy(false);
  }

  return <article className="ops-panel ops-robot" id={`worker-request-${order.id}`} tabIndex={-1}>
    <h3 className="card-title">Room {order.room}</h3>
    <p>{delivery.label}</p>
    <div className="ops-delivery-actions">
      {delivery.phase === 'ARRIVED' && <button type="button" className="btn btn-secondary" disabled={busy}
        onClick={() => void recover(true)}>Record items collected</button>}
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void recover()}>Clear interrupted assignment</button>
    </div>
    {issue && <p role="alert">The delivery has changed. Check its current status and try again.</p>}
  </article>;
}
