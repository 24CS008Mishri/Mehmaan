import { chargeTotal, currentStay, initialStayId, outstanding, type Charge, type PaymentAttempt, type Stay } from './billing';
import type { Order, StoreState } from './store';

export type AccountingStay = {
  stay: Stay;
  current: boolean;
  orders: Order[];
  charges: Charge[];
  payments: PaymentAttempt[];
  pendingCash: PaymentAttempt[];
  choices: Charge[];
  totalCharges: number;
  paidOnline: number;
  confirmedCash: number;
  due: number;
};

export function accountingStays({ orders, billing }: StoreState): AccountingStay[] {
  const records = new Map<string, Stay>();
  const ordersByStay = new Map<string, Order[]>();
  const chargesByStay = new Map<string, Charge[]>();
  const attemptsByStay = new Map<string, PaymentAttempt[]>();
  for (const stay of Object.values(billing?.archivedStays ?? {})) records.set(stay.id, stay);
  for (const stay of Object.values(billing?.stays ?? {})) records.set(stay.id, stay);
  for (const attempt of Object.values(billing?.attempts ?? {})) {
    if (!records.has(attempt.stayId)) records.set(attempt.stayId, { id: attempt.stayId, room: attempt.room });
    const list = attemptsByStay.get(attempt.stayId) ?? [];
    list.push(attempt);
    attemptsByStay.set(attempt.stayId, list);
  }
  for (const order of orders) {
    const id = order.stayId ?? initialStayId(order.room);
    const room = order.stayRoom ?? (id.startsWith('initial-') ? id.slice('initial-'.length) : order.room);
    if (!records.has(id)) records.set(id, { id, room });
    const list = ordersByStay.get(id) ?? [];
    list.push(order);
    ordersByStay.set(id, list);
  }
  for (const charge of Object.values(billing?.charges ?? {})) {
    const list = chargesByStay.get(charge.stayId) ?? [];
    list.push(charge);
    chargesByStay.set(charge.stayId, list);
  }
  return [...records.values()].map((stay) => {
    const charges = chargesByStay.get(stay.id) ?? [];
    const attempts = attemptsByStay.get(stay.id) ?? [];
    const payments = attempts.filter(({ status }) => status === 'paid')
      .sort((a, b) => (b.paidAt ?? b.createdAt).localeCompare(a.paidAt ?? a.createdAt));
    return {
      stay, current: !stay.checkedOutAt && currentStay(billing, stay.room).id === stay.id,
      orders: (ordersByStay.get(stay.id) ?? []).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      charges, payments,
      pendingCash: attempts.filter(({ method, status }) => method === 'cash' && status === 'pending'),
      choices: charges.filter(({ status }) => status === 'choice'),
      totalCharges: chargeTotal(charges.filter(({ status }) => status === 'room' || status === 'paid')),
      paidOnline: paymentTotal(payments.filter(({ method }) => method === 'online')),
      confirmedCash: paymentTotal(payments.filter(({ method }) => method === 'cash')),
      due: outstanding(charges),
    };
  }).sort((a, b) => b.due - a.due || a.stay.room.localeCompare(b.stay.room, undefined, { numeric: true }) ||
    (b.stay.openedAt ?? b.stay.checkedOutAt ?? '').localeCompare(a.stay.openedAt ?? a.stay.checkedOutAt ?? ''));
}

export const paymentTotal = (payments: readonly PaymentAttempt[]) => payments.reduce((sum, payment) => sum + payment.amountPaise, 0);

export function remainingAfterCash(row: AccountingStay, request: PaymentAttempt) {
  return outstanding(row.charges.filter(({ id }) => !request.chargeIds.includes(id)));
}

export function accountingStatus(row: AccountingStay) {
  if (row.pendingCash.length) return 'Awaiting cash confirmation';
  if (row.due) return 'Outstanding';
  if (row.choices.length) return 'Payment choice needed';
  if (!row.charges.length && row.orders.length > 0 && row.orders.every(({ stayId }) => !stayId)) return 'Payment status unknown';
  return 'Settled';
}
