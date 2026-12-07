import { fleetStatus, storeReducer, type Order, type StoreAction, type StoreState } from '../operations';
import { robotRoster } from '../order-details';
import { activeStay } from '../worker-requests';
import { digest } from './access';
import type { FleetUpdate, RobotStatus } from './contracts';
import type { RecordState, Session } from './database';
import { workerAccounts } from './worker-accounts';

const leaseDuration = 15_000;
const deliveryPhases = ['COLLECTING', 'EN_ROUTE', 'ARRIVED', 'RETURNING', 'PARKING', 'DONE'];
const recallPhases = ['COLLECTING', 'EN_ROUTE', 'ARRIVED', 'RECALLED', 'RETURNING', 'PARKING', 'AT_DESK', 'DONE'];

export function workerFleetOwner(session: Session, request: Request) {
  const tab = request.headers.get('x-mehmaan-fleet');
  if (session.actor.role === 'worker' && tab && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(tab)) {
    return digest(`${session.actor.id}:${tab}`);
  }
}

function activeLeases(doc: RecordState, now: number) {
  const accounts = workerAccounts();
  const sessions = new Set(Object.values(doc.sessions).filter((session) =>
    session.actor.role === 'worker' && session.expiresAt > now && session.workerCredential &&
    accounts.get(session.actor.workerId) === session.workerCredential).map(({ actor }) => actor.id));
  return Object.fromEntries(Object.entries(doc.fleetLeases ?? {}).filter(([, lease]) =>
    lease.expiresAt > now && sessions.has(lease.sessionId)));
}

export function projectHotelFleet(doc: RecordState, now = Date.now()) {
  const leases = activeLeases(doc, now);
  const orders = doc.state.orders.map((order) => {
    const assignment = order.assignment;
    if (!assignment || assignment.interrupted || (assignment.owner && leases[assignment.owner])) return order;
    return { ...order, assignment: { ...assignment, interrupted: true } };
  });
  const state = orders.some((order, index) => order !== doc.state.orders[index]) ? { ...doc.state, orders } : doc.state;
  const fleet: RobotStatus[] = robotRoster.map(({ id, name }) => {
    const order = orders.find(({ assignment }) => assignment?.robotId === id);
    const available = !order && Object.values(leases).some(({ ready }) => ready.includes(id));
    return { id, name, available, label: order ? fleetStatus(order) : available ? 'Available at desk' : 'Offline',
      room: order?.room, progress: order?.assignment?.progress, scene: order?.assignment?.scene };
  });
  return { state, fleet, leases };
}

function canReport(order: Order, update: FleetUpdate) {
  const assignment = order.assignment;
  if (!assignment || assignment.id !== update.missionId || assignment.interrupted) return false;
  if (update.type === 'INTERRUPT_MISSION') return true;
  if (update.robotId !== assignment.robotId || update.atDesk !== ['DONE', 'AT_DESK'].includes(update.phase)) return false;
  const cancelled = order.phase === 'CANCELLED';
  const phases = cancelled ? recallPhases : deliveryPhases;
  const current = phases.indexOf(assignment.phase);
  const next = phases.indexOf(update.phase);
  if (current < 0 || next < current) return false;
  if (cancelled) return !update.collected;
  if (next > 0 && !assignment.loadConfirmed) return false;
  return !(update.collected || next >= phases.indexOf('RETURNING')) || Boolean(assignment.handedOverBy);
}

export function syncWorkerFleet(doc: RecordState, session: Session, owner: string, input: {
  close?: true; ready?: string[]; action?: FleetUpdate;
}, now = Date.now()) {
  const { state, leases } = projectHotelFleet(doc, now);
  let updated = state;
  if (input.close) {
    delete leases[owner];
    for (const order of state.orders) {
      if (order.assignment?.owner === owner) updated = storeReducer(updated, {
        type: 'INTERRUPT_MISSION', id: order.id, missionId: order.assignment.id,
      });
    }
  } else if (input.ready) {
    leases[owner] = { sessionId: session.actor.id, ready: robotRoster.filter(({ id }) => input.ready?.includes(id)).map(({ id }) => id),
      expiresAt: now + leaseDuration };
  } else if (input.action && leases[owner]) {
    const action = input.action;
    const order = state.orders.find(({ id }) => id === action.id);
    if (order?.assignment?.owner === owner && canReport(order, action)) updated = storeReducer(state, action);
  }
  doc.fleetLeases = leases;
  if (updated !== doc.state) { doc.state = updated; doc.revision++; }
}

export function runWorkerDelivery(doc: RecordState, session: Session, request: Request, action: StoreAction): StoreState {
  const { state } = doc;
  if (session.actor.role !== 'worker' || !('id' in action)) return state;
  const order = state.orders.find(({ id }) => id === action.id);
  if (!order) return state;
  const owner = workerFleetOwner(session, request);
  if (!owner) return state;
  const { state: projected, fleet, leases } = projectHotelFleet(doc);
  const apply = (command: StoreAction) => {
    const updated = storeReducer(projected, command);
    return updated === projected ? state : updated;
  };
  if (action.type === 'RECOVER_ORDER') {
    const assignment = projected.orders.find(({ id }) => id === order.id)?.assignment;
    if (!assignment?.interrupted || assignment.id !== action.missionId ||
        action.delivered && assignment.phase !== 'ARRIVED') return state;
    return apply(action);
  }
  if (order.claimedBy !== session.actor.workerId || !leases[owner]) return state;
  if (action.type === 'INTERRUPT_MISSION') {
    return order.assignment?.owner === owner ? apply(action) : state;
  }
  if (!activeStay(state, order.stayRoom ?? order.room, order.stayId)) return state;
  if (action.type === 'ASSIGN_ORDER') {
    return leases[owner].ready.includes(action.robotId) && fleet.some(({ id, available }) => id === action.robotId && available)
      ? apply({ ...action, owner }) : state;
  }
  if (order.assignment?.owner !== owner) return state;
  if (action.type === 'RELEASE_ORDER' && !order.assignment.loadConfirmed) return apply(action);
  if (order.fulfillmentIssue) return state;
  if (action.type === 'CONFIRM_LOAD') return apply({ ...action, actor: session.actor.workerId });
  return state;
}
