import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { fileDatabase, inDemo, withDatabase, type RecordState } from '../../lib/pal/database';
import { hotelAccess } from '../../lib/pal/hotel-mode';
import { workerAccounts } from '../../lib/pal/worker-accounts';
import { displayOrderItems } from '../../lib/order-details';
import { activeStay } from '../../lib/worker-requests';
import { workerMayViewOrder } from '../../lib/pal/service-orchestration';
import { pickupFor } from '../../lib/service-departments';
import { chargeForOrder, belongsToStay, currentStay } from '../../lib/billing';
import { canDispatch, createDemoState, restoreOrders, storeReducer, type StoreAction, type StoreState } from '../../lib/operations';
import type { Actor } from '../../lib/pal/contracts';
import { configuredRooms, hasDeliveryRoute, robotForRoom, robots, type RobotId } from '../phase4b/routes';
import { robotId, room, type Connection, type Delivery, type Stage } from './profile';

export const enabled = () => process.env.MEHMAAN_SIMULATION === 'ros102';
export const hotelScope = 'hotel-room-102';
export const hotelEnabled = () => enabled() && hotelAccess();
export function localRequest(req: Request) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(req.url).hostname) &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.get('host') ?? '');
}
export function seed(): StoreState {
  const demo = createDemoState();
  return restoreOrders({ ...demo, simulation: 'ros102', orders: [], escalations: [],
    billing: { stays: { [room]: currentStay(undefined, room) }, charges: {}, attempts: {} } });
}

const point = z.tuple([z.number(), z.number()]);
const lidarSchema = z.object({
  hits: z.array(point).max(180), pose: z.tuple([z.number(), z.number(), z.number()]).nullable(),
  recent: z.enum(['Stopped','Slowing']).optional(), replanned: z.boolean().optional(), stamp: z.number(), path: z.array(point).max(120), behavior: z.string().max(80),
});
export function staffLidar(scope: string, id: RobotId = robotId) {
  const stationState = station(id);
  if (stationState.scope && stationState.scope !== scope) return;
  const sample = read(stationState);
  if (!sample?.lidar || Date.now() - Math.min(stationState.seen, stationState.clock_seen) >= 1500 ||
      sample.sim_s - sample.lidar.stamp >= .6 || sample.sim_s < sample.lidar.stamp) return;
  return sample.lidar;
}
export function corridorPeople(scope:string,id:RobotId){
  const s=station(id);
  if ((s.scope && s.scope!==scope) || Date.now()-Math.min(s.seen,s.clock_seen)>1500) return [];
  return read(s)?.people ?? [];
}
const sampleSchema = z.object({
  people:z.array(z.tuple([z.enum(['gallery_guest','service_cart']),z.number(),z.number(),z.number(),z.union([z.literal(0),z.literal(1)])])).max(2).optional(),
  battery: z.number().min(0).max(100).optional(), failure_serial: z.number().int().optional(), failure_reason: z.string().optional(),
  automatic: z.boolean().optional(), robotId: z.enum(robots).default(robotId), boot: z.string().regex(/^[a-f0-9]{32}$/), sample: z.number().int().positive(), sim_s: z.number(),
  lidar: lidarSchema.optional(),
  destination: z.string().nullable().optional(), routes: z.array(z.string()).optional(),
  pickup: z.enum(['loading', 'housekeeping']).optional(),
  pickups: z.array(z.enum(['loading', 'housekeeping'])).optional(),
  phase: z.string(), step: z.string(), mission: z.string(), ready: z.boolean(),
  pose: z.tuple([z.number(), z.number(), z.number()]).nullish(),
  fresh: z.boolean(), handoff: z.boolean(), lid: z.number().nullable(),
  facts: z.object({ load_confirmed: z.boolean().optional(), collection_confirmed: z.boolean().optional(),
    mission_complete: z.boolean().optional(), mission_returned: z.boolean().optional() }),
});
type Sample = z.infer<typeof sampleSchema>;
type Station = { scope: string | null; order_id: string | null; mission: string | null;
  snapshot: string | null; seen: number; clock_seen: number };

// The singleton reservation and the PAL order share the same BEGIN IMMEDIATE transaction.
// Keep the original ground station and its in-flight reservations intact.
const stationTables = {robot_1: 'ros_station', robot_2: 'ros_station_2', robot_3: 'ros_station_3'} as const;
function station(id: RobotId = robotId) {
  const table = stationTables[id];
  if (process.env.PAL_DATABASE_URL || process.env.VERCEL) throw Error('Local PAL_DB_PATH required');
  const db = fileDatabase();
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    id INTEGER PRIMARY KEY CHECK(id=1), scope TEXT, order_id TEXT, mission TEXT, snapshot TEXT,
    seen REAL NOT NULL DEFAULT 0, clock_seen REAL NOT NULL DEFAULT 0);
    INSERT OR IGNORE INTO ${table}(id) VALUES(1)`);
  return db.prepare(`SELECT * FROM ${table} WHERE id=1`).get() as unknown as Station;
}

export function hotelRooms(): readonly string[] {
  if (!hotelEnabled()) return configuredRooms;
  const now = Date.now();
  return [...new Set(robots.flatMap(id => {
    const current = station(id);
    if ((current.scope && current.scope !== hotelScope) || now - current.seen >= 3500) return [];
    return (read(current)?.routes ?? []).filter(room => robotForRoom(room) === id);
  }))];
}
// Older Room 102 controllers omitted the destination field from their snapshots.
function reportedDestination(sample?: Sample) {
  return sample?.routes ? sample.destination : sample?.destination ?? room;
}
export function inspectionAvailable(scope: string, order: StoreState['orders'][number]) {
  const id = robotForRoom(order.room), job = order.ros;
  if (!id || !job || job.stage !== 'recovery' || order.collected || order.assignment?.id !== job.mission) return false;
  const st = station(id), snap = read(st);
  return st.scope === scope && st.order_id === order.id && st.mission === job.mission && connection(scope,st) === 'ready' &&
    !!snap?.ready && snap.phase === 'DOCKED' && snap.step === 'idle' &&
    ((snap.boot !== job.boot && !snap.mission) || (snap.mission === job.mission && !!snap.facts.mission_returned));
}
function read(s: Station): Sample | undefined { return s.snapshot ? JSON.parse(s.snapshot) : undefined; }
export function connection(scope: string, s = station()): Connection {
  const snap = read(s);
  if (!snap || Date.now() - s.seen > 3500 || Date.now() - s.clock_seen > 3500) return 'offline';
  if (s.scope && s.scope !== scope) return 'busy';
  if (!snap.fresh) return 'unverified';
  if (!s.scope && (snap.phase !== 'DOCKED' || snap.step !== 'idle')) return 'busy';
  if (!s.scope && !snap.ready) return 'unverified';
  return 'ready';
}

export function robotConnection(scope: string, id: RobotId) { return connection(scope, station(id)); }

export function dispatchBlock(state: StoreState, id: RobotId = robotId) {
  const reservation = station(id);
  if (reservation.scope) {
    const order = state.orders.find(o => o.id === reservation.order_id);
    const sample = read(reservation);
    if (reservation.scope !== hotelScope || order?.ros?.mission !== reservation.mission ||
        order?.assignment?.id !== reservation.mission || order?.ros?.stage === 'recovery' ||
        (sample && sample.boot !== order?.ros?.boot))
      return 'Stale reservation. Check the ROS mission before dispatch.';
  }
  const status = connection(hotelScope, reservation);
  if (status === 'offline') return 'ROS offline or telemetry stale.';
  if (status === 'unverified') return 'Waiting for verified robot sensors and dock pose.';
  if (!reservation.scope) {
    const battery = read(reservation)?.battery;
    if (battery === undefined) return 'Waiting for verified battery telemetry.';
    if (battery < 25) return 'Charging · dispatch resumes at 25%.';
  }
  if (reservation.scope || status === 'busy') return 'Robot busy with another delivery.';
  if (state.orders.some(o => o.assignment?.robotId === id))
    return 'Stale assignment. Review the interrupted delivery before dispatch.';
}

export function sameDispatch(state: StoreState, actor: Actor, action: StoreAction) {
  if (actor.role !== 'staff' || action.type !== 'ASSIGN_ORDER') return false;
  return state.orders.some(o => o.id === action.id && o.ros?.command === action.missionId && robotForRoom(o.room) === action.robotId);
}

export function deliveryAction(state: StoreState, actor: Actor, action: StoreAction, scope: string): StoreState | undefined {
  const order = 'id' in action && state.orders.find(o => o.id === action.id);
  const id = order && robotForRoom(order.room);
  const job = order && order.ros;
  const operator = hotelAccess() ? actor.role === 'worker' && order && order.claimedBy === actor.workerId &&
    workerMayViewOrder(order, actor.workerId) &&
    activeStay(state, order.stayRoom ?? order.room, order.stayId) : actor.role === 'staff';
  if (action.type === 'ASSIGN_ORDER') {
    if (!operator || !order || !id || action.robotId !== id || !canDispatch(state, order, true)) return state;
    const s = station(id);
    if (s.scope || connection(scope, s) !== 'ready') return state;
    const snap = read(s)!;
    const pickup = order.serviceTask && pickupGoal(order.serviceTask.department);
    if (pickup && !snap.pickups?.includes(pickup)) return state;
    if ((snap.battery ?? 0) < 25 || (snap.automatic && hotelAccess() && nextClaimedOrder(state, id)?.id !== order.id)) return state;
    if (!(snap.routes ?? [room]).includes(order.room)) return state;
    const mission = randomUUID().replaceAll('-', '');
    const assigned = storeReducer(state, { ...action, missionId: mission, owner: 'ros102' });
    if (assigned === state) return state;
    fileDatabase().prepare(`UPDATE ${stationTables[id]} SET scope=?,order_id=?,mission=? WHERE id=1`).run(scope, order.id, mission);
    const ros: Delivery = { destination: order.room, pickup, mission, command: action.missionId, boot: snap.boot, previous: snap.mission, stage: 'dispatch' };
    return { ...assigned, orders: assigned.orders.map(o => o.id === order.id ? { ...o, ros } : o) };
  }
  if (action.type === 'CONFIRM_LOAD' || action.type === 'CONFIRM_HANDOVER') {
    if (!order || !id || !job || order.room !== (job.destination ?? room) || job.mission !== action.missionId || order.assignment?.id !== job.mission) return state;
    const s = station(id);
    if (connection(scope, s) !== 'ready' || s.scope !== scope || s.order_id !== order.id || s.mission !== job.mission) return state;
    const isLoad = action.type === 'CONFIRM_LOAD';
    if (isLoad ? !operator || order.fulfillmentIssue : actor.role !== 'guest' || actor.room !== order.room || !belongsToStay(state.billing, order, actor.room)) return state;
    const snap = read(s);
    if (job.stage !== (isLoad ? 'load' : 'collection') || !snap?.handoff ||
        snap.boot !== job.boot || snap.mission !== job.mission || reportedDestination(snap) !== order.room ||
        (job.pickup && snap.pickup !== job.pickup) ||
        snap.phase !== (isLoad ? 'WAITING_FOR_LOAD' : 'WAITING_FOR_COLLECTION')) return state;
    const ros: Delivery = isLoad ? { ...job, requestedLoad: actor.role === 'worker' ? actor.workerId : actor.id, stage: 'departing' } :
      { ...job, requestedCollection: actor.id, collectedAt: Date.now(), stage: 'securing' };
    return { ...state, orders: state.orders.map(o => o.id === order.id ? { ...o, ros } : o) };
  }
  if (action.type === 'RECOVER_ORDER' && order && job && id && operator &&
      job.mission === action.missionId && job.stage === 'recovery' && !order.collected) {
    if (!inspectionAvailable(scope, order) || Boolean(action.delivered) !== Boolean(job.requestedCollection)) return state;
    if (action.delivered && job.requestedCollection) {
      if (order.phase !== 'ARRIVED') return state;
      const acknowledged = storeReducer(state,{type:'CONFIRM_HANDOVER',id:order.id,missionId:job.mission,actor:job.requestedCollection});
      if (!acknowledged.orders.find(o=>o.id===order.id)?.assignment?.handedOverBy) return state;
      const done = storeReducer(acknowledged,{type:'SYNC_MISSION',id:order.id,missionId:job.mission,robotId:id,
        phase:'DONE',progress:100,atDesk:true,binOpen:false,collected:true});
      if (done.orders.find(o=>o.id===order.id)?.assignment) return state;
      release(id);
      return {...done,orders:done.orders.map(o=>o.id===order.id ? {...o,ros:{...job,stage:'docked',reason:undefined}} : o)};
    }
    const interrupted = storeReducer(state,{type:'INTERRUPT_MISSION',id:order.id,missionId:job.mission});
    const queued = storeReducer(interrupted,action);
    if (queued.orders.find(o=>o.id===order.id)?.assignment) return state;
    release(id);
    return {...queued,orders:queued.orders.map(o=>o.id===order.id ? {...o,ros:undefined} : o)};
  }
  if (action.type === 'BILLING' && action.action.kind === 'checkout' &&
      state.orders.some(o => o.ros && o.assignment)) return state;
  if (['SYNC_MISSION', 'RELEASE_ORDER', 'RECOVER_ORDER', 'INTERRUPT_MISSION', 'CHANGE_ROOM'].includes(action.type) ||
      order && job && order.assignment && ['CANCEL_ORDER', 'AMEND_ORDER'].includes(action.type)) return state;
}

function reconcile(doc: RecordState, s: Station, snap: Sample, robotId: RobotId) {
  const order = doc.state.orders.find(o => o.id === s.order_id);
  if (!order?.ros || order.ros.mission !== s.mission || order.assignment?.robotId !== robotId ||
      order.assignment.id !== s.mission) return;
  const job = order.ros;
  const destination = job.destination ?? room;
  const command = (cmd: string) => ({ destination, command: cmd, mission: job.mission, order: order.id, robot: robotId, commandId: job.command });
  let reason: string | undefined;
  let stage: Stage = job.stage;
  let state = doc.state;
  const sync = (phase: 'COLLECTING' | 'EN_ROUTE' | 'ARRIVED' | 'RETURNING' | 'DONE', binOpen = false) => {
    state = storeReducer(state, { type: 'SYNC_MISSION', id: order.id, missionId: job.mission, robotId,
      phase, progress: phase === 'DONE' ? 100 : 0, atDesk: phase === 'DONE', binOpen,
      collected: phase === 'RETURNING' || phase === 'DONE' });
  };
  if (order.room !== destination || !hasDeliveryRoute(destination) ||
      (snap.mission === job.mission && (reportedDestination(snap) !== destination || job.pickup && snap.pickup !== job.pickup)))
    reason = 'Destination or pickup mismatch. Inspect the reservation locally.';
  else if (!(snap.routes ?? [room]).includes(destination)) reason = 'The controller has no route to this destination.';
  else if (snap.boot !== job.boot) {
    if (snap.fresh && snap.ready && snap.phase === 'DOCKED' && snap.step === 'idle' && !snap.mission) {
      if (order.collected && order.assignment.handedOverBy) {
        sync('DONE'); doc.state = {...state, orders:state.orders.map(o=>o.id===order.id ? {...o, ros:{...job,stage:'docked',reason:undefined}} : o)};
        doc.revision++; release(robotId); return;
      }
      if (!job.requestedLoad && !order.loaded && !order.assignment.loadConfirmed && !job.startIssued) {
        const queued = storeReducer(state,{type:'RELEASE_ORDER',id:order.id,missionId:job.mission});
        if (queued !== state) {
          doc.state = {...queued,orders:queued.orders.map(o=>o.id===order.id ? {...o,ros:undefined} : o)};
          doc.revision++; release(robotId); return;
        }
      }
    }
    reason = job.requestedCollection ? 'Controller restarted after guest confirmation. Inspect the docked bin to reconcile delivery.' :
      'Controller restarted. Inspect the undelivered items at the dock before requeueing.';
  }
  else if (snap.mission !== job.mission) {
    if (stage === 'dispatch' && snap.mission === job.previous) {
      if (!snap.fresh || !snap.ready || snap.phase !== 'DOCKED' || snap.step !== 'idle' || (snap.battery ?? 0) < 25) return;
      if (!job.startIssued) {
        job.startIssued = true;
        doc.revision++;
      }
      return command(`start_if/${job.boot}/${job.previous}${snap.routes ? "/" + destination : ""}${job.pickup ? "/" + job.pickup : ""}`);
    }
    if (stage === 'dispatch' && !job.startIssued && snap.mission !== job.previous) {
      // Compare-and-start lost to a different physical mission. This order never started.
      state = storeReducer(state, { type: 'RELEASE_ORDER', id: order.id, missionId: job.mission });
      doc.state = { ...state, orders: state.orders.map(o => o.id === order.id ? { ...o, ros: undefined } : o) };
      doc.revision++;
      release(robotId);
      return;
    }
    reason = 'The physical mission does not match the reservation.';
  } else if (!snap.fresh || (snap.facts.mission_complete && !snap.ready) || snap.phase === 'RECOVERY_REQUIRED' || snap.facts.mission_returned) {
    reason = !snap.fresh ? 'Waiting for fresh pose, lid and LiDAR readings.' : snap.facts.mission_returned ?
      'Returned to dock. Inspect the undelivered items before requeueing.' :
      snap.phase === 'RECOVERY_REQUIRED' && snap.failure_reason || 'Waiting for verified docking and robot readiness.';
    if (snap.phase === 'RECOVERY_REQUIRED' && snap.fresh && (snap.battery ?? 100) > 5 &&
        snap.failure_serial != null && /Nav2|navigating timed out/i.test(reason)) {
      if (job.retrySerial !== snap.failure_serial && (job.retryCount ?? 0) < 2) {
        job.retrySerial = snap.failure_serial;
        job.retryCount = (job.retryCount ?? 0) + 1;
        job.retryAfter = snap.sim_s + 5;
        doc.revision++;
      }
      if (job.retrySerial === snap.failure_serial && job.retryAfter != null) {
        if (snap.sim_s >= job.retryAfter) return command('retry_if/' + snap.failure_serial);
        reason += ' · Waiting to retry (' + job.retryCount + '/2).';
      } else reason += ' · Inspect route before operator retry.';
    }
  } else {
    const facts = snap.facts;
    if ((facts.load_confirmed && !job.requestedLoad) || (facts.collection_confirmed && !job.requestedCollection))
      reason = 'A handoff was recorded outside the website. Inspect the order locally.';
    else {
      if (facts.load_confirmed && !order.assignment.loadConfirmed) {
        state = storeReducer(state, { type: 'CONFIRM_LOAD', id: order.id, missionId: job.mission, actor: job.requestedLoad });
      }
      if (facts.collection_confirmed && !order.assignment.handedOverBy) {
        state = storeReducer(state, { type: 'CONFIRM_HANDOVER', id: order.id, missionId: job.mission, actor: job.requestedCollection });
      }
      if (facts.mission_complete && facts.collection_confirmed && snap.step === 'idle' && snap.ready) {
        stage = 'docked'; sync('DONE'); release(robotId);
      } else if (facts.collection_confirmed) { stage = 'returning'; sync('RETURNING'); }
      else if (snap.phase === 'WAITING_FOR_COLLECTION' && snap.handoff && facts.load_confirmed) {
        if (job.requestedCollection) return command('collect');
        stage = 'collection'; sync('ARRIVED', true);
      } else if (facts.load_confirmed && snap.step !== 'closing') { stage = 'outbound'; sync('EN_ROUTE'); }
      else if (facts.load_confirmed) { stage = 'departing'; }
      else if (snap.phase === 'WAITING_FOR_LOAD' && snap.handoff) {
        if (job.requestedLoad) return command('load');
        stage = 'load'; sync('COLLECTING', true);
      } else stage = 'loading';
    }
  }
  if (reason) stage = 'recovery';
  if (state !== doc.state || stage !== job.stage || reason !== job.reason) {
    doc.state = { ...state, orders: state.orders.map(o => o.id === order.id ? { ...o, ros: { ...job, stage, reason, arrivedAt: job.arrivedAt ?? (stage === 'collection' ? Date.now() : undefined) } } : o) };
    doc.revision++;
    console.info('[Room ' + destination + ']', order.id, job.mission, stage, reason ?? '');
  }
}
function release(id: RobotId) {
  fileDatabase().exec(`UPDATE ${stationTables[id]} SET scope=NULL,order_id=NULL,mission=NULL WHERE id=1`);
}

const pickupGoal = (department: 'FNB' | 'HOUSEKEEPING') => department === 'FNB' ? 'loading' : 'housekeeping';

export function floorQueue(state: StoreState, id: RobotId) {
  // Stable sort keeps authoritative commit order when timestamps are equal.
  return state.orders.filter(o => !o.serviceParent && robotForRoom(o.room) === id && o.phase === 'QUEUED' && !o.assignment)
    .sort((a,b) => (a.serviceTask?.readyAt ?? a.createdAt).localeCompare(b.serviceTask?.readyAt ?? b.createdAt) ||
      (a.serviceTask || b.serviceTask ? a.id.localeCompare(b.id) : 0));
}

export function queueOverview(state: StoreState, id: RobotId) {
  const s = station(id), snap = read(s);
  const fresh = snap && Date.now()-Math.min(s.seen,s.clock_seen) < 3500;
  const workers = workerAccounts();
  const active = state.orders.find(o=>o.assignment?.robotId===id);
  return { battery: fresh ? snap.battery : undefined, active:active ? {room:active.room,stage:active.ros?.stage,reason:active.ros?.reason,
    pickup: active.ros?.pickup} : undefined,
    pending:floorQueue(state,id).map(o=>({id:o.id,room:o.room,items:displayOrderItems(o),
      pickup: o.serviceTask && pickupFor(o.room, o.serviceTask.department)?.id, readyAt: o.serviceTask?.readyAt, reason:
      chargeForOrder(state.billing,o.id)?.status==='choice' ? 'Awaiting payment' : o.fulfillmentIssue ? 'Fulfillment on hold' :
      o.serviceTask && !o.serviceTask.readyAt ? 'Awaiting preparation or station handoff' :
      o.serviceTask && fresh && !snap.pickups?.includes(pickupGoal(o.serviceTask.department)) ? 'Pickup unsupported by controller' :
      !o.claimedBy ? 'Needs Worker claim' : !activeStay(state,o.stayRoom ?? o.room,o.stayId) ? 'Stay inactive' :
      !workers.has(o.claimedBy) ? 'Worker unavailable' : fresh && !(snap.routes ?? [room]).includes(o.room) ? 'Route unavailable' : 'Queued'})) };
}
function nextClaimedOrder(state: StoreState, id: RobotId) {
  const workers = workerAccounts();
  const snapshot = read(station(id));
  const routes = snapshot?.routes ?? [room];
  return floorQueue(state,id).find(order => routes.includes(order.room) && order.claimedBy &&
    (!order.serviceTask || snapshot?.pickups?.includes(pickupGoal(order.serviceTask.department))) &&
    (!order.serviceTask || state.workerAvailability?.[order.claimedBy] !== 'OFFLINE' && workerMayViewOrder(order, order.claimedBy)) &&
    workers.has(order.claimedBy) && activeStay(state, order.stayRoom ?? order.room, order.stayId) &&
    canDispatch(state, order, true));
}

export async function bridgeTick(req: Request, payload: unknown) {
  const secret = process.env.MEHMAAN_BRIDGE_TOKEN ?? '';
  const input = Buffer.from(req.headers.get('authorization') ?? '');
  const expected = Buffer.from('Bearer ' + secret);
  if (!localRequest(req) || secret.length < 32 || input.length !== expected.length || !timingSafeEqual(input, expected))
    return Response.json({ error: 'Forbidden' }, { status: 403 });
  const parsed = sampleSchema.safeParse(payload);
  if (!parsed.success) return Response.json({ error: 'Invalid snapshot' }, { status: 400 });
  const snap = parsed.data;
  const id = snap.robotId;
  if ((snap.routes ?? [room]).some(target => robotForRoom(target) !== id))
    return Response.json({ error: 'Controller routes do not match its floor' }, { status: 400 });
  const initial = station(id);
  const scope = initial.scope;
  const apply = () => withDatabase(doc => {
    const s = station(id);
    if (s.scope !== scope) return;
    const last = read(s);
    if (last?.boot === snap.boot && snap.sample <= last.sample) return;
    if (last && last.boot !== snap.boot) {
      const db = fileDatabase();
      db.exec('CREATE TABLE IF NOT EXISTS ros_retired_boot (robot TEXT, boot TEXT, PRIMARY KEY(robot,boot))');
      if (db.prepare('SELECT 1 FROM ros_retired_boot WHERE robot=? AND boot=?').get(id,snap.boot)) return;
      db.prepare('INSERT OR IGNORE INTO ros_retired_boot VALUES (?,?)').run(id,last.boot);
    }
    const now = Date.now();
    const clock = last?.boot !== snap.boot || last.sim_s !== snap.sim_s ? now : s.clock_seen;
    fileDatabase().prepare(`UPDATE ${stationTables[id]} SET snapshot=?,seen=?,clock_seen=? WHERE id=1`).run(JSON.stringify(snap), now, clock);
    if (scope && now-clock < 3500) return reconcile(doc, s, snap, id);
  }, Boolean(scope) || read(initial)?.boot !== snap.boot);
  if (scope && (scope === hotelScope) !== hotelAccess()) return Response.json({ next: null });
  const next = scope && scope !== hotelScope ? await inDemo(scope, apply) : await apply();
  if (!scope && snap.automatic && hotelEnabled() && snap.ready && snap.step === 'idle' &&
      await withDatabase(doc => Boolean(nextClaimedOrder(doc.state,id)), false)) {
    // Recheck eligibility inside the same write transaction as the station reservation.
    await withDatabase(doc => {
      const order = nextClaimedOrder(doc.state,id);
      if (!order?.claimedBy || dispatchBlock(doc.state,id)) return;
      const state = deliveryAction(doc.state, {id:order.claimedBy,role:'worker',workerId:order.claimedBy},
        {type:'ASSIGN_ORDER',id:order.id,robotId:id,missionId:randomUUID()}, hotelScope);
      if (state && state !== doc.state) { doc.state = state; doc.revision++; }
    });
  }
  return Response.json({ next: next ?? null });
}

export function dashboard(state: StoreState, scope: string, id: RobotId = robotId) {
  return { ...state, ...(hotelAccess() ? { hotelSimulation: true } : { simulation: 'ros102' as const }), connection: robotConnection(scope,id),
    orders: state.orders.map(o => o.ros ? { ...o, ros: { stage: o.ros.stage, mission: o.ros.mission,
      command: o.ros.command, reason: o.ros.reason } } : o) };
}

// An unreserved controller may be exercised directly from ROS. Only hotel staff
// can follow those trips. Guests can see the parked robot between deliveries.
export function unreservedRobot(allowStandalone: boolean, robotId: RobotId = robots[0]) {
  const s = station(robotId);
  const snap = read(s);
  const ageMs = Date.now() - Math.min(s.seen, s.clock_seen);
  if (s.scope || !snap?.pose || snap.lid == null || !snap.fresh || ageMs >= 3500) return null;
  const docked = snap.phase === 'DOCKED' && snap.step === 'idle';
  if (docked ? !snap.ready : !allowStandalone) return null;
  return { docked, destination: docked ? undefined : snap.destination ?? room, robot: { sequence: snap.sample, time: snap.sim_s, pose: snap.pose,
    lid: snap.lid, robotId, ageMs } };
}

// Read inside the same PAL session lookup as the order. The global station
// must never expose a different reservation, including its last retained pose.
export function scopedPose(scope: string, order: import('../../lib/operations').Order) {
  const robotId = robotForRoom(order.room);
  if (!robotId) return null;
  const s = station(robotId);
  const snap = read(s);
  if (!order.ros || order.assignment?.robotId !== robotId || order.assignment.id !== order.ros.mission ||
      s.scope !== scope || s.order_id !== order.id || s.mission !== order.ros.mission ||
      reportedDestination(snap) !== (order.ros.destination ?? room) || order.room !== (order.ros.destination ?? room) ||
      snap?.mission !== s.mission || snap.boot !== order.ros.boot || !snap.fresh || !snap.pose || snap.lid == null ||
      Date.now() - Math.min(s.seen, s.clock_seen) >= 3500) return null;
  return { sequence: snap.sample, time: snap.sim_s, pose: snap.pose, lid: snap.lid, robotId,
    ageMs: Math.max(0, Date.now() - Math.min(s.seen, s.clock_seen)) };
}

export function deliveryMotion(scope: string, order: StoreState['orders'][number]) {
  const pose = scopedPose(scope, order);
  if (!pose) return 'unverified';
  const scan = staffLidar(scope, pose.robotId);
  // The controller publishes the current behavior. "recent" is a retained
  // observation and cannot establish the robot's current motion or its cause.
  if (scan?.behavior === 'Waiting for the corridor to clear') return 'waiting-for-path';
  if (scan?.behavior === 'Holding position') return 'stationary';
  if (scan?.behavior === 'Scan stale · stopped') return 'unverified';
}
