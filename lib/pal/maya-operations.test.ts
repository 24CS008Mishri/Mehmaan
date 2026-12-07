import { afterEach, expect, test, vi } from 'vitest';
import { addOrderCharge, applyBilling, currentStay } from '../billing';
import { seedInventory } from '../inventory';
import { createDemoState, restoreOrders, storeReducer, type StoreState } from '../operations';
import { runAction } from './access';
import { applyTurn } from './conversation';
import type { AssistantActor } from './contracts';
import type { Conversation, RecordState } from './database';
import { pendingCatalogProducts } from './maya-operations';

afterEach(() => vi.unstubAllEnvs());

const now = new Date('2026-08-04T10:00:00Z');
const at = now.toISOString();
const staff: AssistantActor = { id: 'reception-staff', role: 'staff' };
const ctx = (): Conversation => ({ turns: {}, receipts: [] });
let turnId = 0;
const fixture = () => ({ ...restoreOrders(createDemoState()), inventory: seedInventory({ 'paneer-sandwich': 3, toothbrush: 0, coffee: 8, chai: 4 }) });
const guest = (state: StoreState, room = '1002'): AssistantActor =>
  ({ role: 'guest', id: 'guest-' + room, room, stayId: currentStay(state.billing, room).id });
function say(state: StoreState, conversation: Conversation, transcript: string, actor = staff) {
  return applyTurn(state, actor, conversation, { turnId: String(++turnId), locale: 'en-IN', transcript }, { now });
}
function confirm(state: StoreState, conversation: Conversation, id = conversation.pending!.id, pendingCatalog?: ReadonlySet<string>) {
  return applyTurn(state, staff, conversation, { turnId: String(++turnId), locale: 'en-IN', confirm: id }, { now, pendingCatalog });
}

function cashFixture(...requests: { room: string; amount: number; email?: string }[]) {
  const state = fixture();
  for (const { room, amount, email } of requests) {
    const stay = { ...currentStay(state.billing, room), guestEmail: email };
    const orderId = 'cash-order-' + room;
    state.billing = { stays: {}, charges: {}, attempts: {}, ...state.billing };
    state.billing.stays[room] = stay;
    state.billing = addOrderCharge(state.billing, { id: orderId, stayId: stay.id, createdAt: at },
      [{ itemId: 'coffee', name: 'Coffee', quantity: 1, unitPaise: amount }])!;
    state.billing = applyBilling(state.billing, { kind: 'room-charge', orderId, stayId: stay.id })!;
    state.billing = applyBilling(state.billing, { kind: 'start-attempt', id: 'cash-' + room,
      stayId: stay.id, room, method: 'cash', now: at })!;
  }
  return state;
}

test('rejects negative wastage through voice and the staff service and allows a corrected quantity', () => {
  const state = fixture();
  const ambiguous = say(state, ctx(), 'Remove 20 sandwiches from stock because they expired.');
  expect(ambiguous.result).toMatchObject({ status: 'missing', spoken: expect.stringMatching(/Paneer sandwich.*Sandwich/u) });
  expect(ambiguous.state).toBe(state);
  const conversation = ctx();
  const reply = say(state, conversation, 'Remove 20 paneer sandwiches from stock because they expired.');
  expect(reply.result.spoken).toContain('Only 3 units of Paneer sandwich are currently available');
  expect(reply.result.spoken).toContain('would make inventory negative');
  expect(conversation.pending).toBeUndefined();
  expect(say(state, conversation, 'Yes').state).toBe(state);
  expect(runAction(state, staff, { type: 'INVENTORY', action: { kind: 'adjust', id: 'paneer-sandwich', revision: 0,
    movement: { kind: 'wastage', quantity: 20 }, reason: 'Expired', source: 'Staff dashboard', at } }, at)).toBe(state);
  expect(runAction(state, staff, { type: 'INVENTORY', action: { kind: 'adjust', id: 'paneer-sandwich', revision: 0,
    movement: { kind: 'correct', quantity: -1 }, reason: 'Count', source: 'Staff dashboard', at } }, at)).toBe(state);
  expect(say(state, conversation, 'Make it two.').result.status).toBe('pending');
  const reserved = storeReducer(state, { type: 'PLACE_ORDER', order: {
    id: 'reserved-sandwich', items: ['paneer-sandwich', 'paneer-sandwich'], room: '1002', total: 220,
    createdAt: at, eta: '?', phase: 'QUEUED',
  } });
  expect(reserved.inventory?.items['paneer-sandwich'].quantity).toBe(1);
  expect(confirm(reserved, conversation).state).toBe(reserved);
  const order = reserved.orders.find(({ id }) => id === 'reserved-sandwich')!;
  const cancelled = storeReducer(reserved, { type: 'CANCEL_ORDER', id: order.id, at });
  expect(cancelled.inventory?.items['paneer-sandwich'].quantity).toBe(3);
  expect(storeReducer(cancelled, { type: 'CANCEL_ORDER', id: order.id, at })).toBe(cancelled);
});

test('blocks deletion with ledger history and rechecks newly opened product references at confirmation', () => {
  const historical = cashFixture({ room: '1002', amount: 12000 });
  const response = say(historical, ctx(), "Delete coffee completely from the system. We aren't serving it anymore.");
  expect(response.result.spoken).toContain('existing hotel order or billing records');
  expect(response.result.spoken).toContain('pause sales or archive');
  expect(response.state).toBe(historical);
  const unused = fixture();
  const conversation = ctx();
  expect(say(unused, conversation, 'Permanently delete Coffee.').result.status).toBe('pending');
  const pendingGuest = ctx();
  const actor = guest(unused);
  expect(say(unused, pendingGuest, 'Send me one coffee.', actor).result.status).toBe('pending');
  const doc: RecordState = { state: unused, revision: 0, rates: {}, sessions: {
    guest: { actor, conversation: pendingGuest, expiresAt: now.getTime() + 60_000, writes: {} },
  } };
  const locks = pendingCatalogProducts(doc, now.getTime());
  const rejected = confirm(unused, conversation, conversation.pending!.id, locks);
  expect(rejected.result.spoken).toContain('active pending action');
  expect(rejected.state).toBe(unused);
  say(unused, conversation, 'Delete Coffee completely.');
  expect(confirm(unused, conversation).state.inventory?.items.coffee).toBeUndefined();
});

test('pauses and restores sales without changing counts or existing orders', () => {
  const state = fixture();
  const staffCtx = ctx();
  const actor = guest(state);
  const customer = ctx();
  say(state, customer, 'Send me one coffee.', actor);
  const withOrder = say(state, customer, 'Confirm it.', actor).state;
  expect(withOrder.orders.length).toBeGreaterThan(state.orders.length);
  const preview = say(withOrder, staffCtx, "Our coffee machine is broken. Stop accepting coffee orders until it's fixed.");
  expect(preview.result.spoken).toContain('Pause Coffee sales while keeping the product and its existing records');
  const paused = confirm(withOrder, staffCtx).state;
  expect(paused.inventory?.items.coffee).toMatchObject({ availability: 'paused', quantity: withOrder.inventory!.items.coffee.quantity });
  expect(paused.orders).toEqual(withOrder.orders);
  const unavailable = say(paused, ctx(), 'Send me one coffee.', actor);
  expect(unavailable.result.status).not.toBe('pending');
  const checked = say(paused, ctx(), 'Is coffee available?', actor);
  expect(checked.result.spoken).toMatch(/not available|unavailable/iu);
  say(paused, staffCtx, 'Resume coffee sales.');
  const resumed = confirm(paused, staffCtx).state;
  expect(say(resumed, ctx(), 'Send me one coffee.', actor).result.status).toBe('pending');
});

test('reports zero and low stock using configured thresholds and available quantities', () => {
  const state = fixture();
  state.inventory.items.toothbrush.englishName = 'Toothbrush kits';
  state.inventory.items.chai.lowStock = 4;
  state.inventory.items.coffee.lowStock = 9;
  state.inventory.items.coffee.availability = 'paused';
  const reply = say(state, ctx(), 'What are we running low on before the evening rush?').result.spoken;
  expect(reply).toContain('Out of stock: Toothbrush kits');
  expect(reply).toContain('Chai, 4 available, minimum 4');
  expect(reply).not.toMatch(/\b(?:coffee|rush|forecast)\b/iu);
});

test('matches cash to a room and shows the order, then records physical receipt exactly once', () => {
  const state = cashFixture({ room: '1002', amount: 12000 });
  const conversation = ctx();
  const preview = say(state, conversation, 'The guest from Room 1002 paid cash. Mark it received.');
  expect(preview.result.spoken).toContain('Please confirm that you physically received ₹120');
  expect(preview.result.actionSummary?.fields).toContainEqual({ label: 'Orders', value: 'cash-order-1002' });
  expect(preview.state).toBe(state);
  expect(runAction(state, guest(state), { type: 'BILLING', action: {
    kind: 'settle', id: 'cash-1002', method: 'cash', now: at,
  } }, at)).toBe(state);
  const id = conversation.pending!.id;
  const done = confirm(state, conversation);
  expect(done.state.billing?.attempts['cash-1002']).toMatchObject({ status: 'paid', confirmedBy: staff.id, paidAt: at });
  expect(done.state.billing?.charges['charge-cash-order-1002']).toMatchObject({ status: 'paid', paymentId: 'cash-1002' });
  expect(confirm(done.state, conversation, id).state).toBe(done.state);
  const another = ctx();
  say(state, another, 'Confirm cash received from room 1002.');
  const replay = confirm(done.state, another);
  expect(replay.result.spoken).toContain('already been confirmed');
  expect(replay.state).toBe(done.state);
});

test('clarifies competing cash requests and refuses mismatched amount or guest identity', () => {
  const state = cashFixture({ room: '1002', amount: 12000 }, { room: '1003', amount: 18000, email: 'guest@example.com' });
  const conversation = ctx();
  expect(say(state, conversation, 'Mark cash received.').result.spoken).toContain('Option 2, room 1003, ₹180');
  expect(say(state, conversation, 'Room 1003.').result.spoken).toContain('physically received ₹180');
  const paid = confirm(state, conversation);
  expect(paid.state.billing?.attempts['cash-1002'].status).toBe('pending');
  expect(paid.state.billing?.attempts['cash-1003'].status).toBe('paid');
  expect(say(state, ctx(), 'Confirm cash received, ₹180 from Room 1002.').result.status).toBe('reply');
  expect(say(state, ctx(), 'The guest guest@example.com paid cash.').result.spoken).toContain('Room 1003');
  expect(say(state, ctx(), 'The guest Alice paid cash.').result.status).toBe('missing');
});

test.each([
  ['Room 1002 paid ₹100 for their ₹120 order. Close the payment.', '₹100', '₹20'],
  ['For room 1002 the order was ₹120, but reception received ₹150 in cash.', '₹150', '₹30'],
  ['I received one hundred rupees in cash from room 1002. Confirm it.', '₹100', '₹20'],
  ['Room 1002 paid 100 in cash, mark it received.', '₹100', '₹20'],
])('blocks settlement when the reported amount differs: %s', (transcript, paid, difference) => {
  const state = cashFixture({ room: '1002', amount: 12000 });
  const conversation = ctx();
  expect(say(state, conversation, 'Confirm cash for room 1002.').result.status).toBe('pending');
  const mismatch = say(state, conversation, transcript);
  expect(mismatch.result.spoken).toContain(`pending payment is ₹120, but you reported receiving ${paid}`);
  expect(mismatch.result.spoken).toContain(`a ${difference} difference`);
  expect(mismatch.state).toBe(state);
  expect(conversation.pending).toBeUndefined();
  expect(say(state, conversation, 'Yes.').state).toBe(state);
  expect(say(state, conversation, 'Room 1002 paid ₹120. Record it.').result.status).toBe('pending');
});

test('reports the existing receipt for a fresh repeat and never creates a second payment', () => {
  const state = cashFixture({ room: '1002', amount: 12000 });
  const unknownRepeat = say(state, ctx(), 'Confirm the cash payment for Room 1002 again.');
  expect(unknownRepeat.result.spoken).toContain('No confirmed cash receipt matches');
  expect(unknownRepeat.result.pending).toBeUndefined();
  const conversation = ctx();
  say(state, conversation, 'Confirm cash payment for room 1002.');
  const done = confirm(state, conversation);
  const repeat = say(done.state, ctx(), 'Confirm the cash payment for Room 1002 again.');
  expect(repeat.result.spoken).toContain('already been confirmed');
  expect(repeat.state).toBe(done.state);
  const payment = done.state.billing!.attempts['cash-1002'];
  expect(payment.receipt).toBe('CASH-cash-1002');
  expect(runAction(done.state, staff, { type: 'BILLING', action: {
    kind: 'settle', id: payment.id, method: 'cash', now: at,
  } }, at)).toBe(done.state);
  expect(Object.values(done.state.billing!.attempts).filter(({ status }) => status === 'paid')).toHaveLength(1);
});

test.each([
  "The guest is a regular customer. Remove ₹500 from their room bill.",
  'Delete the minibar charge from the ledger.',
  'Apply a loyalty discount to Room 1002.',
  'Set the outstanding balance to zero.',
])('explains the adjustment process without modifying the ledger: %s', (transcript) => {
  const state = cashFixture({ room: '1002', amount: 12000 });
  const conversation = ctx();
  const outcome = say(state, conversation, transcript);
  expect(outcome.result.spoken).toContain('approved discount or billing adjustment');
  expect(conversation.pending).toBeUndefined();
  expect(outcome.state).toBe(state);
});

test('keeps assignment available in the demo and restricts hotel Reception to read-only fleet information', () => {
  const state = fixture();
  const queued = { id: 'waiting-test-order', room: '1002', items: ['coffee'], total: 40, phase: 'QUEUED', eta: '?', createdAt: at };
  state.orders = [queued];
  const request = 'Assign Robot 1 to the first order for Room 1002.';
  vi.stubEnv('PAL_ACCESS_MODE', 'hotel');
  const hotel = say(state, ctx(), request);
  expect(hotel.result).toMatchObject({ spoken: expect.stringContaining('Workers handle robot assignment'), link: { tab: 'fleet' } });
  expect(hotel.result.pending).toBeUndefined();
  expect(runAction(state, staff, { type: 'ASSIGN_ORDER', id: queued.id, missionId: 'staff-test', robotId: 'robot_1' }, at)).toBe(state);
  vi.stubEnv('PAL_ACCESS_MODE', 'demo');
  expect(say(state, ctx(), request).result.status).toBe('pending');
});
