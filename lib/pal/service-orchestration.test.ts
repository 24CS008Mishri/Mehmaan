import { translationConflict } from './translation-integrity';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GET, POST } from '../../app/api/pal/route';
import { chargeForOrder } from '../billing';
import { guestOrders, guestOrderStatus } from '../guest-tracking';
import { inventoryFor, orderCatalog } from '../inventory';
import { canDispatch, storeReducer, type Order } from '../operations';
import { pickupFor, serviceCategory, type Department } from '../service-departments';
import { digest } from './access';
import { fileDatabase, withDatabase } from './database';
import { reconcileService } from './service-orchestration';
import { bridgeTick } from '../../ROS2 Simulation/phase2/server';

const endpoint = 'http://localhost:3000/api/pal';
const workerPassword = 'isolated-test-worker-credential-0123456789';
const receptionPassword = 'isolated-test-reception-credential-0123456789';
const post = (body: object, cookie = '') => POST(new Request(endpoint, { method: 'POST',
  headers: { 'Content-Type': 'application/json', Cookie: cookie, Host: 'localhost:3000' }, body: JSON.stringify(body) }));
const get = (cookie: string) => GET(new Request(endpoint, { headers: { Cookie: cookie, Host: 'localhost:3000' } })).then(response => response.json());
const cookie = (response: Response) => {
  expect(response.status).toBe(200);
  return response.headers.get('Set-Cookie')!.split(';')[0];
};
const worker = async (username: string) => cookie(await post({ op: 'worker-login', username, password: workerPassword }));
const reception = async () => cookie(await post({ op: 'reception-login', password: receptionPassword }));
const guest = async (room: string) => {
  const code = randomBytes(32).toString('base64url');
  await withDatabase(doc => {
    const stayId = `stay-${room}`;
    doc.state.billing!.stays[room] = { id: stayId, room };
    doc.invites = { ...doc.invites, [digest(code)]: { room, stayId, expiresAt: Date.now() + 600_000 } };
  });
  return cookie(await post({ op: 'guest-login', code }));
};
const turn = async (cookie: string, turn: object) => {
  const response = await post({ op: 'turn', turn: { turnId: crypto.randomUUID(), locale: 'en-IN', ...turn } }, cookie);
  expect(response.status).toBe(200);
  return response.json();
};

beforeEach(() => {
  for (const [key, value] of Object.entries({
    PAL_ACCESS_MODE: 'hotel', PAL_SERVICE_ORCHESTRATION: '1', PAL_MODE: 'demo', PAL_DATABASE_URL: '', VERCEL: '',
    MEHMAAN_SIMULATION: '', RESEND_API_KEY: '', SARVAM_API_KEY: '', OPENROUTER_API_KEY: '', GROQ_API_KEY: '',
    PAL_SERVICE_SLA_SCALE: '1', PAL_WORKER_DEPARTMENTS: 'worker-1=FNB,worker-2=HOUSEKEEPING',
    PAL_WORKER_ACCOUNTS: JSON.stringify({ 'worker-1': digest(workerPassword), 'worker-2': digest(workerPassword) }),
    PAL_RECEPTION_PASSWORD: receptionPassword,
    PAL_DB_PATH: join(mkdtempSync(join(tmpdir(), 'mehmaan-service-')), 'hotel.sqlite'),
  })) vi.stubEnv(key, value);
});
afterEach(() => vi.unstubAllEnvs());

test('the seeded orderable inventory routes to 21 FNB and seven housekeeping items', () => {
  const counts = { FNB: 0, HOUSEKEEPING: 0 };
  for (const item of Object.values(inventoryFor({}).items)) {
    if (!item.pricePending) counts[serviceCategory(item.category)!.department]++;
  }
  expect(counts).toEqual({ FNB: 21, HOUSEKEEPING: 7 });
});

test.each([
  ['TC01', 'Bring me two coffees.', ['coffee', 'coffee'], 180, 'FNB'],
  ['TC02', 'Please send two towels.', ['towel', 'towel'], 0, 'HOUSEKEEPING'],
  ['TC03', 'Bring me a vegetarian thali.', ['veg-thali'], 180, 'FNB'],
  ['TC04', 'Please send one pillow and one extra blanket.', ['pillow', 'extra-blanket'], 0, 'HOUSEKEEPING'],
  ['TC05', 'Bring me one toothbrush and one toothpaste.', ['toothbrush', 'toothpaste'], 55, 'HOUSEKEEPING'],
  ['TC07', 'Bring me two sandwiches and two coffees.', ['sandwich', 'sandwich', 'coffee', 'coffee'], 480, 'FNB'],
  ['TC08', 'Send three teas and two 500 mL water bottles.', ['tea', 'tea', 'tea', 'water-bottle', 'water-bottle'], 220, 'FNB'],
  ['TC09', 'Send one chai and one tea.', ['chai', 'tea'], 85, 'FNB'],
] as const)('%s preserves VAANI quantities and routes one department task', async (_, transcript, items, total, department) => {
  await worker(department === 'FNB' ? 'worker-1' : 'worker-2');
  const room = '104';
  const visitor = await guest(room);
  const quote = await turn(visitor, { transcript });
  expect(quote.result.pending, quote.result.spoken).toBeDefined();
  const confirmation = await turn(visitor, { confirm: quote.result.pending.id });
  const parentId = confirmation.state.orders[0].id;
  if (total) {
    const payment = await post({ op: 'manual', requestId: 'pay-room', action: { type: 'BILLING',
      action: { kind: 'room-charge', orderId: parentId, stayId: 'stay-104' } } }, visitor);
    expect((await payment.json()).applied).toBe(true);
  }
  const state = await withDatabase(doc => doc.state, false);
  expect(state.orders[0].total).toBe(total);
  expect(state.orders[1]).toMatchObject({ items: [...items], serviceTask: { department, assignedTo: department === 'FNB' ? 'worker-1' : 'worker-2' } });
  expect(Object.keys(state.billing!.charges)).toHaveLength(total ? 1 : 0);
});

test.each([
  ['en-IN', 'Send two coffees, one towel and one toothbrush.', 205, 3],
  ['hi-IN', 'दो कॉफ़ी और एक तौलिया भेज दीजिए।', 180, 2],
  ['gu-IN', 'બે કોફી અને એક ટુવાલ મોકલો.', 180, 2],
  ['mr-IN', 'दोन कॉफी आणि एक टॉवेल पाठवा.', 180, 2],
] as const)('VAANI text in %s keeps both departments and one exact charge', async (locale, transcript, total, types) => {
  const [fnb, hk, visitor, stranger, staff] = await Promise.all([worker('worker-1'), worker('worker-2'), guest('305'), guest('306'), reception()]);
  const quote = await turn(visitor, { transcript, locale });
  expect(quote.result.pending, quote.result.spoken).toBeDefined();
  const confirmation = await turn(visitor, { confirm: quote.result.pending.id, locale });
  expect(confirmation.state.orders).toHaveLength(1);
  expect(confirmation.guestLocale).toBe(locale);
  const parent = confirmation.state.orders[0] as Order;
  expect(parent.lines).toHaveLength(types);
  expect(parent.total).toBe(total);
  expect(parent.lines).toEqual(expect.arrayContaining([
    expect.objectContaining({ itemId: 'coffee', quantity: 2 }), expect.objectContaining({ itemId: 'towel', quantity: 1 }),
  ]));
  const payment = await post({ op: 'manual', requestId: 'add-to-room', action: { type: 'BILLING', action: {
    kind: 'room-charge', orderId: parent.id, stayId: 'stay-305',
  } } }, visitor);
  expect((await payment.json()).applied).toBe(true);
  const [food, housekeeping, other] = await Promise.all([get(fnb), get(hk), get(stranger)]);
  expect(other.state.orders).toHaveLength(0);
  expect(food.workerRequests).toEqual([expect.objectContaining({ service: expect.objectContaining({ department: 'FNB', pickup: 'FB-3' }) })]);
  expect(housekeeping.workerRequests).toEqual([expect.objectContaining({ service: expect.objectContaining({ department: 'HOUSEKEEPING', pickup: 'HK-3' }) })]);
  expect((await get(staff)).workerRequests).toHaveLength(2);
  const crossClaim = await post({ op: 'worker-request', requestId: 'cross-department-claim', action: {
    kind: 'claim', type: 'order', id: food.workerRequests[0].id,
  } }, hk);
  expect((await crossClaim.json()).applied).toBe(false);
  const state = await withDatabase(doc => doc.state, false);
  expect(Object.values(state.billing!.charges)).toHaveLength(1);
  expect(chargeForOrder(state.billing, parent.id)?.amountPaise).toBe(total * 100);
  expect(state.inventory!.items.coffee.quantity).toBe(28);
  expect(state.inventory!.items.towel.quantity).toBe(23);
});

test('equivalent Marathi and English catalog orders tolerate an implicit singular article', () => {
  const catalog = orderCatalog(inventoryFor({}));
  expect(translationConflict('दोन कॉफी आणि एक टॉवेल पाठवा.', 'Send two coffees and a towel.', catalog)).toBe(false);
  expect(translationConflict('दोन कॉफी आणि एक टॉवेल पाठवा.', 'Send three coffees and a towel.', catalog)).toBe(true);
});

test('worker claims are scoped, timed and idempotent, and handoff gates robot eligibility', async () => {
  const [fnb, hk, staff, visitor] = await Promise.all([worker('worker-1'), worker('worker-2'), reception(), guest('206')]);
  const quote = await turn(visitor, { transcript: 'Please send two fresh towels and one extra blanket.' });
  const confirmed = await turn(visitor, { confirm: quote.result.pending.id });
  expect(confirmed.state.orders[0].total).toBe(0);
  const initial = (await get(hk)).workerRequests[0];
  const id = initial.id;
  expect((await get(staff)).workerRequests).toHaveLength(1);
  const update = async (who: string, kind: string) => (await (await post({ op: 'worker-request', requestId: crypto.randomUUID(),
    action: { kind, id, type: 'order' } }, who)).json()).applied;
  expect(await update(fnb, 'claim')).toBe(false);
  expect(await update(hk, 'handoff')).toBe(false);
  const command = { turnId: 'accept-request', transcript: 'Accept the order for Room 206.' };
  const claim = await turn(hk, command);
  expect(claim.result.spoken).toMatch(/accepted/i);
  const acceptedAt = claim.workerRequests[0].service.acceptedAt;
  expect((await turn(hk, command)).workerRequests[0].service.acceptedAt).toBe(acceptedAt);
  expect((await turn(hk, { transcript: command.transcript })).workerRequests[0].service.acceptedAt).toBe(acceptedAt);
  expect(await update(hk, 'handoff')).toBe(false);
  expect(await update(hk, 'prepare')).toBe(true);
  await turn(hk, { transcript: 'Is the order for Room 206 ready?' });
  expect((await get(hk)).workerRequests[0].service.preparedAt).toBeUndefined();
  expect(await update(hk, 'prepared')).toBe(true);
  expect(await update(hk, 'handoff')).toBe(true);
  expect(await update(hk, 'handoff')).toBe(false);
  expect((await turn(hk, { transcript: 'Confirm loading for Room 206.' })).result.spoken).toMatch(/unavailable/i);
  await withDatabase(({ state }) => {
    expect(canDispatch(state, state.orders.find(order => order.id === id)!, true)).toBe(true);
    expect(canDispatch(state, state.orders.find(order => order.serviceParent)!, true)).toBe(false);
  }, false);
});

test('SLA warnings, deduplicated reception acknowledgment and partial completion persist in SQLite', async () => {
  const staff = await reception();
  await Promise.all([worker('worker-1'), worker('worker-2'), guest('305')]);
  await withDatabase(doc => {
    doc.state = storeReducer(doc.state, { type: 'PLACE_ORDER', order: {
      id: 'mixed', room: '305', items: ['coffee', 'towel'], total: 90, phase: 'QUEUED', createdAt: new Date().toISOString(), eta: '',
    } });
    doc.state = storeReducer(doc.state, { type: 'BILLING', action: { kind: 'room-charge', orderId: 'mixed', stayId: 'stay-305' } });
  });
  await withDatabase(doc => {
    const task = doc.state.orders.find(order => order.serviceTask)!;
    const start = Date.parse(task.createdAt);
    reconcileService(doc, start + 4 * 60_000);
    expect(doc.state.orders.find(order => order.id === task.id)?.serviceTask?.warnedAt).toBeDefined();
    reconcileService(doc, start + 6 * 60_000);
    reconcileService(doc, start + 6 * 60_000);
    expect(doc.state.escalations).toHaveLength(4);
    expect(doc.state.orders.find(order => order.id === task.id)?.serviceTask?.breachedAt).toBeDefined();
  });
  const acknowledgment = await post({ op: 'service-intervention', id: 'mixed-fnb-service' }, staff);
  expect((await acknowledgment.json()).applied).toBe(true);
  expect(fileDatabase().prepare('SELECT payload FROM pal_state WHERE id=2').get()).toBeDefined();
  await withDatabase(doc => {
    expect(doc.state.escalations.find(row => row.id === 'mixed-fnb-service')?.acknowledged).toEqual(expect.objectContaining({ by: expect.any(String), at: expect.any(String) }));
    doc.state.orders = doc.state.orders.map(order => order.id === 'mixed-fnb' ? { ...order, collected: true } : order);
    reconcileService(doc);
    expect(guestOrderStatus(guestOrders(doc.state.orders, '305', doc.state.billing)[0], doc.state.billing)).toBe('Partially fulfilled');
    doc.state.orders = doc.state.orders.map(order => order.id === 'mixed-housekeeping' ? { ...order, collected: true } : order);
    reconcileService(doc);
    expect(doc.state.orders.find(order => order.id === 'mixed')).toMatchObject({ phase: 'DONE', collected: true });
    expect(doc.state.orders.find(order => order.id === 'mixed-fnb')?.serviceTask?.breachedAt).toBeDefined();
    expect(Object.values(doc.state.billing!.charges)).toHaveLength(1);
  });
  expect((await get(staff)).serviceAnalytics.every((row: { completed: number; breached: number }) => row.completed === 1 && row.breached === 1)).toBe(true);
});

test.each([
  ['104', 'FNB', 'robot_1', 'FB-1'], ['106', 'HOUSEKEEPING', 'robot_1', 'HK-1'],
  ['203', 'FNB', 'robot_2', 'FB-2'], ['206', 'HOUSEKEEPING', 'robot_2', 'HK-2'],
  ['301', 'FNB', 'robot_3', 'FB-3'], ['308', 'HOUSEKEEPING', 'robot_3', 'HK-3'],
] as const)('room %s routes %s to %s at %s', (room, department: Department, robot, id) => {
  expect(pickupFor(room, department)).toMatchObject({ robot, id });
  const other = department === 'FNB' ? 'HOUSEKEEPING' : 'FNB';
  expect(pickupFor(room, department)?.goal).not.toEqual(pickupFor(room, other)?.goal);
});

test('an offline worker leaves the task queued until the worker becomes available', async () => {
  const hk = await worker('worker-2');
  const visitor = await guest('206');
  await post({ op: 'worker-availability', availability: 'OFFLINE' }, hk);
  const quote = await turn(visitor, { transcript: 'Please send one towel.' });
  await turn(visitor, { confirm: quote.result.pending.id });
  expect((await get(hk)).workerRequests[0].service).toMatchObject({ department: 'HOUSEKEEPING', status: 'Queued' });
  expect((await get(hk)).workerRequests[0].service.assignedTo).toBeUndefined();
  const available = await post({ op: 'worker-availability', availability: 'AVAILABLE' }, hk);
  expect((await available.json()).workerRequests[0].service).toMatchObject({ assignedTo: 'worker-2', status: 'Assigned' });
});

test('stock validation rejects overbooking before a task or charge is written', async () => {
  const visitor = await guest('104');
  const quote = await turn(visitor, { transcript: 'Please send fifteen sandwiches.' });
  expect(quote.result.pending).toBeUndefined();
  expect(quote.result.spoken).toMatch(/only|available|stock/i);
  await withDatabase(({ state }) => {
    expect(state.orders).toHaveLength(0);
    expect(Object.values(state.billing!.charges)).toHaveLength(0);
    expect(inventoryFor(state).items.sandwich.quantity).toBe(3);
  }, false);
});

test('synthetic ROS bridge runs mixed tasks sequentially with pickup, role and collection guards', async () => {
  const token = 'simulated-bridge-token-0123456789abcdef';
  vi.stubEnv('MEHMAAN_SIMULATION', 'ros102');
  vi.stubEnv('MEHMAAN_BRIDGE_TOKEN', token);
  const [fnb, hk, visitor, outsider] = await Promise.all([worker('worker-1'), worker('worker-2'), guest('305'), guest('306')]);
  const quote = await turn(visitor, { transcript: 'Send me two coffees, one towel and one toothbrush.' });
  const confirmed = await turn(visitor, { confirm: quote.result.pending.id });
  const parentId = confirmed.state.orders[0].id;
  const manual = async (cookie: string, action: object) => (await (await post({ op: 'manual', requestId: crypto.randomUUID(), action }, cookie)).json()).applied;
  expect(await manual(visitor, { type: 'BILLING', action: { kind: 'room-charge', orderId: parentId, stayId: 'stay-305' } })).toBe(true);
  for (const [cookie, department] of [[fnb, 'fnb'], [hk, 'housekeeping']]) {
    for (const kind of ['claim', 'prepare', 'prepared', 'handoff']) {
      const response = await post({ op: 'worker-request', requestId: crypto.randomUUID(),
        action: { kind, type: 'order', id: `${parentId}-${department}` } }, cookie);
      expect((await response.json()).applied).toBe(true);
    }
  }
  const boot = 'a'.repeat(32);
  const req = new Request(endpoint, { headers: { host: 'localhost', authorization: 'Bearer ' + token } });
  let sample = 0;
  async function tick(overrides: object = {}) {
    sample++;
    const response = await bridgeTick(req, { robotId: 'robot_3', automatic: true, boot, sample, sim_s: sample,
      routes: ['305', '306'], pickups: ['loading', 'housekeeping'], mission: '', phase: 'DOCKED', step: 'idle',
      ready: true, fresh: true, handoff: false, lid: 0, battery: 100, facts: {}, ...overrides });
    expect(response.status).toBe(200);
    return (await response.json()).next;
  }
  await tick();
  let docked = {};
  for (const [department, loader, pickup] of [['fnb', fnb, 'loading'], ['housekeeping', hk, 'housekeeping']] as const) {
    const id = `${parentId}-${department}`;
    const start = await tick(docked);
    expect(start.command).toMatch(new RegExp('/305/' + pickup + '$'));
    const missionId = start.mission;
    const load = { type: 'CONFIRM_LOAD', id, missionId };
    expect(await manual(loader, load)).toBe(false);
    const atPickup = { mission: missionId, destination: '305', pickup, phase: 'WAITING_FOR_LOAD', step: 'waiting', handoff: true, lid: 1.25 };
    await tick(atPickup);
    expect(await manual(loader === fnb ? hk : fnb, load)).toBe(false);
    expect(await manual(loader, load)).toBe(true);
    expect((await tick(atPickup)).command).toBe('load');
    const atRoom = { ...atPickup, phase: 'WAITING_FOR_COLLECTION', facts: { load_confirmed: true } };
    await tick(atRoom);
    expect((await get(visitor)).state.orders.find((order: Order) => order.id === parentId).serviceProgress)
      .toContainEqual(expect.objectContaining({ id, status: 'Awaiting collection' }));
    const collection = { type: 'CONFIRM_HANDOVER', id, missionId };
    expect(await manual(outsider, collection)).toBe(false);
    expect(await manual(visitor, collection)).toBe(true);
    expect((await tick(atRoom)).command).toBe('collect');
    await tick({ ...atRoom, phase: 'RETURNING_TO_DOCK', step: 'navigating', handoff: false,
      facts: { load_confirmed: true, collection_confirmed: true } });
    const parent = (await get(visitor)).state.orders.find((row: Order) => row.id === parentId);
    expect(parent.collected).toBe(department === 'housekeeping');
    docked = { mission: missionId, destination: '305', pickup,
      facts: { load_confirmed: true, collection_confirmed: true, mission_complete: true } };
    await tick(docked);
    if (department === 'fnb') await tick(docked);
  }
  const final = await get(visitor);
  expect(final.state.orders.find((order: Order) => order.id === parentId)).toMatchObject({ phase: 'DONE', collected: true, total: 205 });
  expect(Object.keys(final.state.billing.charges)).toHaveLength(1);
});

test('two ready tasks on different floors reserve independent robots and survive reopening SQLite', async () => {
  const token = 'parallel-bridge-token-0123456789abcdef';
  const dbPath = process.env.PAL_DB_PATH!;
  vi.stubEnv('MEHMAAN_SIMULATION', 'ros102');
  vi.stubEnv('MEHMAAN_BRIDGE_TOKEN', token);
  const [food, housekeeping] = await Promise.all([worker('worker-1'), worker('worker-2'), guest('104'), guest('206')]);
  await withDatabase(doc => {
    for (const [room, id, item] of [['104', 'coffee-order', 'coffee'], ['206', 'towel-order', 'towel']]) {
      doc.state = storeReducer(doc.state, { type: 'PLACE_ORDER', order: { id, room, items: [item], total: 0,
        phase: 'QUEUED', eta: '', createdAt: new Date().toISOString() } });
      if (item === 'coffee') doc.state = storeReducer(doc.state,
        { type: 'BILLING', action: { kind: 'room-charge', orderId: id, stayId: `stay-${room}` } });
    }
  });
  for (const [identity, id] of [[food, 'coffee-order-fnb'], [housekeeping, 'towel-order-housekeeping']]) {
    for (const kind of ['claim', 'prepare', 'prepared', 'handoff']) {
      const response = await post({ op: 'worker-request', requestId: crypto.randomUUID(), action: { kind, type: 'order', id } }, identity);
      expect((await response.json()).applied).toBe(true);
    }
  }
  const before = await withDatabase(doc => doc.state.orders.map(order => order.serviceTask), false);
  vi.stubEnv('PAL_DB_PATH', join(mkdtempSync(join(tmpdir(), 'mehmaan-reopen-')), 'temporary.sqlite'));
  fileDatabase();
  vi.stubEnv('PAL_DB_PATH', dbPath);
  expect(await withDatabase(doc => doc.state.orders.map(order => order.serviceTask), false)).toEqual(before);
  const request = new Request(endpoint, { headers: { host: 'localhost', authorization: 'Bearer ' + token } });
  await Promise.all([['robot_1', '104'], ['robot_2', '206']].map(async ([robotId, room]) => {
    const response = await bridgeTick(request, { robotId, automatic: true, boot: 'a'.repeat(32), sample: 1, sim_s: 1,
      routes: [room], pickups: ['loading', 'housekeeping'], mission: '', phase: 'DOCKED', step: 'idle',
      ready: true, fresh: true, handoff: false, lid: 0, battery: 100, facts: {} });
    expect(response.status).toBe(200);
  }));
  const orders = await withDatabase(doc => doc.state.orders, false);
  expect(orders.find(order => order.id === 'coffee-order-fnb')?.assignment?.robotId).toBe('robot_1');
  expect(orders.find(order => order.id === 'towel-order-housekeeping')?.assignment?.robotId).toBe('robot_2');
});
