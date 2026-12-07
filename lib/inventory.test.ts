import { expect, test } from 'vitest';
import { chargeForOrder } from './billing';
import { inventoryFor, orderCatalog, orderLines, type InventoryAction, type ItemDetails } from './inventory';
import { restoreOrders, storeReducer, type Order, type StoreState } from './store';
import { inventoryCommand } from './voice/inventory-command';
import { interpretUtterance } from './voice/parse';
import { isParsedRequest, requestSchema } from './voice/request-schema';

const at = '2026-11-29T10:00:00Z';
const chaas: ItemDetails = {
  id: 'masala-chaas', englishName: 'Masala chaas', category: 'Beverage', unit: 'bottle',
  pricePaise: 4000, lowStock: 2, aliases: ['masala buttermilk'],
};

function harness() {
  let state: StoreState = { orders: [], stock: { chai: 33 }, escalations: [] };
  const stock = () => inventoryFor(state);
  const action = (action: InventoryAction) => { state = storeReducer(state, { type: 'INVENTORY', action }); };
  const place = (id: string, items: string[], expectedLines?: Order['lines']) => {
    state = storeReducer(state, { type: 'PLACE_ORDER', expectedLines,
      order: { id, room: '1002', total: 0, phase: 'QUEUED', eta: '—', createdAt: at, items } });
  };
  const roomCharge = (id: string) => {
    state = storeReducer(state, { type: 'BILLING', action: { kind: 'room-charge', orderId: id, stayId: 'initial-1002' } });
  };
  const assign = (id: string) => { state = storeReducer(state, {
    type: 'ASSIGN_ORDER', id, robotId: 'robot_1', missionId: `mission-${id}`,
  }); };
  const cancel = (id: string) => { state = storeReducer(state, { type: 'CANCEL_ORDER', id, at }); };
  const refresh = () => { state = restoreOrders(JSON.parse(JSON.stringify(state)) as StoreState); };
  return { stock, action, place, roomCharge, assign, cancel, refresh, get state() { return state; } };
}

test('new live aliases, inventory movements, immutable room bills, archive and restore', () => {
  const demo = harness();
  demo.refresh();
  expect(demo.stock().items.chai.quantity).toBe(33);
  demo.action({ kind: 'create', item: chaas, quantity: 5, at });
  const catalog = orderCatalog(demo.stock());
  const parsed = interpretUtterance('Send three bottles of masala buttermilk to room 1002', catalog).request;
  expect(parsed.items).toEqual([{ id: chaas.id, qty: 3 }]);
  expect(isParsedRequest(parsed, catalog)).toBe(true);
  expect(requestSchema(catalog).properties.items.items.properties.id.enum).toContain(chaas.id);
  demo.place('a', Array(3).fill(chaas.id));
  demo.roomCharge('a');
  expect(demo.stock().items[chaas.id].quantity).toBe(2);
  const before = demo.state;
  const command = inventoryCommand('Add 10 bottles of masala chaas and set the price to 45 rupees', demo.stock());
  expect(command).toEqual({
    kind: 'preview', ids: [chaas.id], plan: { movement: { kind: 'receive', quantity: 10 }, pricePaise: 4500, reason: '' },
  });
  expect(demo.state).toBe(before);
  if (command?.kind !== 'preview') throw new Error('missing stock preview');
  const quoted = orderLines(demo.stock(), [chaas.id]);
  const confirmation = { kind: 'adjust' as const, id: chaas.id, revision: demo.stock().items[chaas.id].revision,
    ...command.plan, at, source: 'Staff voice' as const };
  demo.action(confirmation);
  demo.action(confirmation);
  expect(demo.stock().items[chaas.id]).toMatchObject({ quantity: 12, pricePaise: 4500 });
  const repriced = demo.state;
  demo.place('stale', [chaas.id], quoted);
  expect(demo.state).toBe(repriced);
  demo.place('b', [chaas.id], orderLines(demo.stock(), [chaas.id]));
  demo.roomCharge('b');
  demo.assign('b');
  expect(demo.stock().items[chaas.id].quantity).toBe(11);
  expect(chargeForOrder(demo.state.billing, 'a')).toMatchObject({ amountPaise: 12000, lines: [{ name: 'Masala chaas', unitPaise: 4000, quantity: 3 }] });
  expect(chargeForOrder(demo.state.billing, 'b')?.amountPaise).toBe(4500);
  demo.action({ kind: 'availability', id: chaas.id, availability: 'archived', revision: demo.stock().items[chaas.id].revision });
  demo.place('archived', [chaas.id]);
  expect(demo.state.orders).toHaveLength(2);
  demo.action({ kind: 'delete', id: chaas.id, revision: demo.stock().items[chaas.id].revision });
  demo.refresh();
  expect(demo.stock().items[chaas.id].availability).toBe('archived');
  demo.action({ kind: 'availability', id: chaas.id, availability: 'active', revision: demo.stock().items[chaas.id].revision });
  expect(demo.stock().items[chaas.id]).toMatchObject({ quantity: 11, pricePaise: 4500 });
  expect(demo.stock().activity.filter(({ itemId }) => itemId === chaas.id).map(({ kind }) => kind)).toEqual(['opening', 'order', 'receive', 'price', 'order']);
});

test('quantity and price previews reject stale or invalid mutations and refunds cannot double', () => {
  const demo = harness();
  demo.action({ kind: 'create', item: chaas, quantity: 1, at });
  const revision = demo.stock().items[chaas.id].revision;
  demo.place('winner', [chaas.id]);
  demo.place('loser', [chaas.id]);
  demo.action({ kind: 'adjust', id: chaas.id, revision, movement: { kind: 'receive', quantity: 4 }, at, source: 'Staff voice' });
  expect(demo.state.orders.map(({ id }) => id)).toEqual(['winner']);
  expect(demo.stock().items[chaas.id].quantity).toBe(0);
  demo.cancel('winner');
  demo.cancel('winner');
  expect(demo.stock().items[chaas.id].quantity).toBe(1);
  expect(demo.stock().activity.filter(({ kind }) => kind === 'return')).toHaveLength(1);
  const adjustment = { kind: 'adjust' as const, id: chaas.id, revision: demo.stock().items[chaas.id].revision,
    movement: { kind: 'wastage' as const, quantity: 1 }, at, source: 'Staff dashboard' as const };
  demo.action(adjustment);
  expect(demo.stock().items[chaas.id].quantity).toBe(1);
  demo.action({ ...adjustment, reason: 'Broken seal' });
  expect(demo.stock().items[chaas.id].quantity).toBe(0);
  const unused = { ...chaas, id: 'unused' };
  demo.action({ kind: 'create', item: unused, quantity: 0, at });
  demo.action({ kind: 'delete', id: unused.id, revision: 0 });
  expect(demo.stock().items[unused.id]).toBeUndefined();
});

test('voice distinguishes receipts, corrections and damage and asks about duplicate aliases', () => {
  const demo = harness();
  demo.action({ kind: 'create', item: { ...chaas, aliases: ['chai'] }, quantity: 0, at });
  const inventory = demo.stock();
  expect(inventoryCommand('Add 20 cups of chai', inventory)).toMatchObject({ ids: ['chai', chaas.id] });
  expect(inventoryCommand('Chai ke 20 cups add karo aur price 35 rupees set karo', inventory))
    .toMatchObject({ plan: { movement: { kind: 'receive', quantity: 20 }, pricePaise: 3500 } });
  expect(inventoryCommand('Set coffee stock to 12', inventory))
    .toMatchObject({ ids: ['coffee'], plan: { movement: { kind: 'correct', quantity: 12 } } });
  expect(inventoryCommand('Record two damaged water bottles', inventory))
    .toMatchObject({ ids: ['water-bottle', 'water-bottle-1l'], plan: { movement: { kind: 'wastage', quantity: 2 }, reason: 'Damaged stock' } });
  expect(inventoryCommand('Which items are running low?', inventory)?.kind).toBe('read');
});
