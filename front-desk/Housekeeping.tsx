'use client';

import { useState } from 'react';
import type { RoomCommand } from '../lib/hotel/lifecycle';
import { useStore } from '../lib/store';

export default function Housekeeping() {
  const { roomOperations, actor, request } = useStore();
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  if (!roomOperations || !actor || actor.role === 'guest') return null;
  const pending = roomOperations.tasks.filter(task => task.status !== 'ready');
  async function update(command: RoomCommand) {
    setBusy(true);
    setIssue('');
    const result = await request({ op: 'room-operation', command });
    if (result.error) setIssue(result.error);
    setBusy(false);
  }
  return <section className="ops-panel stay-panel" aria-label="Housekeeping queue">
    <h2>Housekeeping</h2>
    {issue && <p role="alert">{issue}</p>}
    {pending.length ? <ul>{pending.map(task => <li key={task.id} className="stay-actions">
      <span>Room {task.room} · {task.status === 'cleaned' ? 'Ready for inspection' : task.status}</span>
      {actor.role === 'worker' && task.status === 'pending' && <button type="button" className="btn btn-secondary" disabled={busy}
        onClick={() => void update({ op: 'claim-cleaning', id: task.id })}>Claim cleaning</button>}
      {actor.role === 'worker' && task.status === 'claimed' && task.worker === actor.workerId && <button type="button" className="btn btn-secondary" disabled={busy}
        onClick={() => void update({ op: 'complete-cleaning', id: task.id, inspected: true })}>Confirm room cleaned</button>}
      {actor.role === 'staff' && task.status === 'cleaned' && <button type="button" className="btn btn-secondary" disabled={busy}
        onClick={() => void update({ op: 'approve-readiness', id: task.id, inspected: true })}>Confirm inspection and release</button>}
    </li>)}</ul> : <p>No open housekeeping tasks.</p>}
  </section>;
}
