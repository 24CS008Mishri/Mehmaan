import { validRoom } from './order-details';

export type BillLine = { itemId: string; name: string; quantity: number; unitPaise: number };
export type Charge = {
  id: string; orderId: string; stayId: string; lines: BillLine[]; amountPaise: number; createdAt: string;
  status: 'choice' | 'room' | 'paid' | 'void'; paymentId?: string;
};
export type PaymentMethod = 'online' | 'cash';
export type PaymentAttempt = {
  id: string; stayId: string; room: string; method: PaymentMethod; chargeIds: string[]; amountPaise: number;
  purpose: 'order' | 'folio'; status: 'pending' | 'paid' | 'cancelled' | 'inactive'; createdAt: string;
  receipt?: string; paidAt?: string;
  confirmedBy?: string;
};
export type Stay = { id: string; room: string; openedAt?: string; checkedOutAt?: string; guestEmail?: string };
export type Billing = {
  stays: Record<string, Stay>; archivedStays?: Record<string, Stay>;
  charges: Record<string, Charge>; attempts: Record<string, PaymentAttempt>;
};

export type BillingAction =
  | { kind: 'room-charge'; orderId: string; stayId: string }
  | { kind: 'start-attempt'; id: string; room: string; stayId: string; method: PaymentMethod; orderId?: string; now: string }
  | { kind: 'cancel-attempt'; id: string; method: PaymentMethod }
  | { kind: 'settle'; id: string; method: PaymentMethod; now: string; receipt?: string; confirmedBy?: string }
  | { kind: 'checkout'; room: string; stayId: string; now: string }
  | { kind: 'new-stay'; room: string; stayId: string; id: string; now: string; guestEmail?: string };

const empty: Billing = { stays: {}, charges: {}, attempts: {} };
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const formatINR = (paise: number) => inr.format(paise / 100);

export function pricePaise(price: string) {
  const [rupees, fraction = ''] = price.replace(/[₹,\s]/gu, '').split('.');
  return Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
}

export const initialStayId = (room: string) => `initial-${room}`;
export function currentStay(billing: Billing | undefined, room: string): Stay {
  return billing?.stays[room] ?? { id: initialStayId(room), room };
}

export function belongsToStay(billing: Billing | undefined, order: { room: string; stayId?: string }, room: string) {
  if (!room) return false;
  const stay = currentStay(billing, room);
  return order.stayId ? order.stayId === stay.id : order.room === room && stay.id === initialStayId(room);
}

export function chargeForOrder(billing: Billing | undefined, orderId: string) {
  return billing?.charges[`charge-${orderId}`];
}

export function stayCharges(billing: Billing | undefined, stayId: string) {
  return Object.values(billing?.charges ?? {}).filter((charge) => charge.stayId === stayId);
}

export const chargeTotal = (charges: readonly Charge[]) => charges.reduce((sum, charge) => sum + charge.amountPaise, 0);
export const outstanding = (charges: readonly Charge[]) => chargeTotal(charges.filter(({ status }) => status === 'room'));

export function checkoutRequirements(billing: Billing | undefined, stayId: string) {
  const charges = stayCharges(billing, stayId);
  const choices = charges.filter(({ status }) => status === 'choice');
  const roomCharges = charges.filter(({ status }) => status === 'room');
  return { choices, roomCharges, balancePaise: chargeTotal(roomCharges), ready: !choices.length && !roomCharges.length };
}

export function addOrderCharge(billing: Billing | undefined, order: { id: string; stayId: string; createdAt: string }, lines: BillLine[]) {
  const amountPaise = lines.reduce((sum, line) => sum + line.unitPaise * line.quantity, 0);
  if (!amountPaise) return billing;
  const ledger = billing ?? empty;
  const id = `charge-${order.id}`;
  const charge: Charge = { id, orderId: order.id, stayId: order.stayId, lines, amountPaise, createdAt: order.createdAt, status: 'choice' };
  return { ...ledger, charges: { ...ledger.charges, [id]: charge } };
}

function deactivateOverlapping(attempts: Billing['attempts'], chargeIds: readonly string[], except?: string) {
  return Object.fromEntries(Object.entries(attempts).map(([id, attempt]) => [
    id, id !== except && attempt.status === 'pending' && attempt.chargeIds.some((key) => chargeIds.includes(key))
      ? { ...attempt, status: 'inactive' as const } : attempt,
  ]));
}

export function voidUnpaidCharge(billing: Billing | undefined, orderId: string) {
  const charge = chargeForOrder(billing, orderId);
  if (!billing || !charge || charge.status === 'paid' || charge.status === 'void') return billing;
  return {
    ...billing, charges: { ...billing.charges, [charge.id]: { ...charge, status: 'void' as const } },
    attempts: deactivateOverlapping(billing.attempts, [charge.id]),
  };
}

export function applyBilling(previous: Billing | undefined, action: BillingAction): Billing | undefined {
  const ledger = previous ?? empty;
  switch (action.kind) {
    case 'room-charge': {
      const charge = chargeForOrder(ledger, action.orderId);
      if (charge?.status !== 'choice' || charge.stayId !== action.stayId) return previous;
      return {
        ...ledger, charges: { ...ledger.charges, [charge.id]: { ...charge, status: 'room' } },
        attempts: deactivateOverlapping(ledger.attempts, [charge.id]),
      };
    }
    case 'start-attempt': {
      const stay = currentStay(ledger, action.room);
      if ((!validRoom(action.room) && !Object.hasOwn(ledger.stays, action.room)) || stay.id !== action.stayId || stay.checkedOutAt || Object.hasOwn(ledger.attempts, action.id) ||
          (action.orderId !== undefined && !action.orderId)) return previous;
      const purpose = action.orderId ? 'order' : 'folio';
      const eligible = stayCharges(ledger, stay.id).filter((charge) => purpose === 'order'
        ? charge.status === 'choice' && charge.orderId === action.orderId : charge.status === 'room');
      const chargeIds = eligible.map(({ id }) => id);
      if (!chargeIds.length || Object.values(ledger.attempts).some((attempt) =>
        attempt.stayId === stay.id && attempt.method === action.method && attempt.purpose === purpose && attempt.status === 'pending' &&
        (purpose === 'folio' || attempt.chargeIds.includes(chargeIds[0])))) return previous;
      const attempt: PaymentAttempt = {
        id: action.id, room: stay.room, stayId: stay.id, purpose, method: action.method, chargeIds,
        amountPaise: chargeTotal(eligible), createdAt: action.now, status: 'pending',
      };
      return { ...ledger, attempts: { ...ledger.attempts, [attempt.id]: attempt } };
    }
    case 'cancel-attempt':
    case 'settle': {
      const attempt = ledger.attempts[action.id];
      if (!attempt || attempt.method !== action.method || attempt.status !== 'pending') return previous;
      if (action.kind === 'cancel-attempt') return {
        ...ledger, attempts: { ...ledger.attempts, [attempt.id]: { ...attempt, status: 'cancelled' } },
      };
      const charges = attempt.chargeIds.map((id) => ledger.charges[id]);
      const expected = attempt.purpose === 'order' ? 'choice' : 'room';
      if (!charges.length || charges.some((charge) => charge?.status !== expected || charge.stayId !== attempt.stayId) ||
          chargeTotal(charges) !== attempt.amountPaise || (action.method === 'online' && !action.receipt)) return previous;
      const paid: PaymentAttempt = {
        ...attempt, status: 'paid', paidAt: action.now, confirmedBy: action.confirmedBy,
        receipt: action.receipt ?? `DEMO-CASH-${attempt.id.replaceAll('-', '').toUpperCase()}`,
      };
      const entries = charges.map((charge) => [charge.id, { ...charge, status: 'paid', paymentId: paid.id }]);
      return {
        ...ledger, charges: { ...ledger.charges, ...Object.fromEntries(entries) },
        attempts: { ...deactivateOverlapping(ledger.attempts, attempt.chargeIds, attempt.id), [paid.id]: paid },
      };
    }
    case 'checkout':
    case 'new-stay': {
      if (!validRoom(action.room) && !Object.hasOwn(ledger.stays, action.room)) return previous;
      const stay = currentStay(ledger, action.room);
      if (stay.id !== action.stayId) return previous;
      if (action.kind === 'new-stay') {
        if (!validRoom(action.room)) return previous;
        const usedId = Object.values(ledger.stays).some(({ id }) => id === action.id) || Boolean(ledger.archivedStays?.[action.id]) ||
          stayCharges(ledger, action.id).length > 0 || action.id.startsWith('initial-');
        if (!stay.checkedOutAt || !action.id || usedId) return previous;
        return {
          ...ledger,
          archivedStays: { ...ledger.archivedStays, [stay.id]: stay },
          stays: { ...ledger.stays, [stay.room]: { id: action.id, room: stay.room, openedAt: action.now, guestEmail: action.guestEmail } },
        };
      }
      if (stay.checkedOutAt || !checkoutRequirements(ledger, stay.id).ready) return previous;
      return { ...ledger, stays: { ...ledger.stays, [stay.room]: { ...stay, checkedOutAt: action.now } } };
    }
  }
}
