import { inventoryFor } from './inventory';
import { expect, test } from 'vitest';
import { belongsToStay, chargeForOrder, currentStay, outstanding, pricePaise, stayCharges, type BillingAction } from './billing';
import { accountingStatus, accountingStays, paymentTotal, remainingAfterCash } from './accounting';
import { demoPaymentProvider } from './payment-provider';
import { restoreOrders, storeReducer, type Order, type StoreState } from './store';

const now = '2026-11-29T12:30:00.000Z';
const room = '102';
const initial = `initial-${room}`;

function harness() {
  let state: StoreState = { orders: [], stock: {}, escalations: [],
    billing: { stays: { [room]: { room, id: initial } }, charges: {}, attempts: {} } };
  const apply = (action: BillingAction) => { state = storeReducer(state, { type: 'BILLING', action }); };
  const place = (id: string, items: string[], destination = room) => {
    const order: Order = { id, room: destination, items, total: 0, phase: 'QUEUED', eta: '—', createdAt: now };
    state = storeReducer(state, { type: 'PLACE_ORDER', order });
  };
  const assign = (id: string) => { state = storeReducer(state, { type: 'ASSIGN_ORDER', id, robotId: 'robot_1', missionId: `mission-${id}` }); };
  const start = (id: string, method: 'online' | 'cash', orderId?: string) =>
    apply({ kind: 'start-attempt', id, method, room, stayId: initial, orderId, now });
  const settleCash = (id: string) => apply({ kind: 'settle', id, method: 'cash', now });
  const payOnline = async (id: string) => {
    const { receipt } = await demoPaymentProvider.confirm(state.billing!.attempts[id]);
    apply({ kind: 'settle', id, method: 'online', receipt, now });
  };
  const post = (orderId: string, stayId = initial) => apply({ kind: 'room-charge', orderId, stayId });
  return {
    get state() { return state; },
    get balance() { return outstanding(stayCharges(state.billing, initial)); },
    get ledger() { return state.billing!; },
    apply, place, assign, start, settleCash, payOnline, post,
    cancel: (id: string) => { state = storeReducer(state, { type: 'CANCEL_ORDER', id }); },
    reload: () => { state = restoreOrders(JSON.parse(JSON.stringify(state)) as StoreState); },
  };
}

test('immediate payment, partial cash and final online settlement unlock checkout once', async () => {
  const bill = harness();
  bill.place('a', ['chai', 'sweet-lassi']);
  const reserved = bill.state;
  bill.assign('a');
  expect(bill.state).toBe(reserved);
  bill.place('a', ['chai', 'sweet-lassi']);
  expect(bill.state).toBe(reserved);
  bill.start('online-a', 'online', 'a');
  expect(bill.ledger.attempts['online-a'].amountPaise).toBe(9000);
  expect(chargeForOrder(bill.ledger, 'a')?.lines[0]).toMatchObject({ name: 'Chai', quantity: 1, unitPaise: 2500 });
  expect(bill.balance).toBe(0);
  bill.apply({ kind: 'checkout', room, stayId: initial, now });
  expect(currentStay(bill.ledger, room).checkedOutAt).toBeUndefined();
  await bill.payOnline('online-a');
  bill.assign('a');
  expect(bill.state.orders[0].assignment?.robotId).toBe('robot_1');

  bill.place('b', ['paneer-sandwich', 'coffee']);
  bill.post('b');
  bill.post('b');
  expect(bill.balance).toBe(20000);
  bill.start('cash-b', 'cash');
  bill.start('duplicate', 'cash');
  expect(bill.ledger.attempts.duplicate).toBeUndefined();
  bill.place('c', ['coffee']);
  bill.post('c');
  bill.reload();
  expect(bill.balance).toBe(29000);
  const pending = accountingStays(bill.state)[0];
  expect(pending).toMatchObject({ totalCharges: 38000, paidOnline: 9000, confirmedCash: 0, due: 29000 });
  expect(paymentTotal(pending.pendingCash)).toBe(20000);
  expect(remainingAfterCash(pending, pending.pendingCash[0])).toBe(9000);
  expect(accountingStatus(pending)).toBe('Awaiting cash confirmation');
  bill.settleCash('cash-b');
  bill.settleCash('cash-b');
  expect(bill.ledger.attempts['cash-b']).toMatchObject({ amountPaise: 20000, status: 'paid' });
  expect(bill.balance).toBe(9000);
  expect(accountingStays(bill.state)[0].due).toBe(9000);
  bill.start('online-c', 'online');
  await bill.payOnline('online-c');
  bill.reload();
  expect(bill.balance).toBe(0);
  const settled = accountingStays(bill.state)[0];
  expect(settled).toMatchObject({ totalCharges: 38000, paidOnline: 18000, confirmedCash: 20000, due: 0 });
  expect(accountingStatus(settled)).toBe('Settled');
  expect(settled.payments.find(({ method }) => method === 'cash')?.chargeIds).toEqual(['charge-b']);
  expect(Object.values(bill.ledger.attempts).filter(({ status }) => status === 'paid')).toHaveLength(3);
  bill.apply({ kind: 'checkout', room, stayId: initial, now });
  expect(currentStay(bill.ledger, room).checkedOutAt).toBe(now);
  expect(inventoryFor(bill.state).items.coffee.quantity).toBe(28);
  bill.apply({ kind: 'new-stay', room, stayId: initial, id: 'new-guest', now });
  bill.place('second-room', ['coffee', 'coffee'], '2013');
  bill.post('second-room', 'initial-2013');
  bill.reload();
  const stored = JSON.stringify(bill.state);
  const rows = accountingStays(bill.state);
  expect(rows.filter(({ current }) => current).map(({ stay, due }) => [stay.id, due])).toEqual([
    ['initial-2013', 18000], ['new-guest', 0],
  ]);
  expect(rows.find(({ stay }) => stay.id === initial)).toMatchObject({
    stay: { room, checkedOutAt: now }, current: false, totalCharges: 38000, due: 0,
  });
  expect(JSON.stringify(bill.state)).toBe(stored);
});

test('cancelled online attempt is retryable and settled online coverage deactivates cash', async () => {
  const bill = harness();
  bill.place('a', ['coffee']);
  bill.post('a');
  bill.start('incorrect-cash', 'cash');
  bill.apply({ kind: 'cancel-attempt', id: 'incorrect-cash', method: 'cash' });
  bill.settleCash('incorrect-cash');
  expect(bill.ledger.attempts['incorrect-cash'].status).toBe('cancelled');
  expect(bill.balance).toBe(9000);
  bill.start('cash', 'cash');
  bill.start('first', 'online');
  bill.apply({ kind: 'cancel-attempt', id: 'first', method: 'online' });
  expect(bill.balance).toBe(9000);
  expect(bill.ledger.attempts.first.status).toBe('cancelled');
  bill.start('retry', 'online');
  bill.place('b', ['chai']);
  bill.post('b');
  await bill.payOnline('retry');
  expect(bill.balance).toBe(2500);
  expect(bill.ledger.attempts.cash.status).toBe('inactive');
  bill.settleCash('cash');
  expect(bill.balance).toBe(2500);
});

test('voids unpaid cancellations, leaves historical orders debt-free, and isolates a new stay', () => {
  const bill = harness();
  const historical = { id: 'old', room, items: ['chai'], total: 25, phase: 'Delivered', eta: '—', createdAt: now };
  const legacyState = { orders: [historical], stock: {}, escalations: [] };
  expect(restoreOrders(legacyState).billing).toBeUndefined();
  const historicalSummary = accountingStays(legacyState)[0];
  expect(accountingStatus(historicalSummary)).toBe('Payment status unknown');
  expect(historicalSummary).toMatchObject({ totalCharges: 0, due: 0 });
  bill.place('free', ['towel']);
  expect(chargeForOrder(bill.state.billing, 'free')).toBeUndefined();
  bill.assign('free');
  expect(bill.state.orders[0].assignment).toBeDefined();
  bill.place('a', ['coffee']);
  bill.post('a');
  bill.start('cash-a', 'cash');
  bill.cancel('a');
  expect(bill.balance).toBe(0);
  expect(bill.ledger.attempts['cash-a'].status).toBe('inactive');
  expect(chargeForOrder(bill.ledger, 'a')?.status).toBe('void');
  expect(inventoryFor(bill.state).items.coffee.quantity).toBe(30);
  bill.apply({ kind: 'checkout', room, stayId: initial, now });
  bill.apply({ kind: 'new-stay', room, stayId: initial, id: 'second-stay', now });
  bill.place('second', ['coffee']);
  expect(stayCharges(bill.ledger, 'second-stay').map(({ orderId }) => orderId)).toEqual(['second']);
  expect(belongsToStay(bill.ledger, historical, room)).toBe(false);
  expect(belongsToStay(bill.ledger, bill.state.orders[0], room)).toBe(false);
  expect(pricePaise('₹1,250.05')).toBe(125005);
});
