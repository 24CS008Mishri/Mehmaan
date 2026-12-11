import { configuredRooms, hasDeliveryRoute } from '../../ROS2 Simulation/phase4b/routes';
import { room } from '../../ROS2 Simulation/phase2/profile';
import { deliveryAction, hotelEnabled, hotelScope } from '../../ROS2 Simulation/phase2/server';
import { demoKey } from './database';
import { createHash, randomUUID } from 'node:crypto';
import { belongsToStay, currentStay } from '../billing';
import { inventoryFor, lineTotal, orderLines } from '../inventory';
import { holdStayDeliveries, storeReducer, type StoreAction, type StoreState } from '../operations';
import { findRoomTickets } from './guest-service';
import type { Actor } from './contracts';
import type { Session, RecordState } from './database';
import { hotelAccess } from './hotel-mode';
import { workerAccounts } from './worker-accounts';
import { guestAmendmentBlock, guestCancellationBlock } from '../guest-order-policy';

export const mode = () => process.env.PAL_MODE?.trim() === 'live' ? 'live' : 'demo';
export const SESSION_COOKIE = 'mehmaan_pal';
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const LOCAL_DEMO_ROOM = room;

export function isReception(actor: Actor) {
  return actor.role === 'staff' && hotelAccess();
}

function guestStayScope(state: StoreState, actor: Actor) {
  if (actor.role !== 'guest' || !actor.room || !actor.stayId) return;
  const stay = currentStay(state.billing, actor.room);
  if (stay.id === actor.stayId) return stay;
}

export function activeSession(doc: RecordState, sessionKey: string | undefined, now = Date.now()): Session | undefined {
  const session = sessionKey ? doc.sessions[sessionKey] : undefined;
  if (!session || session.expiresAt <= now) return;
  const { actor } = session;
  if (actor.role === 'worker' && (!hotelAccess() || !session.workerCredential ||
    workerAccounts().get(actor.workerId) !== session.workerCredential)) return;
  if (actor.role === 'guest') {
    if (session.localDemo && !configuredRooms.some(room => room === actor.room)) return;
    const stay = guestStayScope(doc.state, actor);
    if (!stay || (hotelAccess() && stay.checkedOutAt)) return;
  }
  return session;
}

export function sessionForRequest(doc: RecordState, key: string | undefined, request: Request) {
  const session = activeSession(doc, key);
  const expectedActor = request.headers.get('x-mehmaan-actor');
  if (expectedActor && expectedActor !== session?.actor.id) return;
  return session;
}

export function viewState(state: StoreState, actor: Actor): StoreState {
  if (actor.role === 'staff') return state;
  if (actor.role === 'worker') return { orders: [], escalations: [], stock: {},
    serviceEnabled: state.serviceEnabled,
    workerAvailability: { [actor.workerId]: state.workerAvailability?.[actor.workerId] ?? 'AVAILABLE' } };
  const stay = guestStayScope(state, actor);
  if (!stay) return { orders: [], escalations: [], stock: {} };
  const { room } = stay;
  const { billing } = state;
  return {
    stock: {},
    inventory: { activity: [], items: Object.fromEntries(Object.values(inventoryFor(state).items)
      .filter(({ availability }) => availability === 'active')
      .map((item) => [item.id, { ...item, foodFacts: undefined, quantity: item.quantity > 0 ? 99 : 0, revision: 0 }])) },
    orders: state.orders.filter((order) => belongsToStay(billing, order, room)).map((order) => ({
      ...order, claimedBy: undefined, fulfillmentIssue: undefined, loadedBy: undefined, handedOverBy: undefined,
      serviceTask: order.serviceTask && { parentId: order.serviceTask.parentId, department: order.serviceTask.department,
        dueAt: order.serviceTask.dueAt, acceptanceDueAt: order.serviceTask.acceptanceDueAt },
      assignment: order.assignment && { ...order.assignment, owner: undefined, loadedBy: undefined, scene: undefined,
        handedOverBy: order.assignment.handedOverBy ? 'confirmed' : undefined },
    })),
    escalations: state.escalations.filter((row) => row.stayId === stay.id && !row.serviceDeadline).map((row) => ({ ...row, claimedBy: undefined, resolution: undefined })),
    billing: billing && {
      stays: { [room]: { ...stay, guestEmail: undefined } },
      charges: Object.fromEntries(Object.entries(billing.charges).filter(([, charge]) => charge.stayId === stay.id)),
      attempts: Object.fromEntries(Object.entries(billing.attempts).filter(([, attempt]) => attempt.stayId === stay.id)
        .map(([id, attempt]) => [id, { ...attempt, confirmedBy: undefined }])),
    },
  };
}

export function runAction(state: StoreState, actor: Actor, action: StoreAction, now: string, id: () => string = randomUUID, fleetOwner = actor.id): StoreState {
  if (actor.role === 'worker') return state;
  const target = 'id' in action ? state.orders.find(o => o.id === action.id) : undefined;
  if (target?.serviceTask && action.type !== 'CONFIRM_HANDOVER') return state;
  if (action.type === 'BILLING' && action.action.kind === 'checkout') {
    const { stayId } = action.action;
    if (state.orders.some(o => o.stayId === stayId && o.ros && o.assignment)) return state;
  }
  if (hotelAccess() && target?.ros && target.assignment) {
    if (action.type === 'CONFIRM_HANDOVER' && hotelEnabled())
      return deliveryAction(state, actor, action, hotelScope) ?? state;
    return state;
  }
  if (state.simulation) {
    const key = demoKey();
    if (!key) return state;
    const result = deliveryAction(state, actor, action, key);
    if (result) return result;
  }
  if (isReception(actor) && action.type !== 'BILLING' && action.type !== 'INVENTORY') return state;
  const guest = actor.role === 'guest';
  const actingStay = guestStayScope(state, actor);
  if (guest && (!actingStay || actingStay.checkedOutAt)) return state;
  const order = 'id' in action ? state.orders.find((order) => order.id === action.id) : undefined;
  const owns = Boolean(order && actor.room && belongsToStay(state.billing, order, actor.room));
  switch (action.type) {
    case 'PLACE_ORDER': {
      if (guest && (action.order.room !== actor.room ||
          (action.order.stayId && action.order.stayId !== actor.stayId))) return state;
      if (guest) {
        const lines = orderLines(inventoryFor(state), action.order.items);
        if (!lines || action.order.total !== lineTotal(lines) / 100) return state;
      }
      return storeReducer(state, { ...action, order: { ...action.order, createdAt: now } });
    }
    case 'ADD_ESCALATION': {
      if (guest && action.escalation.room !== actor.room) return state;
      if (guest && actor.stayId && action.escalation.issue &&
          findRoomTickets(state.escalations, actor.stayId, action.escalation.issue).some(({ status }) => status !== 'Resolved')) return state;
      const report = action.escalation.fulfillment;
      if (report) {
        const related = state.orders.find(({ id }) => id === report.orderId);
        if (!related || guest && (!actor.room || !belongsToStay(state.billing, related, actor.room)) ||
            state.escalations.some(({ status, fulfillment }) => status !== 'Resolved' && fulfillment?.orderId === report.orderId &&
              fulfillment.kind === report.kind && fulfillment.itemId === report.itemId)) return state;
      }
      return storeReducer(state, { ...action, escalation: {
        ...action.escalation, createdAt: now, id: id(),
        stayId: guest ? actor.stayId : undefined,
      } });
    }
    case 'SET_SERVICE_ACCESS': {
      const index = state.escalations.findIndex(({ id, stayId, room, status, emergency, fulfillment }) =>
        id === action.id && stayId === actor.stayId && room === actor.room && status !== 'Resolved' && !emergency && !fulfillment);
      const ticket = state.escalations[index];
      if (!guest || !ticket || (action.access.mode === 'guest-cleared' && ticket.access?.mode !== 'awaiting-guest') ||
          (action.access.mode === ticket.access?.mode && action.access.instruction === ticket.access.instruction)) return state;
      return storeReducer(state, action);
    }
    case 'BILLING': {
      const bill = action.action;
      const attempt = 'id' in bill ? state.billing?.attempts[bill.id] : undefined;
      if (hotelAccess() && bill.kind === 'new-stay') return state;
      if (bill.kind === 'settle' || bill.kind === 'cancel-attempt') {
        if (!attempt || (guest ? bill.method !== 'online' || attempt.stayId !== actor.stayId : bill.method !== 'cash')) return state;
        if (bill.kind === 'settle') {
          const stay = currentStay(state.billing, attempt.room);
          if (!guest && (stay.id !== attempt.stayId || stay.checkedOutAt)) return state;
          return storeReducer(state, { type: 'BILLING', action: {
            ...bill, now, ...(bill.method === 'cash' ? { receipt: `CASH-${attempt.id}`, confirmedBy: actor.id } :
              { receipt: `DEMO-ONLINE-${bill.id.replaceAll('-', '').toUpperCase()}` }),
          } });
        }
      } else if (bill.kind === 'new-stay') {
        if (guest) return state;
      } else if (!guest || bill.stayId !== actor.stayId || ('room' in bill && bill.room !== actor.room)) return state;
      const updated = storeReducer(state, action);
      return hotelAccess() && bill.kind === 'checkout' && updated !== state ? holdStayDeliveries(updated, bill.stayId) : updated;
    }
    case 'CANCEL_ORDER':
      return guest && (!order || !owns || guestCancellationBlock(order, state.billing)) ? state :
        storeReducer(state, { ...action, at: now });
    case 'AMEND_ORDER':
      return guest && (!order || !owns || guestAmendmentBlock(order, state.billing)) ? state : storeReducer(state, { ...action, at: now });
    case 'CHANGE_ROOM':
      return guest ? state : storeReducer(state, action);
    case 'CONFIRM_HANDOVER':
      if (guest && (!owns || hotelAccess() && !order?.assignment?.binOpen)) return state;
      return storeReducer(state, { ...action, actor: actor.id });
    case 'ASSIGN_ORDER':
      // Live routes require a ROS station reservation.
      return guest || (hotelAccess() || state.simulation) && hasDeliveryRoute(order?.room)
        ? state : storeReducer(state, { ...action, owner: fleetOwner });
    case 'CONFIRM_LOAD':
      return guest ? state : storeReducer(state, { ...action, actor: actor.id });
    case 'SYNC_MISSION':
    case 'INTERRUPT_MISSION':
      return state;
    case 'RESET_DEMO':
      return state;
    default:
      return guest ? state : storeReducer(state, action);
  }
}
