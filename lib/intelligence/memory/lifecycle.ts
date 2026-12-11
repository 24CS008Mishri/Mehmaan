import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { RecordState } from '../../pal/database';

export function stayMemorySubject(stayId: string, demoActor = '') {
  return createHash('sha256').update(JSON.stringify(['vaani-stay-v1', stayId, demoActor])).digest('hex');
}

export function revokeStayAccess(doc: RecordState, stayId: string) {
  for (const [key, session] of Object.entries(doc.sessions)) {
    if (session.actor.role === 'guest' && session.actor.stayId === stayId) delete doc.sessions[key];
  }
  for (const [key, invite] of Object.entries(doc.invites ?? {})) {
    if (invite.stayId === stayId) delete doc.invites![key];
  }
}

export function closedStays(before: RecordState['state'], after: RecordState['state']) {
  const active = new Set(Object.values(before.billing?.stays ?? {}).filter(stay => !stay.checkedOutAt).map(stay => stay.id));
  return Object.values(after.billing?.stays ?? {}).filter(stay => stay.checkedOutAt && active.has(stay.id));
}

export async function appendRequiredClosures(client: PoolClient, before: RecordState['state'], after: RecordState['state'], trace: string) {
  const closed = closedStays(before, after);
  if (!closed.length) return;
  const { rows: [schema] } = await client.query("SELECT to_regprocedure('mehmaan_core.record_stay_lifecycle(text,text,uuid)') IS NOT NULL AS installed");
  if (!schema.installed) return;
  for (const stay of closed) await client.query('SELECT mehmaan_core.record_stay_lifecycle($1,$2,$3)',
    [stayMemorySubject(stay.id), 'guest.checked_out', trace]);
}

export async function appendStayLifecycle(client: PoolClient, before: Pick<RecordState, 'state'> & { sessionKeys: Set<string> },
  after: RecordState, trace: string) {
  const append = (id: string, name: string) =>
    client.query('SELECT mehmaan_core.record_stay_lifecycle($1,$2,$3)', [stayMemorySubject(id), name, trace]);
  const oldStays = new Map(Object.values(before.state.billing?.stays ?? {}).map(stay => [stay.id, stay]));
  for (const stay of Object.values(after.state.billing?.stays ?? {})) {
    const prior = oldStays.get(stay.id);
    if (prior && !prior.checkedOutAt && stay.checkedOutAt) await append(stay.id, 'guest.checked_out');
    if (!prior && !stay.checkedOutAt) await append(stay.id, 'guest.checked_in');
  }
  for (const [key, session] of Object.entries(after.sessions)) {
    if (!before.sessionKeys.has(key) && session.actor.role === 'guest' && session.actor.stayId) {
      await append(session.actor.stayId, 'guest.session_initialized');
    }
  }
}
