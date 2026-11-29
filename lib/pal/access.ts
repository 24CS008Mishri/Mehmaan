import { createHash, randomUUID } from 'node:crypto';
import { belongsToStay, currentStay } from '../billing';
import { inventoryFor } from '../inventory';
import { storeReducer, type StoreAction, type StoreState } from '../operations';
import type { Actor } from './contracts';
import type { Session, RecordState } from './database';

export const mode = () => process.env.PAL_MODE?.trim() === 'live' ? 'live' : 'demo';
export const SESSION_COOKIE = 'mehmaan_pal';
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const LOCAL_DEMO_ROOM = '1002';

export function activeSession(doc: RecordState, sessionKey: string | undefined, now = Date.now()): Session | undefined {
  const session = sessionKey ? doc.sessions[sessionKey] : undefined;
  if (!session || session.expiresAt <= now) return;
  const { actor } = session;
  if (actor.role === 'guest' && (!actor.room || currentStay(doc.state.billing, actor.room).id !== actor.stayId)) return;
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
  const room = actor.room!;
  const stay = currentStay(state.billing, room);
  const { billing } = state;
  return {
    stock: {},
    inventory: { activity: [], items: Object.fromEntries(Object.values(inventoryFor(state).items)
      .filter(({ availability }) => availability === 'active')
      .map((item) => [item.id, { ...item, quantity: item.quantity > 0 ? 99 : 0, revision: 0 }])) },
    orders: state.orders.filter((order) => belongsToStay(billing, order, room)).map((order) => ({
      ...order, loadedBy: undefined, handedOverBy: undefined,
      assignment: order.assignment && { ...order.assignment, owner: undefined, loadedBy: undefined, handedOverBy: undefined },
    })),
    escalations: state.escalations.filter((row) => row.stayId === stay.id),
    billing: billing && {
      stays: { [room]: stay },
      charges: Object.fromEntries(Object.entries(billing.charges).filter(([, charge]) => charge.stayId === stay.id)),
      attempts: Object.fromEntries(Object.entries(billing.attempts).filter(([, attempt]) => attempt.stayId === stay.id)
        .map(([id, attempt]) => [id, { ...attempt, confirmedBy: undefined }])),
    },
  };
}

export function runAction(state: StoreState, actor: Actor, action: StoreAction, now: string, id: () => string = randomUUID, fleetOwner = actor.id): StoreState {
  const guest = actor.role === 'guest';
  const order = 'id' in action ? state.orders.find((order) => order.id === action.id) : undefined;
  const owns = Boolean(order && actor.room && belongsToStay(state.billing, order, actor.room));
  switch (action.type) {
    case 'PLACE_ORDER':
      if (guest && (action.order.room !== actor.room ||
          (action.order.stayId && action.order.stayId !== actor.stayId))) return state;
      return storeReducer(state, { ...action, order: { ...action.order, createdAt: now } });
    case 'ADD_ESCALATION':
      if (guest && action.escalation.room !== actor.room) return state;
      return storeReducer(state, { ...action, escalation: {
        ...action.escalation, createdAt: now, id: id(),
        stayId: guest ? actor.stayId : undefined,
      } });
    case 'BILLING': {
      const bill = action.action;
      const attempt = 'id' in bill ? state.billing?.attempts[bill.id] : undefined;
      if (bill.kind === 'settle' || bill.kind === 'cancel-attempt') {
        if (!attempt || (guest ? bill.method !== 'online' || attempt.stayId !== actor.stayId : bill.method !== 'cash')) return state;
        if (bill.kind === 'settle') return storeReducer(state, { type: 'BILLING', action: {
          ...bill, now, ...(bill.method === 'cash' ? { receipt: undefined, confirmedBy: actor.id } :
            { receipt: `DEMO-ONLINE-${bill.id.replaceAll('-', '').toUpperCase()}` }),
        } });
      } else if (bill.kind === 'new-stay') {
        if (guest) return state;
      } else if (!guest || bill.stayId !== actor.stayId || ('room' in bill && bill.room !== actor.room)) return state;
      return storeReducer(state, action);
    }
    case 'CANCEL_ORDER':
      return guest && !owns ? state : storeReducer(state, { ...action, at: now });
    case 'AMEND_ORDER':
      return guest && !owns ? state : storeReducer(state, { ...action, at: now });
    case 'CHANGE_ROOM':
      return guest ? state : storeReducer(state, action);
    case 'CONFIRM_HANDOVER':
      if (guest && !owns) return state;
      return storeReducer(state, { ...action, actor: actor.id });
    case 'ASSIGN_ORDER':
      return guest ? state : storeReducer(state, { ...action, owner: fleetOwner });
    case 'CONFIRM_LOAD':
      return guest ? state : storeReducer(state, { ...action, actor: actor.id });
    case 'SYNC_MISSION':
      if (guest || order?.assignment?.owner !== actor.id || !order.assignment.loadConfirmed &&
          ['EN_ROUTE', 'ARRIVED', 'DONE', 'RETURNING'].includes(action.phase)) return state;
      return storeReducer(state, action);
    case 'INTERRUPT_MISSION':
      return guest || order?.assignment?.owner !== actor.id ? state : storeReducer(state, action);
    case 'RESET_DEMO':
      return state;
    default:
      return guest ? state : storeReducer(state, action);
  }
}
