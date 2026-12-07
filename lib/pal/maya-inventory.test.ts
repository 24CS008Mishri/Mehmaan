import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { currentStay } from '../billing';
import { inventoryFor, seedInventory } from '../inventory';
import { createDemoState, restoreOrders, type StoreState } from '../operations';
import { applyTurn } from './conversation';
import { withDatabase, type Conversation } from './database';
import type { AssistantActor } from './contracts';

const now = new Date('2026-08-03T10:00:00Z');
const maya: AssistantActor = { id: 'reception-staff', role: 'staff' };
const conversation = (): Conversation => ({ receipts: [], turns: {} });
function fixture() {
  const inventory = seedInventory({ 'water-bottle': 12 });
  const small = inventory.items['water-bottle'];
  inventory.items[small.id] = { ...small, englishName: '500 ml Water bottle', aliases: ['small water bottle', 'water'] };
  inventory.items['large-water'] = { ...small, id: 'large-water', englishName: '1 litre Water bottle', pricePaise: 4000, aliases: ['large water bottle'] };
  inventory.items.coffee = { ...inventory.items.coffee, pricePaise: 9000 };
  return { ...restoreOrders(createDemoState()), inventory };
}

let sequence = 0;
function say(state: StoreState, ctx: Conversation, transcript: string, actor = maya, turnId = String(++sequence)) {
  return applyTurn(state, actor, ctx, { turnId, locale: 'en-IN', transcript }, { now });
}
function confirm(state: StoreState, ctx: Conversation, id = ctx.pending!.id) {
  return applyTurn(state, maya, ctx, { turnId: String(++sequence), locale: 'en-IN', confirm: id }, { now });
}
afterEach(() => vi.unstubAllEnvs());

test.each(['gross', 'accepted-only'])('records a supplier delivery under %s accounting', (policy) => {
  vi.stubEnv('MAYA_INVENTORY_RECEIPT_POLICY', policy);
  const state = fixture();
  const ctx = conversation();
  const first = say(state, ctx, 'The supplier delivered 24 water bottles, but four were damaged. Update the stock.');
  expect(first.result).toMatchObject({ status: 'missing', spoken: expect.stringContaining('20 are usable') });
  const preview = say(state, ctx, '500 ml.');
  expect(preview.result).toMatchObject({ status: 'pending', spoken: expect.stringContaining('from 12 to 32') });
  expect(preview.state).toBe(state);
  const id = ctx.pending!.id;
  const after = confirm(state, ctx);
  expect(after.result.status).toBe('completed');
  expect(after.state.inventory?.items['water-bottle'].quantity).toBe(32);
  const activity = after.state.inventory!.activity;
  expect(activity).toHaveLength(policy === 'gross' ? 2 : 1);
  expect(activity[0]).toMatchObject({ kind: 'receive', before: 12, after: policy === 'gross' ? 36 : 32, staffId: maya.id, at: now.toISOString() });
  if (policy === 'gross') expect(activity[1]).toMatchObject({ kind: 'wastage', before: 36, after: 32, reason: 'Delivery damage', staffId: maya.id });
  else expect(activity[0].reason).toContain('Rejected 4');
  expect(confirm(after.state, ctx, id).state).toBe(after.state);
});

test('rejects invalid supplier counts and an outdated receipt preview', () => {
  const state = fixture();
  const ctx = conversation();
  expect(say(state, ctx, 'We received 3 cases of 500 ml water, but 4 were broken.').result.status).toBe('reply');
  expect(say(state, ctx, 'We received 10 bottles of 500 ml water, of which two were broken due to crushed packaging.').result.status).toBe('pending');
  const changed = fixture();
  changed.inventory.items['water-bottle'].revision++;
  expect(confirm(changed, ctx)).toMatchObject({ state: changed, result: { status: 'failed' } });
  expect(changed.inventory.activity).toEqual([]);
});

test('uses the recorded balance, requires a reason and audits the confirmed absolute count', () => {
  const state = fixture();
  const ctx = conversation();
  const first = say(state, ctx, 'The system shows 14 small water bottles, but I counted only nine.');
  expect(first.result).toMatchObject({ status: 'missing', spoken: expect.stringContaining('from 12 to 9, a reduction of 3') });
  const reason = say(state, ctx, 'Physical inventory reconciliation.');
  expect(reason.result).toMatchObject({ status: 'pending', spoken: expect.stringContaining('Physical inventory reconciliation') });
  const done = confirm(reason.state, ctx);
  expect(done.state.inventory?.activity).toEqual([expect.objectContaining({
    kind: 'correct', before: 12, after: 9, change: -3, staffId: maya.id, reason: 'Physical inventory reconciliation',
  })]);
});

test('disambiguates catalog prices and applies a relative change only to the chosen products', () => {
  const state = fixture();
  const ctx = conversation();
  const first = say(state, ctx, 'Increase the water price by ten rupees.');
  expect(first.result.status).toBe('missing');
  expect(first.result.spoken).toContain('₹20 to ₹30');
  expect(first.result.spoken).toContain('₹40 to ₹50');
  expect(say(state, ctx, '1 liter').result.status).toBe('pending');
  const done = confirm(state, ctx);
  expect(done.state.inventory?.items['water-bottle'].pricePaise).toBe(2000);
  expect(done.state.inventory?.items['large-water'].pricePaise).toBe(5000);
  expect(done.state.inventory?.items.coffee.pricePaise).toBe(9000);
  const both = conversation();
  say(state, both, 'Raise the price of water bottles by ₹5.');
  expect(say(state, both, 'both').result.status).toBe('pending');
  const changed = fixture();
  changed.inventory.items['large-water'].revision++;
  expect(confirm(changed, both).state).toBe(changed);
  expect(changed.inventory.items['water-bottle'].pricePaise).toBe(2000);
  expect(changed.inventory.activity).toEqual([]);
});

test('MAYA price edits preserve confirmed prices and reject stale guest consent', () => {
  const initial = fixture();
  const guest: AssistantActor = { id: 'guest', role: 'guest', room: '1002', stayId: currentStay(initial.billing, '1002').id };
  const guest1 = conversation();
  say(initial, guest1, 'Send me one coffee.', guest);
  const confirmed = say(initial, guest1, 'Confirm it.', guest);
  const historic = confirmed.state.orders.find((order) => order.lines?.some(({ itemId }) => itemId === 'coffee'))!;
  expect(historic.total).toBe(90);
  const staleGuest = conversation();
  expect(say(confirmed.state, staleGuest, 'Send me one coffee.', guest).result.status).toBe('pending');
  const ctx = conversation();
  expect(say(confirmed.state, ctx, 'Change the coffee price from ₹80 to ₹110.').result.spoken).toContain('currently ₹90');
  expect(say(confirmed.state, ctx, 'Change the coffee price from ₹90 to ₹110.').result.spoken).toContain('₹90 to ₹110');
  const changed = confirm(confirmed.state, ctx);
  expect(changed.state.inventory?.items.coffee.pricePaise).toBe(11000);
  expect(changed.state.orders.find(({ id }) => id === historic.id)).toEqual(historic);
  expect(say(changed.state, staleGuest, 'Confirm it.', guest)).toMatchObject({ state: changed.state, result: { status: 'failed' } });
  expect(say(changed.state, conversation(), 'Send me one coffee.', guest).result.spoken).toContain('₹110');
});

test('guest sessions cannot prepare or commit a MAYA inventory update', () => {
  const state = fixture();
  const guest: AssistantActor = { id: 'guest', role: 'guest', room: '1002', stayId: currentStay(state.billing, '1002').id };
  const text = 'Change the coffee price from ₹90 to ₹110.';
  const ctx = conversation();
  expect(say(state, ctx, text, guest).state).toBe(state);
  expect(ctx.pending).toBeUndefined();
  say(state, ctx, text);
  const attempted = applyTurn(state, guest, ctx, {
    turnId: 'guest-confirm', locale: 'en-IN', confirm: ctx.pending!.id,
  }, { now });
  expect(attempted.state).toBe(state);
  expect(attempted.result.status).toBe('failed');
});

test('concurrent confirmations of one item revision persist only one movement', async () => {
  vi.stubEnv('PAL_ACCESS_MODE', 'demo');
  vi.stubEnv('PAL_DATABASE_URL', '');
  vi.stubEnv('PAL_DB_PATH', join(mkdtempSync(join(tmpdir(), 'maya-stock-')), 'test.sqlite'));
  const state = fixture();
  const a = conversation();
  const b = conversation();
  for (const ctx of [a, b]) {
    say(state, ctx, 'I physically counted nine 500 ml water bottles.');
    expect(say(state, ctx, 'Cycle count.').result.status).toBe('pending');
  }
  await withDatabase((doc) => { doc.state = state; });
  const statuses = await Promise.all([a, b].map((ctx) => withDatabase((doc) => {
    const update = confirm(doc.state, ctx);
    doc.state = update.state;
    return update.result.status;
  })));
  expect(statuses.sort()).toEqual(['completed', 'failed']);
  const inventory = await withDatabase((doc) => inventoryFor(doc.state), false);
  expect(inventory.items['water-bottle'].quantity).toBe(9);
  expect(inventory.activity).toHaveLength(1);
});
