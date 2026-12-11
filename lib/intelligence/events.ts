import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { StoreState } from '../operations';
import type { RecordState } from '../pal/database';
import { appendStayLifecycle } from './memory/lifecycle';

type Agent = 'vaani' | 'maya' | 'worker' | 'robotics';
const missions = {
  outbound: 'mission.started', EN_ROUTE: 'mission.started', collection: 'mission.arrived', ARRIVED: 'mission.arrived',
  docked: 'mission.completed', DONE: 'mission.completed', recovery: 'mission.interrupted', RECALLED: 'mission.interrupted',
} as const;
type Event = typeof missions[keyof typeof missions] | 'mission.assigned' | 'mission.collected' | 'turn.received' |
  'action.confirmation_requested' | 'order.created' | 'order.updated' | 'order.cancelled' | 'order.completed' |
  'inventory.consumed' | 'inventory.restocked' | 'service.requested' | 'service.completed' |
  'turn.clarification_requested' | 'turn.response_generated' | 'action.committed' | 'action.failed' | 'housekeeping.claimed';

const traceContext = new AsyncLocalStorage<{ key: string; turnId?: string; transcript: boolean; trace: string }>();
export const observePal = <T>(key: string, turnId: string | undefined, work: () => T, transcript = Boolean(turnId)) =>
  traceContext.run({ key, turnId, transcript, trace: randomUUID() }, work);
const checksum = (text: string) => createHash('sha256').update(text).digest('hex');
export const coreDemoScope = (key: string) => checksum('core-demo:' + key);

export function eventChanges(before: StoreState, after: StoreState, agent: Agent) {
  const events: { type: Event; resource: string; subsystem: Agent; units: number }[] = [];
  const add = (type: Event, resource: string, units = 1, subsystem = agent) => events.push({ type, resource, units, subsystem });
  const orders = new Map(before.orders.map(order => [order.id, order]));
  for (const order of after.orders) {
    const previous = orders.get(order.id);
    if (!previous) add('order.created', order.id, order.items.length);
    else if (/^cancelled$/i.test(order.phase) && !/^cancelled$/i.test(previous.phase)) add('order.cancelled', order.id);
    else if (order.collected && !previous.collected) add('order.completed', order.id);
    else if (JSON.stringify(order.items) !== JSON.stringify(previous.items)) add('order.updated', order.id, order.items.length);
    if ((order.assignment || order.ros) && !previous?.assignment && !previous?.ros) add('mission.assigned', order.id, 1, 'robotics');
    if (order.collected && !previous?.collected && (order.assignment || order.ros || previous?.assignment || previous?.ros)) {
      add('mission.collected', order.id, 1, 'robotics');
    }
    const phase = order.ros?.stage ?? order.assignment?.phase;
    const event = phase && missions[phase as keyof typeof missions];
    if (event && phase !== (previous?.ros?.stage ?? previous?.assignment?.phase)) add(event, order.id, 1, 'robotics');
    if (order.assignment?.interrupted && !previous?.assignment?.interrupted && event !== 'mission.interrupted') {
      add('mission.interrupted', order.id, 1, 'robotics');
    }
  }
  const movements = new Set(before.inventory?.activity.map(activity => activity.id));
  for (const activity of after.inventory?.activity ?? []) {
    if (movements.has(activity.id)) continue;
    if (activity.kind === 'receive' && activity.change > 0) add('inventory.restocked', activity.id, activity.change);
    if (['order', 'amendment'].includes(activity.kind) && activity.change < 0) add('inventory.consumed', activity.id, -activity.change);
  }
  const requests = new Map(before.escalations.map(item => [item.id ?? item.createdAt, item.status]));
  for (const item of after.escalations) {
    const id = item.id ?? item.createdAt;
    if (!requests.has(id)) add('service.requested', id);
    else if (item.status === 'Resolved' && requests.get(id) !== 'Resolved') add('service.completed', id);
  }
  return events;
}

export function snapshotPal(doc: RecordState) {
  const trace = traceContext.getStore();
  const session = trace && doc.sessions[trace.key];
  const turn = session && trace?.turnId && session.conversation.turns[trace.turnId];
  return { state: structuredClone(doc.state), revision: doc.revision, sessionKeys: new Set(Object.keys(doc.sessions)),
    demandRevisions: Object.fromEntries(Object.entries(doc.observedDemand ?? {}).map(([key, row]) => [key, row.revision])),
    hotel: structuredClone(doc.hotel), reviews: Object.fromEntries(Object.entries(doc.operationReviews ?? {}).map(([id, reviews]) => [id, reviews.length])),
    trace, actor: session?.actor.role, hadTurn: Boolean(turn) };
}

export async function appendCommittedEvents(client: PoolClient, before: ReturnType<typeof snapshotPal>, doc: RecordState, demo?: string) {
  const { trace, actor } = before;
  const agent = actor === 'guest' ? 'vaani' : actor === 'worker' ? 'worker' : 'maya';
  const events = eventChanges(before.state, doc.state, agent);
  const extended: typeof events = [];
  const turn = trace?.turnId && doc.sessions[trace.key]?.conversation.turns[trace.turnId];
  if (!before.hadTurn && turn && trace?.turnId) {
    const add = (type: Event, units = 1) => extended.push({ type, resource: trace.turnId!, subsystem: agent, units });
    if (trace.transcript) events.push({ type: 'turn.received', resource: trace.turnId, subsystem: agent, units: 1 });
    if (turn.status === 'pending') events.push({
      type: 'action.confirmation_requested', resource: trace.turnId, subsystem: agent, units: 1,
    });
    if (turn.status === 'missing') add('turn.clarification_requested');
    if (turn.status === 'failed') add('action.failed');
    if (doc.revision !== before.revision && turn.receipts.length) add('action.committed', turn.receipts.length);
    if (turn.spoken && !turn.repeated) add('turn.response_generated');
  }
  const correlation = trace?.trace ?? randomUUID();
  if (!demo) {
    await appendStayLifecycle(client, before, doc, correlation);
    for (const [key, row] of Object.entries(doc.observedDemand ?? {})) {
      if (before.demandRevisions[key] === row.revision) continue;
      await client.query("SELECT set_config('mehmaan.scope_kind','hotel',true),set_config('mehmaan.scope_id','hotel',true)");
      await client.query("SELECT mehmaan_core.publish_learning_activity('inventory.day_observed',$1,$2,$3)",
        [correlation, 'allocation:' + checksum(JSON.stringify([key, row.revision])),
          JSON.stringify({ item: row.item, day: row.day, allocated: row.allocated })]);
    }
    const publish = (name: string, key: string) => client.query('SELECT mehmaan_core.publish_operations_event($1,$2,$3)',
      [name, correlation, checksum(JSON.stringify([name, key]))]);
    for (const [key, task] of Object.entries(doc.hotel?.housekeeping ?? {})) {
      const previous = before.hotel?.housekeeping[key];
      if (!previous) await publish('housekeeping.created', task.id);
      if (task.claimedAt && !previous?.claimedAt) extended.push({ type: 'housekeeping.claimed', resource: task.id, subsystem: 'worker', units: 1 });
      if (task.completedAt && !previous?.completedAt) await publish('housekeeping.completed', task.id);
    }
    for (const booking of Object.values(doc.hotel?.reservations ?? {})) {
      if (!before.hotel?.reservations[booking.id]) await publish('room.reserved', booking.id);
    }
    if (JSON.stringify(before.hotel?.readiness ?? {}) !== JSON.stringify(doc.hotel?.readiness ?? {}))
      await publish('room.status_changed', correlation);
    const oldRooms = new Map(Object.values(before.state.billing?.stays ?? {}).map(stay => [stay.id, stay.room]));
    if (Object.values(doc.state.billing?.stays ?? {}).some(stay => oldRooms.has(stay.id) && oldRooms.get(stay.id) !== stay.room))
      await publish('room.transfer_completed', correlation);
    for (const [id, reviews] of Object.entries(doc.operationReviews ?? {})) {
      if (reviews.length > (before.reviews[id] ?? 0) && ['inventory', 'service'].includes(reviews.at(-1)?.observation?.category ?? ''))
        await publish('anomaly.reviewed', `${id}:${reviews.length}`);
    }
  }
  if (extended.length) {
    const capability = await client.query<{ supported: boolean }>(`SELECT
      pg_catalog.obj_description('mehmaan_core.append_pal_event(text,text,uuid,text,text,uuid,text,jsonb)'::regprocedure, 'pg_proc')
      = 'voice activity v1' AS supported`);
    if (capability.rows[0]?.supported) events.push(...extended);
  }
  for (const event of events) {
    const id = checksum(JSON.stringify([event.type, event.resource, trace?.turnId ?? doc.revision, event.units]));
    const source = event.subsystem === 'robotics' ? 'simulation' : demo ? 'synthetic' : 'real';
    await client.query('SELECT mehmaan_core.append_pal_event($1,$2,$3,$4,$5,$6,$7,$8)', [
      demo ? 'demo' : 'hotel', demo ? coreDemoScope(demo) : 'hotel', randomUUID(), event.type, source, correlation, id,
      JSON.stringify({ subsystem: event.subsystem, units: Math.min(event.units, 99_999_999) }),
    ]);
  }
}
