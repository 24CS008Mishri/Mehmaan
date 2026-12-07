import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { GET, POST } from '../../app/api/pal/route';
import { createDemoState, restoreOrders } from '../operations';
import { applyTurn } from './conversation';
import { withDatabase, type Conversation } from './database';
import { chargeForOrder } from '../billing';
import { createTavusClient } from './provider';
import { dailyJoinDiagnostic, joinDailyRoom } from '../../front-desk/daily-join';
import { voiceLocales, speechVoice } from '../voice/languages';
import { endOfTurnDelay } from '../../front-desk/turn-end';
import { guestDialogue } from './guest-dialogue';
import { Engine, type Sim } from '../../workflows/robotics/delivery-controller';

const url = 'http://localhost:3001/api/pal';
function setup(mode = 'demo') {
  vi.stubEnv('RESEND_API_KEY', '');
  vi.stubEnv('PAL_EMAIL_FROM', '');
  vi.stubEnv('PAL_ACCESS_MODE', 'demo');
  vi.stubEnv('PAL_WORKER_ACCOUNTS', '');
  vi.stubEnv('PAL_DB_PATH', join(mkdtempSync(join(tmpdir(), 'mehmaan-pal-')), 'test.sqlite'));
  vi.stubEnv('PAL_DATABASE_URL', '');
  vi.stubEnv('PAL_GUEST_APP_URL', '');
  vi.stubEnv('VERCEL', '');
  vi.stubEnv('PAL_MODE', mode);
  vi.stubEnv('TAVUS_GUEST_API_KEY', 'sentinel-guest');
  vi.stubEnv('TAVUS_STAFF_API_KEY', 'sentinel-staff');
  vi.stubEnv('TAVUS_GUEST_PAL_ID', 'guest-echo');
  vi.stubEnv('TAVUS_STAFF_PAL_ID', 'staff-echo');
  vi.stubEnv('GROQ_API_KEY', '');
}
const post = (body: object, cookie = '') => POST(new Request(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body),
}));
const get = (cookie: string) => GET(new Request(url, { headers: { Cookie: cookie } }));
function localPost(body: object, cookie = '', headers?: HeadersInit) {
  const options = new Headers(headers);
  options.set('Content-Type', 'application/json');
  options.set('Cookie', cookie);
  if (!options.has('Host')) options.set('Host', '127.0.0.1:3001');
  return POST(new Request('http://127.0.0.1:3001/api/pal', {
    method: 'POST', headers: options, body: JSON.stringify(body),
  }));
}
const responseCookie = (response: Response) => response.headers.get('Set-Cookie')!.split(';')[0];
// Business-rule fixtures can represent multiple authorized staff and guest identities in one hotel.
// The public isolation tests below use the real anonymous session and storage scope.
const { sharedFixture } = vi.hoisted(() => ({ sharedFixture: { enabled: true } }));
vi.mock('./database', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./database')>();
  return { ...actual, inDemo: (...args: Parameters<typeof actual.inDemo>) =>
    sharedFixture.enabled ? args[1]() : actual.inDemo(...args) };
});
async function login(role: 'guest' | 'staff', room = '1002') {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  await withDatabase((doc) => {
    doc.sessions[hash] = { actor: { id: randomUUID(), role, ...(role === 'guest' && { room, stayId: 'initial-' + room }) },
      expiresAt: Date.now() + 3600000, conversation: { receipts: [], turns: {} }, writes: {} };
  });
  return 'mehmaan_pal=' + token;
}
async function turn(cookie: string, turnId: string, transcript: string, locale = 'en-IN', video?: true) {
  const response = await post({ op: 'turn', turn: { turnId, locale, transcript }, video }, cookie);
  expect(response.status).toBe(200);
  return response.json();
}
afterEach(() => { sharedFixture.enabled = true; vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test('hotel guest codes isolate rooms and expire at checkout', async () => {
  setup();
  sharedFixture.enabled = false;
  const password = 'test-reception-secret-for-hotel-access';
  vi.stubEnv('PAL_ACCESS_MODE', 'hotel');
  vi.stubEnv('PAL_RECEPTION_PASSWORD', password);
  vi.stubEnv('PAL_GUEST_APP_URL', 'https://mehmaan-seven.vercel.app/');
  expect((await get('')).status).toBe(401);
  const reception = responseCookie(await post({ op: 'reception-login', password }));
  expect((await post({ op: 'add-room', room: '1003' }, reception)).status).toBe(200);
  expect((await post({ op: 'check-in', room: '1003' }, reception)).status).toBe(400);
  const loginRoom = async (room: string) => {
    const checkIn = await post({ op: 'check-in', room, email: `guest-${room}@example.com` }, reception);
    expect(checkIn.status).toBe(200);
    const invite = await checkIn.json();
    expect(invite).toMatchObject({ guestOrigin: 'https://mehmaan-seven.vercel.app', sharedDatabase: false });
    const { code } = invite;
    const cookie = responseCookie(await post({ op: 'guest-login', code }));
    expect((await post({ op: 'guest-login', code })).status).toBe(401);
    return cookie;
  };
  const guest1002 = await loginRoom('1002');
  const guest1003 = await loginRoom('1003');
  const first = (await (await get(guest1002)).json()).actor;
  const other = (await (await get(guest1003)).json()).actor;
  expect(first.room).toBe('1002');
  expect(other.room).toBe('1003');
  expect((await post({ op: 'local-role', role: 'staff' }, guest1003)).status).toBe(403);
  expect((await post({ op: 'add-room', room: '1004' }, guest1003)).status).toBe(403);

  const now = new Date().toISOString();
  const order = { id: 'order-room-1003', room: '1003', stayId: other.stayId,
    items: ['water-bottle'], total: 0, phase: 'QUEUED', eta: '?', createdAt: now };
  const manual = async (cookie: string, action: object) => (await post({ op: 'manual', requestId: randomUUID(), action }, cookie)).json();
  expect((await manual(reception, { type: 'INVENTORY', action: { kind: 'adjust', id: 'water-bottle',
    revision: 0, movement: { kind: 'receive', quantity: 2 }, at: now, source: 'Staff dashboard' } })).applied).toBe(true);
  expect((await manual(guest1002, { type: 'PLACE_ORDER', order })).applied).toBe(false);
  expect((await manual(guest1003, { type: 'PLACE_ORDER', order })).applied).toBe(true);
  const firstView = (await (await get(guest1002)).json()).state;
  expect(firstView.orders).toEqual([]);
  expect(firstView.billing.charges).toEqual({});
  expect(Object.keys(firstView.billing.stays)).toEqual(['1002']);
  expect(firstView.billing.stays['1002'].guestEmail).toBeUndefined();
  const otherView = (await (await get(guest1003)).json()).state;
  expect(otherView.billing.charges['charge-order-room-1003'].stayId).toBe(other.stayId);
  expect((await turn(guest1002, 'other-room', 'Show my bill for room 1003')).result.spoken).toMatch(/current stay/u);

  expect((await manual(guest1002, { type: 'ADD_ESCALATION', escalation: {
    room: '1002', originalText: 'The air conditioner is leaking.', englishTranslation: 'The air conditioner is leaking.',
    urgency: 'Normal', status: 'Open', createdAt: now,
  } })).applied).toBe(true);
  expect((await (await get(guest1003)).json()).state.escalations).toEqual([]);

  expect((await post({ op: 'close-stay', room: '1002', stayId: first.stayId }, reception)).status).toBe(200);
  const emailView = await (await get(reception)).json();
  expect(emailView.guestEmails).toContainEqual(expect.objectContaining({ kind: 'checkout', to: 'guest-1002@example.com', status: 'queued' }));
  expect((await get(guest1002)).status).toBe(401);
  const next = await loginRoom('1002');
  const nextView = await (await get(next)).json();
  expect(nextView.actor.stayId).not.toBe(first.stayId);
  expect(nextView.state.billing.charges).toEqual({});
  expect(nextView.state.escalations).toEqual([]);
  expect((await (await get(reception)).json()).state.escalations).toHaveLength(1);
});

test('Reception monitors the fleet while delivery and request actions stay unavailable', async () => {
  setup();
  const password = 'test-reception-secret-for-hotel-access';
  vi.stubEnv('PAL_ACCESS_MODE', 'hotel');
  vi.stubEnv('PAL_RECEPTION_PASSWORD', password);
  const reception = responseCookie(await post({ op: 'reception-login', password }));
  const snapshot = await withDatabase((doc) => {
    const actor = doc.sessions[createHash('sha256').update(reception.split('=')[1]).digest('hex')].actor;
    const createdAt = '2026-01-01T00:00:00.000Z';
    const base = { room: '2013', items: ['water-bottle'], total: 0, createdAt, eta: '?' };
    doc.state.orders = [
      { ...base, id: 'queued-order', phase: 'QUEUED' },
      { ...base, id: 'loading-order', phase: 'COLLECTING', assignment: {
        id: 'loading-mission', robotId: 'robot_1', phase: 'COLLECTING', binOpen: true, progress: 0, owner: actor.id,
      } },
    ];
    doc.state.escalations = [{ id: 'request-1', room: '2013', originalText: 'Please send towels.',
      englishTranslation: 'Please send towels.', urgency: 'Normal', status: 'Open', createdAt }];
    return doc.state.orders;
  });
  const actions = [
    { type: 'ASSIGN_ORDER', id: 'queued-order', missionId: 'new-mission', robotId: 'robot_2' },
    { type: 'CONFIRM_LOAD', id: 'loading-order', missionId: 'loading-mission' },
    { type: 'RELEASE_ORDER', id: 'loading-order', missionId: 'loading-mission' },
    { type: 'INTERRUPT_MISSION', id: 'loading-order', missionId: 'loading-mission' },
    { type: 'SYNC_MISSION', id: 'loading-order', missionId: 'loading-mission', robotId: 'robot_1',
      phase: 'COLLECTING', progress: 50, atDesk: false, binOpen: true },
    { type: 'CANCEL_ORDER', id: 'queued-order' },
    { type: 'UPDATE_ESCALATION', index: 0, changes: { status: 'Resolved' } },
  ];
  for (const action of actions) {
    const reply = await post({ op: 'manual', requestId: randomUUID(), action }, reception);
    expect(reply.status).toBe(200);
    expect(await reply.json()).toMatchObject({ applied: false });
  }
  const fleet = await turn(reception, 'fleet-status', 'What is the status of robot 1?');
  expect(fleet.result.spoken).toBe('Robot 1: Recovery needed · last status waiting for staff to load for room 2013.');
  for (const [id, transcript] of [
    ['assign', 'Assign the first order for room 2013 to robot 2.'],
    ['load', 'Confirm loading for room 2013.'],
    ['release', 'Release the order for room 2013.'],
    ['request', 'Resolve the request for room 2013.'],
  ]) {
    const { result } = await turn(reception, id, transcript);
    expect(result.spoken).toMatch(/workers handle/iu);
    expect(result.pending).toBeUndefined();
  }
  const view = await (await get(reception)).json();
  expect(await withDatabase((doc) => doc.state.orders, false)).toEqual(snapshot);
  expect(view.state.escalations[0].status).toBe('Open');
});

test('workers claim requests independently of Reception and receive no billing data', async () => {
  setup();
  const password = 'test-reception-secret-for-hotel-access';
  const workerPassword = 'test-worker-password-long-enough-for-hotel-access';
  const hash = createHash('sha256').update(workerPassword).digest('hex');
  vi.stubEnv('PAL_ACCESS_MODE', 'hotel');
  vi.stubEnv('PAL_RECEPTION_PASSWORD', password);
  vi.stubEnv('PAL_WORKER_ACCOUNTS', JSON.stringify({ alex: hash, robin: hash }));
  expect((await post({ op: 'worker-login', username: 'alex', password })).status).toBe(401);
  const loginWorker = async (username: string) => responseCookie(await post({ op: 'worker-login', username, password: workerPassword }));
  const alex = await loginWorker('Alex');
  const robin = await loginWorker('robin');
  const reception = responseCookie(await post({ op: 'reception-login', password }));
  const { code } = await (await post({ op: 'check-in', room: '1002', email: 'guest@example.com' }, reception)).json();
  const guest = responseCookie(await post({ op: 'guest-login', code }));
  const timestamp = new Date().toISOString();
  const manual = async (cookie: string, action: object) => (await post({ op: 'manual', requestId: randomUUID(), action }, cookie)).json();
  expect((await manual(reception, { type: 'INVENTORY', action: { kind: 'adjust', id: 'water-bottle', revision: 0,
    movement: { kind: 'receive', quantity: 2 }, at: timestamp, source: 'Staff dashboard' } })).applied).toBe(true);
  const { actor: { stayId } } = await (await get(guest)).json();
  const order = { id: 'worker-order', room: '1002', stayId, items: ['water-bottle'], total: 0, phase: 'QUEUED', eta: '?', createdAt: timestamp };
  expect((await manual(guest, { type: 'PLACE_ORDER', order })).applied).toBe(true);
  expect((await manual(guest, { type: 'ADD_ESCALATION', escalation: { room: '1002', originalText: 'Please fix the lamp.',
    englishTranslation: 'Please fix the lamp.', urgency: 'Normal', status: 'Open', createdAt: timestamp } })).applied).toBe(true);
  const view = await (await get(alex)).json();
  expect(view).toMatchObject({ actor: { role: 'worker', workerId: 'alex' }, state: { orders: [], escalations: [], stock: {} }, live: false });
  expect(view.state.billing).toBeUndefined();
  expect(view.state.inventory).toBeUndefined();
  const delivery = view.workerRequests.find(({ type }: { type: string }) => type === 'order');
  expect(delivery).toMatchObject({ room: '1002', items: [{ name: 'Water bottle', quantity: 1 }], status: 'On hold' });
  expect(delivery.stayId).toBeUndefined();
  expect(delivery.items[0].unitPaise).toBeUndefined();
  const service = view.workerRequests.find(({ type }: { type: string }) => type === 'service');

  const action = (kind: string, type: string, id: string, requestId = randomUUID(), completion?: { completed: boolean; note: string }) =>
    ({ op: 'worker-request', requestId, action: { kind, type, id, completion } });
  expect((await post(action('claim', 'service', service.id), reception)).status).toBe(403);
  expect((await post(action('claim', 'service', service.id), guest)).status).toBe(403);
  expect((await post({ op: 'add-room', room: '1003' }, alex)).status).toBe(403);
  const workerBill = await turn(alex, 'worker-bill', 'Show the bill for room 1002');
  expect(workerBill.result.spoken).toMatch(/^Reception handles billing/u);
  expect(workerBill.state.billing).toBeUndefined();
  expect((await manual(alex, { type: 'BILLING', action: { kind: 'room-charge', stayId, orderId: order.id } })).applied).toBe(false);
  expect((await (await post(action('claim', 'order', order.id), alex)).json()).applied).toBe(false);
  expect((await manual(guest, { type: 'BILLING', action: { kind: 'room-charge', stayId, orderId: order.id } })).applied).toBe(true);

  const claim = action('claim', 'order', order.id);
  const competing = action('claim', 'order', order.id);
  const results = await Promise.all([post(claim, alex), post(competing, robin)]);
  const views = await Promise.all(results.map((response) => response.json()));
  const applied = views.map(({ applied }) => applied);
  expect(applied.filter(Boolean)).toHaveLength(1);
  const [owner, other] = applied[0] ? [alex, robin] : [robin, alex];
  const conflict = applied[0] ? views[1] : views[0];
  expect(conflict.error).toContain('already been claimed by another worker');
  expect(conflict.workerRequests).toContainEqual(expect.objectContaining({ id: order.id, status: 'Claimed', claimedBy: applied[0] ? 'alex' : 'robin' }));
  expect(await (await post(applied[0] ? competing : claim, other)).json()).toMatchObject({ applied: false, error: conflict.error });
  expect((await (await post(action('release', 'order', order.id), other)).json()).applied).toBe(false);
  expect((await (await post(action('release', 'order', order.id), owner)).json()).applied).toBe(true);
  expect((await (await post(action('claim', 'service', service.id), alex)).json()).applied).toBe(true);
  const resolved = action('complete', 'service', service.id, randomUUID(), {
    completed: true, note: 'Repaired the air conditioner and verified it is cooling.',
  });
  expect((await (await post(resolved, robin)).json()).applied).toBe(false);
  expect((await post(resolved, guest)).status).toBe(403);
  expect((await (await post(action('complete', 'service', service.id), alex)).json()).applied).toBe(false);
  const planned = action('complete', 'service', service.id, randomUUID(), {
    completed: true, note: "I haven't repaired it yet. I'll fix it tomorrow.",
  });
  expect(await (await post(planned, alex)).json()).toMatchObject({
    applied: false, error: expect.stringContaining('still planned or incomplete'),
    workerRequests: expect.arrayContaining([expect.objectContaining({ id: service.id, status: 'Claimed' })]),
  });
  expect((await (await get(guest)).json()).state.escalations[0]).toMatchObject({ status: 'Open' });
  const closed = await (await post(resolved, alex)).json();
  expect(closed.workerRequests).toContainEqual(expect.objectContaining({ id: service.id, status: 'Completed', claimedBy: 'alex',
    resolution: expect.objectContaining({ note: resolved.action.completion!.note }) }));
  expect(await (await post(resolved, alex)).json()).toMatchObject({ applied: true, revision: closed.revision });
  expect((await (await post({ ...resolved, requestId: randomUUID() }, alex)).json()).applied).toBe(false);
  expect((await (await get(guest)).json()).state.escalations[0]).toMatchObject({ status: 'Resolved' });
  expect((await (await get(guest)).json()).state.escalations[0].claimedBy).toBeUndefined();
  expect((await (await get(guest)).json()).state.escalations[0].resolution).toBeUndefined();
  expect(await withDatabase((doc) => doc.state.escalations[0].resolution, false)).toMatchObject({
    note: resolved.action.completion!.note, resolvedBy: 'alex', resolvedAt: expect.stringMatching(/^\d{4}-/u),
  });

  expect((await (await post(action('claim', 'order', order.id), alex)).json()).applied).toBe(true);
  vi.stubEnv('PAL_WORKER_ACCOUNTS', JSON.stringify({ robin: hash }));
  expect((await get(alex)).status).toBe(401);
  expect((await (await post(action('claim', 'order', order.id), robin)).json()).applied).toBe(true);
});

test('hotel delivery reserves a ready robot and returns it only after the guest handover and parking', async () => {
  setup();
  const password = 'test-password-for-hotel-fleet-integration';
  const hash = createHash('sha256').update(password).digest('hex');
  vi.stubEnv('PAL_ACCESS_MODE', 'hotel');
  vi.stubEnv('PAL_RECEPTION_PASSWORD', password);
  vi.stubEnv('PAL_WORKER_ACCOUNTS', JSON.stringify({ alex: hash, robin: hash }));
  const reception = responseCookie(await post({ op: 'reception-login', password }));
  const alex = responseCookie(await post({ op: 'worker-login', username: 'alex', password }));
  const robin = responseCookie(await post({ op: 'worker-login', username: 'robin', password }));
  const alexTab = { 'X-Mehmaan-Fleet': randomUUID() };
  const robinTab = { 'X-Mehmaan-Fleet': randomUUID() };
  const workerTab = (body: object, account = alex, tab = alexTab) => localPost(body, account, tab);
  const manual = async (action: object, account?: string, tab?: HeadersInit) => (await localPost({
    op: 'manual', requestId: randomUUID(), action,
  }, account, tab)).json();
  const checkIn = async (room: string) => {
    const response = await post({ op: 'check-in', room, email: `guest-${room}@example.com` }, reception);
    expect(response.status).toBe(200);
    const { code } = await response.json();
    return responseCookie(await post({ op: 'guest-login', code }));
  };
  expect((await post({ op: 'add-room', room: '2013' }, reception)).status).toBe(200);
  const guest1002 = await checkIn('1002');
  const guest2013 = await checkIn('2013');
  await withDatabase((doc) => { doc.state.stock.towel = 4; });
  for (const [id, room, guest, worker] of [['first', '1002', guest1002, alex], ['second', '2013', guest2013, robin]]) {
    const { actor: { stayId } } = await (await get(guest)).json();
    expect((await manual({ type: 'PLACE_ORDER', order: { id, room, stayId, items: ['towel'],
      total: 0, phase: 'QUEUED', eta: '?', createdAt: new Date().toISOString() } }, guest)).applied).toBe(true);
    expect((await (await post({ op: 'worker-request', requestId: randomUUID(), action: { kind: 'claim', type: 'order', id } }, worker)).json()).applied)
      .toBe(true);
  }
  const assignment = { type: 'ASSIGN_ORDER', id: 'first', missionId: 'mission-one', robotId: 'robot_1' };
  expect((await manual(assignment, alex, alexTab)).applied).toBe(false);
  expect((await workerTab({ op: 'worker-fleet', ready: ['robot_1'] }, reception)).status).toBe(403);
  await workerTab({ op: 'worker-fleet', ready: ['robot_1'] });
  await workerTab({ op: 'worker-fleet', ready: ['robot_1'] }, robin, robinTab);
  expect((await (await get(reception)).json()).fleet[0]).toMatchObject({ available: true });
  expect((await turn(alex, 'worker-available', 'Which robots are available?')).result.spoken).toBe('Ready to assign: Robot 1.');
  expect((await turn(alex, 'worker-loading', 'What do I need to load for room 1002?')).result.spoken).toMatch(/Room 1002: 1 × Towel/u);
  expect((await turn(alex, 'worker-assign', 'Assign the order for room 1002 to Robot 1.')).result).toMatchObject({
    spoken: 'Use the Worker dashboard to claim requests, assign robots, and confirm loading.', receipts: [],
  });
  expect((await (await get(guest1002)).json()).state.orders[0].assignment).toBeUndefined();
  expect((await manual(assignment, alex, alexTab)).applied).toBe(true);
  expect((await manual({ ...assignment, id: 'second', missionId: 'mission-two' }, robin, robinTab)).applied).toBe(false);
  const pickup = { type: 'CONFIRM_HANDOVER', id: 'first', missionId: 'mission-one' };
  const load = { type: 'CONFIRM_LOAD', id: 'first', missionId: 'mission-one' };
  expect((await manual(load, alex, alexTab)).applied).toBe(false);
  const telemetry = (phase: string, details?: object) => ({ op: 'worker-fleet', action: {
    type: 'SYNC_MISSION', id: 'first', missionId: 'mission-one', robotId: 'robot_1', phase,
    binOpen: false, progress: 30, atDesk: false, ...details,
  } });
  await workerTab(telemetry('COLLECTING', { binOpen: true }), alex, { 'X-Mehmaan-Fleet': randomUUID() });
  expect((await manual(load, alex, alexTab)).applied).toBe(false);
  await workerTab(telemetry('COLLECTING', { binOpen: true }));
  const flag = async (kind: string) => (await (await post({ op: 'worker-request', requestId: randomUUID(),
    action: { kind, type: 'order', id: 'first' } }, alex)).json()).applied;
  expect(await flag('report-missing')).toBe(true);
  expect((await turn(alex, 'worker-attention', 'Which requests need attention?')).result.spoken).toMatch(/Room 1002: missing items/u);
  expect((await manual(load, alex, alexTab)).applied).toBe(false);
  expect(await flag('clear-issue')).toBe(true);
  expect((await manual(load, alex, alexTab)).applied).toBe(true);
  expect((await manual({ ...load, type: 'RELEASE_ORDER' }, alex, alexTab)).applied).toBe(false);
  await workerTab(telemetry('EN_ROUTE', { position: { x: 0.4, y: 0, yawDeg: 0 } }));
  const tracking = async () => (await (await get(guest1002)).json()).state.orders[0];
  expect(await tracking()).toMatchObject({ phase: 'EN_ROUTE', assignment: { position: { x: 0.4 } } });
  expect((await turn(alex, 'worker-tracking', 'Where is the delivery for room 1002?')).result.spoken).toBe('Room 1002, Robot 1: En route.');
  const otherRoom = await (await get(guest2013)).json();
  expect(otherRoom.fleet).toBeUndefined();
  expect(otherRoom.state.orders.map(({ id }: { id: string }) => id)).toEqual(['second']);
  await workerTab(telemetry('ARRIVED'));
  expect((await manual(pickup, guest1002)).applied).toBe(false);
  await workerTab(telemetry('ARRIVED', { binOpen: true }));
  expect((await manual(pickup, guest2013)).applied).toBe(false);
  await workerTab(telemetry('RETURNING', { collected: true }));
  expect((await tracking()).phase).toBe('ARRIVED');
  expect((await manual(pickup, guest1002)).applied).toBe(true);
  expect((await tracking()).assignment.handedOverBy).toBe('confirmed');
  await workerTab(telemetry('RETURNING', { collected: true }));
  expect((await (await get(reception)).json()).fleet[0]).toMatchObject({ available: false, label: 'Returning to desk' });
  await workerTab(telemetry('DONE', { collected: true, atDesk: true, progress: 100 }));
  expect(await tracking()).toMatchObject({ phase: 'DONE', collected: true });
  expect((await (await get(reception)).json()).fleet[0]).toMatchObject({ available: true });

  const second = { ...assignment, id: 'second', missionId: 'mission-two' };
  expect((await manual(second, robin, robinTab)).applied).toBe(true);
  const { actor: { id: robinSession } } = await (await get(robin)).json();
  await withDatabase((doc) => {
    for (const lease of Object.values(doc.fleetLeases ?? {})) {
      if (lease.sessionId === robinSession) lease.expiresAt = 0;
    }
  });
  expect((await (await get(reception)).json()).fleet[0].label).toMatch(/recovery needed/iu);
  await workerTab({ op: 'worker-fleet', ready: ['robot_1'] }, robin, robinTab);
  expect((await (await get(reception)).json()).fleet[0].label).toMatch(/recovery needed/iu);
  expect((await manual({ type: 'RECOVER_ORDER', id: 'second', missionId: 'mission-two', delivered: true }, alex, alexTab)).applied).toBe(false);
  expect((await manual({ type: 'RECOVER_ORDER', id: 'second', missionId: 'mission-two' }, alex, alexTab)).applied).toBe(true);
  expect((await manual({ ...second, missionId: 'mission-three' }, robin, robinTab)).applied).toBe(true);
  expect((await manual({ type: 'INTERRUPT_MISSION', id: 'second', missionId: 'mission-three' }, robin, robinTab)).applied).toBe(true);
  expect((await (await get(guest2013)).json()).state.orders[0]).toMatchObject({
    phase: 'COLLECTING', assignment: { id: 'mission-three', interrupted: true },
  });
  const { actor: { stayId } } = await (await get(guest2013)).json();
  expect((await post({ op: 'close-stay', room: '2013', stayId }, reception)).status).toBe(200);
  expect((await get(guest2013)).status).toBe(401);
  expect((await post({ op: 'check-in', room: '2013', email: 'new-guest@example.com' }, reception)).status).toBe(409);
  expect((await (await get(reception)).json()).fleet[0].label).toMatch(/recovery needed/iu);
  expect((await manual({ type: 'RECOVER_ORDER', id: 'second', missionId: 'mission-two' }, alex, alexTab)).applied).toBe(false);
  expect((await manual({ type: 'RECOVER_ORDER', id: 'second', missionId: 'mission-three' }, alex, alexTab)).applied).toBe(true);
  expect((await (await get(await checkIn('2013'))).json()).state.orders).toEqual([]);
});

test('the hotel simulator waits for handover instead of collecting after the demo timeout', () => {
  const sim: Sim = { pose: () => ({ x: 1, y: 0, yaw: 0 }), drive: vi.fn(), stopBase: vi.fn(),
    openDoor: vi.fn(), closeDoor: vi.fn(), doorFraction: () => 1, hasRoomDoor: () => true,
    setRoomDoor: vi.fn(), roomDoorFraction: () => 1, setCamera: vi.fn() };
  const engine = new Engine(sim, { '1002': [[0, 0], [1, 0]] });
  engine.handle({ cmd: 'dispatch', task_id: 'delivery', room: '1002', require_handover: true }, 0);
  const task = engine.tasks.delivery;
  Object.assign(task, { phase: 'ARRIVED', _arr: 'cargo_open', _arrT: 0 });
  engine.advance(task, 100, false);
  expect(task.collected).toBeUndefined();
  engine.advance(task, 101, true);
  expect(task.collected).toBe(true);
});

test('the screenshot dispatch command quotes and assigns room 1002’s first waiting order once', async () => {
  setup();
  const staff = await login('staff');
  const preview = await turn(staff, 'dispatch-screenshot', 'Assign first order to the robot one of room 1002.');
  expect(preview.result.spoken).toBe('Assign room 1002’s first waiting order to Robot 1?');
  expect(preview.result.detail).toContain('Chai');
  const assigned = await turn(staff, 'dispatch-confirm', 'Yes');
  expect(assigned.result.spoken).toBe('Assigned to Robot 1. Ready for loading.');
  expect(assigned.state.orders.find((order: { id: string }) => order.id === 'demo-order-1').assignment)
    .toMatchObject({ robotId: 'robot_1', phase: 'COLLECTING' });
  expect((await turn(staff, 'dispatch-confirm-again', 'Yes')).result).toEqual(assigned.result);
});

async function seedDispatchQueue() {
  await withDatabase((doc) => {
    const order = doc.state.orders.find(({ id }) => id === 'demo-order-1')!;
    doc.state.orders = [
      { ...order, id: 'demo-order-20', room: '2013', createdAt: '2025-01-01T00:00:00Z' },
      { ...order, id: 'demo-order-21', createdAt: '2025-01-02T00:00:00Z' },
      { ...order, id: 'demo-order-32' },
      { ...order, id: 'demo-order-31' },
    ];
    doc.state.billing = { stays: {}, attempts: {}, charges: { 'charge-demo-order-21': {
      id: 'charge-demo-order-21', orderId: 'demo-order-21', stayId: 'initial-1002',
      amountPaise: 4500, lines: [], status: 'choice', createdAt: '2025-01-02T00:00:00Z',
    } } };
    expect(chargeForOrder(doc.state.billing, 'demo-order-21')?.status).toBe('choice');
  });
}

test.each([
  ['Assign first order to the robot one of room 1002.', 'en-IN', 'Yes', 'demo-order-31', 'robot_1'],
  ['Room 1002 ka pehla order robot ek ko assign karo.', 'hi-IN-x-hinglish', 'हाँ', 'demo-order-31', 'robot_1'],
  ['રૂમ 1002નો પહેલો ઓર્ડર રોબોટ એકને આપો.', 'gu-IN', 'હા', 'demo-order-31', 'robot_1'],
  ['कमरा 1002 का पहला ऑर्डर रोबोट एक को सौंप दो।', 'hi-IN', 'हाँ', 'demo-order-31', 'robot_1'],
  ['Give robot two the second waiting order for room one zero zero two.', 'en-IN', 'Yes', 'demo-order-32', 'robot_2'],
  ['Could Robot 1 take the oldest order for room 1002?', 'en-IN', 'Yes. Yes.', 'demo-order-31', 'robot_1'],
  ['Put the next delivery for room 1002 on bot number two.', 'en-IN', 'Go ahead.', 'demo-order-31', 'robot_2'],
  ['Have the newest waiting order for room 1002 handled by Robot One.', 'en-IN', 'Yes please.', 'demo-order-32', 'robot_1'],
  ['Robot two should take room 1002’s 2nd queued order.', 'en-IN', 'Okay, go ahead.', 'demo-order-32', 'robot_2'],
  ['Room 1002 ka next order bot do ko de do.', 'hi-IN-x-hinglish', 'Haan, haan.', 'demo-order-31', 'robot_2'],
  ['For room 1002, please route the earliest queued delivery to robot no. 2.', 'en-IN', 'Okay, do it.', 'demo-order-31', 'robot_2'],
  ['Have robot 1 handle order demo-order-32.', 'en-IN', 'Yes confirm.', 'demo-order-32', 'robot_1'],
  ['Could the second robot deliver the first order for room 1002?', 'en-IN', 'Yes.', 'demo-order-31', 'robot_2'],
  ['1002 room ka pehla order bot ek ko de do.', 'hi-IN-x-hinglish', 'Haan.', 'demo-order-31', 'robot_1'],
  ['Assign 1st order queue to the robot 1 and deliver that.', 'en-IN', 'Yes. Yes.', 'demo-order-20', 'robot_1'],
])('POST /api/pal resolves %s after filtering and stable sorting', async (text, locale, yes, orderId, robotId) => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  vi.stubEnv('GROQ_API_KEY', 'dispatch-sentinel');
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  const preview = await turn(staff, 'dispatch-preview', text, locale);
  expect(preview.result.status).toBe('pending');
  expect(preview.result.detail).toContain(orderId);
  expect(preview.state.orders.every(({ assignment }: { assignment?: unknown }) => !assignment)).toBe(true);
  const result = await turn(staff, 'dispatch-yes', yes, locale);
  expect(result.result.receipts).toMatchObject([{ reference: orderId, tab: 'fleet', title: 'Robot assigned' }]);
  expect(result.state.orders.find(({ id }: { id: string }) => id === orderId).assignment).toMatchObject({ phase: 'COLLECTING', robotId });
  expect(result.state.orders.filter(({ assignment }: { assignment?: unknown }) => assignment)).toHaveLength(1);
  expect(network).not.toHaveBeenCalled();
});

test('staff can ask about current orders, refer to that order, then supply a robot and repeat yes', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  const listed = await turn(staff, 'list-current', 'What is the current orders for room 2013?');
  expect(listed.result.link.tab).toBe('queue');
  expect(listed.result.spoken).toBe('1 waiting order. Room 2013.');
  const followup = await turn(staff, 'handle-that', 'Can you handle that order?');
  expect(followup.result.detail).toContain('demo-order-20');
  expect(followup.result.spoken).toContain('Which available robot');
  const proposed = await turn(staff, 'robot', 'Robot number two');
  expect(proposed.result.detail).toContain('demo-order-20');
  const confirmed = await turn(staff, 'repeat-yes', 'Yes. Yes.');
  expect(confirmed.result.spoken).toBe('Assigned to Robot 2. Ready for loading.');
  expect(confirmed.state.orders.filter(({ assignment }: { assignment?: unknown }) => assignment)).toHaveLength(1);
});

test('clarifies conflicting targets and rejects bulk actions, questions and refusals as assignments', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  for (const [index, [input, reply]] of [
    ['Assign the first order for room 1002 to Robot 1 or Robot 2.', 'Which available robot'],
    ['Assign the first or second order for room 1002 to robot one.', 'Which waiting order'],
    ['Send the first order for room 1002 or room 2013 using Robot 1.', 'Which room should I use?'],
    ['Assign demo-order-31 and demo-order-32 to Robot 1.', 'Which single order reference'],
    ['Assign all waiting orders to Robot 1.', 'Which single order should I assign first?'],
    ['What if Robot 1 takes the first order for room 1002?', '2 waiting orders.'],
    ['Do not assign the first order for room 1002 to Robot 1.', 'I’ll leave the assignment unchanged.'],
  ].entries()) {
    const response = await turn(staff, `ambiguous-${index}`, input);
    expect(response.result.pending).toBeUndefined();
    expect(response.result.spoken).toContain(reply);
    expect(response.state.orders.every(({ assignment }: { assignment?: unknown }) => !assignment)).toBe(true);
  }
});

test('retains the robot during an ordinal correction and cancels when staff declines', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  await turn(staff, 'first-order', 'Please give robot two the first order for room 1002.');
  const second = await turn(staff, 'second-order', 'Actually, the second one.');
  expect(second.result.detail).toContain('demo-order-32');
  expect(second.result.detail).toContain('Robot 2');
  const declined = await turn(staff, 'decline-order', 'Do not assign that order.');
  expect(declined.result.pending).toBeUndefined();
  const yes = await turn(staff, 'yes-after-decline', 'Yes. Yes.');
  expect(yes.result.spoken).toBe('There is nothing to confirm.');
  expect(yes.state.orders.every(({ assignment }: { assignment?: unknown }) => !assignment)).toBe(true);
});

test('that order refers to the listed order even if the queue changes before the follow-up', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  await turn(staff, 'list-queue-before-change', 'What is "Orders in Order Queue" for room 2013?');
  await withDatabase((doc) => {
    const order = doc.state.orders.find(({ id }) => id === 'demo-order-20')!;
    doc.state.orders = [...doc.state.orders.filter(({ id }) => id !== order.id), { ...order, id: 'demo-order-40' }];
  });
  const response = await turn(staff, 'handle-stale-order', 'Can you handle that order with Robot 1?');
  expect(response.result.spoken).toBe('That order is no longer waiting for dispatch.');
  expect(response.result.pending).toBeUndefined();
});

test('the optional model may recognize assignment intent but cannot invent or override its targets', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  vi.stubEnv('GROQ_API_KEY', 'dispatch-sentinel');
  const model = vi.fn()
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"intent":"assign","room":"1002","robot":1}' } }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"intent":"other"}' } }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"intent":"assign","room":"1002","robot":2}' } }] }));
  vi.stubGlobal('fetch', model);
  const phrase = 'I need Robot 2 on the first waiting order for room 1002.';
  expect((await turn(staff, 'model-wrong-target', phrase)).result.pending).toBeUndefined();
  expect((await turn(staff, 'model-other', phrase)).result.pending).toBeUndefined();
  const proposal = await turn(staff, 'model-assign', phrase);
  expect(proposal.result.detail).toContain('demo-order-31');
  expect(proposal.result.detail).toContain('Robot 2');
  expect(proposal.state.orders.every(({ assignment }: { assignment?: unknown }) => !assignment)).toBe(true);
  expect(model).toHaveBeenCalledTimes(3);
});

test('asks only for the missing target and retains the selected order while revising the robot', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  const multiple = await turn(staff, 'dispatch-which', 'Assign room 1002’s order to Robot 1.');
  expect(multiple.result.spoken).toMatch(/Which waiting order.*1\. Room 1002.*2\. Room 1002/u);
  const first = await turn(staff, 'dispatch-first', 'Number one, please.');
  expect(first.result.detail).toContain('demo-order-31');
  const revised = await turn(staff, 'dispatch-change', 'Actually, use robot two.');
  expect(revised.result.spoken).toBe('Assign this order for room 1002 to Robot 2?');
  expect(revised.result.detail).toContain('demo-order-31');
  const late = await post({ op: 'turn', turn: { turnId: 'stale-id', locale: 'en-IN', confirm: first.result.pending.id } }, staff);
  expect((await late.json()).result.spoken).toBe('That confirmation is no longer active.');
  const assigned = await turn(staff, 'revised-yes', 'Yes');
  expect(assigned.result.spoken).toBe('Assigned to Robot 2. Ready for loading.');
  const missing = await turn(staff, 'missing-robot', 'Assign room 1002’s order.');
  expect(missing.result.spoken).toBe('Which available robot should I use? Robot 1.');
  expect(missing.result.detail).toContain('demo-order-32');
  expect((await turn(staff, 'missing-now-known', 'Robot one')).result.detail).toContain('demo-order-32');
});

test('offers a free robot, explains an out-of-range ordinal, and rejects stale eligibility', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  await post({ op: 'manual', requestId: 'busy', action: {
    type: 'ASSIGN_ORDER', id: 'demo-order-20', robotId: 'robot_1', missionId: 'busy-mission',
  } }, staff);
  const busy = await turn(staff, 'dispatch-busy', 'Assign first order to robot one for room 1002');
  expect(busy.result.spoken).toBe('Robot 1 is busy. Use Robot 2 for this order?');
  expect(busy.result.detail).toContain('demo-order-31');
  await post({ op: 'manual', requestId: 'cancel', action: { type: 'CANCEL_ORDER', id: 'demo-order-31' } }, staff);
  const late = await turn(staff, 'dispatch-late', 'Yes');
  expect(late.result.spoken).toBe('That order is no longer waiting for dispatch.');
  expect(late.state.orders.find(({ id }: { id: string }) => id === 'demo-order-32').assignment).toBeUndefined();
  expect((await turn(staff, 'dispatch-second', 'Assign the second waiting order for room 1002 to robot two')).result.spoken)
    .toBe('Room 1002 has one waiting order. Assign that one?');
  expect((await turn(staff, 'dispatch-empty', 'Assign room 3014’s first waiting order to robot two')).result.spoken)
    .toBe('Room 3014 has no orders waiting for dispatch.');
});

test('confirmation rejects a robot that became busy and never substitutes an alternative', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  await turn(staff, 'dispatch-before-busy', 'Assign first order to robot one for room 1002');
  await post({ op: 'manual', requestId: 'raced-robot', action: {
    type: 'ASSIGN_ORDER', id: 'demo-order-20', robotId: 'robot_1', missionId: 'raced-mission',
  } }, staff);
  const late = await turn(staff, 'dispatch-after-busy', 'Yes');
  expect(late.result.spoken).toBe('Robot 1 is now busy. Ask again to choose an available robot.');
  expect(late.state.orders.filter(({ assignment }: { assignment?: unknown }) => assignment)).toHaveLength(1);
});

test('a newly eligible earlier order does not change the order ID already in the preview', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  await turn(staff, 'before-reorder', 'Assign first order to robot one for room 1002');
  await withDatabase((doc) => {
    doc.state.billing!.charges['charge-demo-order-21'].status = 'room';
  });
  const confirmed = await turn(staff, 'after-reorder', 'Yes');
  expect(confirmed.result.receipts[0].reference).toBe('demo-order-31');
  expect(confirmed.state.orders.find(({ id }: { id: string }) => id === 'demo-order-21').assignment).toBeUndefined();
});

test('validates the optional dispatch hint without overriding the locally resolved room', async () => {
  setup();
  await seedDispatchQueue();
  const staff = await login('staff');
  vi.stubEnv('GROQ_API_KEY', 'dispatch-sentinel');
  const mock = vi.fn()
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"room":"2013","robot":2}' } }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"room":"1002","robot":2}' } }] }));
  vi.stubGlobal('fetch', mock);
  const text = 'Assign first order for room 1002 to robot numéro deux';
  const rejected = await turn(staff, 'dispatch-reject-hint', text);
  expect(rejected.result.spoken).toMatch(/^Which available robot/u);
  const resolved = await turn(staff, 'dispatch-valid-hint', text);
  expect(resolved.result.spoken).toBe('Assign room 1002’s first waiting order to Robot 2?');
  expect(resolved.result.detail).toContain('demo-order-31');
  expect(mock).toHaveBeenCalledTimes(2);
});

test('loopback role switching uses private sessions even in live mode and only ends the active role call', async () => {
  setup('live');
  const sent: string[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, options) => {
    const path = new URL(String(input)).pathname;
    sent.push(path + ' ' + new Headers(options?.headers).get('x-api-key'));
    if (path.startsWith('/v2/pals/')) return Response.json({ pipeline_mode: 'echo' });
    if (path.endsWith('/end')) return Response.json({});
    return Response.json({ conversation_id: 'fake-live', conversation_url: 'https://mock.daily.co/room', meeting_token: 'mock' });
  }));
  const guestRole = { op: 'local-role', role: 'guest' };
  const staffRole = { op: 'local-role', role: 'staff' };
  sharedFixture.enabled = false;
  expect((await localPost(staffRole)).status).toBe(401);
  const initial = await GET(new Request('https://demo.example/api/pal'));
  const guest = responseCookie(initial);
  expect(await initial.json()).toMatchObject({ actor: { room: '1002', stayId: 'initial-1002', role: 'guest' } });
  expect(initial.headers.get('Set-Cookie')).toContain('Secure');
  expect(sent).toEqual([]);
  const staffReply = await localPost(staffRole, guest);
  const staff = guest;
  const { actor } = await staffReply.json();
  expect((await localPost({ op: 'live-start', explicit: true }, staff)).status).toBe(200);
  const oldTurn = { op: 'turn', video: true, turn: { turnId: 'old-preview', locale: 'en-IN', transcript: 'Create burger price 50 quantity 50' } };
  const preview = await localPost(oldTurn, staff);
  expect((await preview.json()).result.status).toBe('pending');
  const back = await localPost(guestRole, staff, { 'X-Mehmaan-Actor': actor.id });
  const newGuest = guest;
  expect((await back.json()).last).toBeUndefined();
  const yes = { op: 'turn', turn: { turnId: 'new-role-yes', locale: 'en-IN', transcript: 'Yes' } };
  expect((await localPost(yes, newGuest, { 'X-Mehmaan-Actor': actor.id })).status).toBe(401);
  expect((await (await localPost(yes, newGuest)).json()).result.spoken).toBe('There is nothing to confirm.');
  expect(sent).toEqual([
    '/v2/pals/staff-echo sentinel-staff', '/v2/conversations sentinel-staff',
    '/v2/conversations/fake-live/send-app-message sentinel-staff', '/v2/conversations/fake-live/end sentinel-staff',
  ]);
});

test('the local simulator keeps its assigned mission across role changes with access limited to its own updates', async () => {
  setup();
  const fleet = { 'X-Mehmaan-Fleet': '520105e4-2517-44b5-95cd-6fa9cc43b6d1' };
  const guestRole = { op: 'local-role', role: 'guest' };
  sharedFixture.enabled = false;
  const guest = responseCookie(await GET(new Request(url)));
  expect((await localPost({ op: 'local-role', role: 'staff' }, guest)).status).toBe(200);
  const staff = guest;
  const task = { id: 'demo-order-1', missionId: 'keep-mission', robotId: 'robot_1' };
  const assign = { op: 'manual', requestId: 'assign', action: { type: 'ASSIGN_ORDER', ...task } };
  expect((await (await localPost(assign, staff, fleet)).json()).applied).toBe(true);
  const sync = (payload: object, cookie: string, headers = fleet) => localPost({ op: 'local-fleet', action: {
    type: 'SYNC_MISSION', ...task, phase: 'COLLECTING', progress: 0, atDesk: false, binOpen: true, ...payload,
  } }, cookie, headers);
  await sync({}, staff);
  const load = { op: 'manual', requestId: 'load', action: { type: 'CONFIRM_LOAD', ...task } };
  expect((await (await localPost(load, staff, fleet)).json()).applied).toBe(true);
  const back = await localPost(guestRole, staff);
  const guestAgain = guest;
  expect((await back.json()).state.orders[0].assignment).toMatchObject({ id: task.missionId, loadConfirmed: true });
  const otherTab = { 'X-Mehmaan-Fleet': '2239d1a1-3539-45a4-8894-d6501eb52726' };
  expect(await (await localPost({ op: 'local-fleet' }, guestAgain, otherTab)).json()).toEqual({ missions: [] });
  await sync({ phase: 'EN_ROUTE', progress: 60 }, guestAgain, otherTab);
  await sync({ phase: 'EN_ROUTE', progress: 35, position: { x: 2, y: 1, yawDeg: 0 } }, guestAgain);
  await sync({ phase: 'DONE', progress: 100, atDesk: true, collected: true }, guestAgain);
  expect((await (await localPost({ op: 'local-fleet' }, guestAgain, fleet)).json()).missions[0])
    .toMatchObject({ id: task.id, phase: 'EN_ROUTE', assignment: { id: task.missionId } });
  const staffAgain = await localPost({ op: 'local-role', role: 'staff' }, guestAgain);
  expect((await staffAgain.json()).state.orders[0].assignment)
    .toMatchObject({ progress: 35, position: { x: 2, y: 1 }, id: task.missionId });
});

test('demo with sentinel credentials runs guest, staff, billing and retry with zero Tavus attempts', async () => {
  setup('invalid');
  const rejectNetwork = vi.fn(() => { throw new Error('Tests must not make external requests'); });
  vi.stubGlobal('fetch', rejectNetwork);
  const staff = await login('staff');
  const guest = await login('guest');
  const other = await login('guest', '2013');
  expect((await post({ op: 'live-start', explicit: true }, staff)).status).toBe(403);
  expect((await post({ op: 'live-end' }, guest)).status).toBe(200);
  const preview = await turn(staff, 't1', 'Add burger in stock with price 50 rupees and quantity 50');
  expect(preview.result.spoken).toBe('Create Burger, ₹50 each, 50 units. Confirm?');
  const created = await turn(staff, 't2', 'Yes');
  expect(created.result.spoken).toBe('Burger added.');
  expect((await turn(staff, 't2', 'Yes')).result).toEqual(created.result);
  expect((await turn(staff, 't3', 'Yes')).result).toEqual(created.result);
  const burger = created.result.receipts[0].itemId;
  expect(created.state.inventory.items[burger].quantity).toBe(50);

  const view = await (await get(guest)).json();
  expect(view.state.inventory.items[burger]).toMatchObject({ pricePaise: 5000, quantity: 99 });
  expect(view.state.inventory.activity).toEqual([]);
  expect(view.state.orders.every(({ room }: { room: string }) => room === '1002')).toBe(true);
  expect((await turn(guest, 'g1', 'Show my bill for room 2013')).result.spoken).toBe('I can only help with your current stay.');
  expect((await turn(guest, 'g2', 'Send two burgers')).result.spoken).toBe('2 × Burger, ₹100. Confirm?');
  const ordered = await turn(guest, 'g3', 'Yes');
  const ref = ordered.result.receipts[0].reference;
  expect(ordered.state.orders.find(({ id }: { id: string }) => id === ref).total).toBe(100);
  expect((await (await get(other)).json()).state.orders.some(({ id }: { id: string }) => id === ref)).toBe(false);
  expect((await turn(guest, 'g4', 'Add the order to my room bill')).result.spoken)
    .toBe('Added ₹100 to your room bill. Your outstanding balance is ₹100. Is there anything else I can help you with?');
  await turn(guest, 'g6', 'Pay cash at reception');
  await turn(guest, 'g7', 'Yes');
  await turn(staff, 't4', 'Confirm cash received for room 1002');
  const paid = await turn(staff, 't5', 'Yes');
  expect(paid.result.spoken).toBe('Cash receipt recorded.');
  expect((await turn(staff, 't5', 'Yes')).result).toEqual(paid.result);
  expect(Object.values(paid.state.billing.attempts).filter((attempt) =>
    (attempt as { status: string }).status === 'paid')).toHaveLength(1);
  expect(paid.state.inventory.items[burger].quantity).toBe(48);
  expect((await turn(guest, 'g8', 'Show my room bill')).result.spoken).toBe('Your room balance is ₹0.');
  await turn(guest, 'g9', 'Send two towels and the AC is leaking');
  const mixed = await turn(guest, 'g10', 'Yes');
  expect(mixed.result.receipts).toHaveLength(2);
  expect(mixed.state.escalations[0]).toMatchObject({ originalText: 'the AC is leaking', room: '1002' });
  expect((await post({ op: 'manual', requestId: 'bad', action: { type: 'RECOVER_ORDER', id: 'demo-order-2' } }, guest)).status).toBe(200);
  expect(rejectNetwork).not.toHaveBeenCalled();
});

test('fixed ID and clock give the same proposal and writes through demo and mocked live Echo', async () => {
  setup('live');
  const routed = vi.fn<typeof fetch>(async () => Response.json({}));
  const echo = createTavusClient('staff', routed);
  async function workflow(speak: (text: string) => Promise<void>) {
    let index = 0;
    const id = () => `fixed-${++index}`;
    const now = new Date('2026-11-29T12:00:00Z');
    const actor = { id: 'employee', role: 'staff' as const };
    const conversation: Conversation = { receipts: [], turns: {} };
    let state = restoreOrders(createDemoState());
    const replies = [];
    for (const transcript of ['Create Burger price fifty', 'Fifty', 'Actually make the price sixty', 'Yes', 'Yes']) {
      const next = applyTurn(state, actor, conversation, { turnId: id(), transcript, locale: 'en-IN' }, { id, now });
      state = next.state;
      replies.push(next.result);
      await speak(next.result.spoken);
    }
    return { state, replies };
  }
  const demo = await workflow(async () => undefined);
  const live = await workflow((text) => echo.speak('fake-call', text));
  expect(demo).toEqual(live);
  expect(demo.replies.map(({ spoken }) => spoken)).toEqual([
    'How many units?', 'Create Burger, ₹50 each, 50 units. Confirm?',
    'Create Burger, ₹60 each, 50 units. Confirm?', 'Burger added.', 'Burger added.',
  ]);
  expect(routed.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).properties.text))
    .toEqual(demo.replies.map(({ spoken }) => spoken));
});

test('guest welcome and payment follow-ups use the same authenticated turn in mocked Echo', async () => {
  setup('live');
  const spoken: string[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/v2/pals/guest-echo') return Response.json({ pipeline_mode: 'echo' });
    if (path === '/v2/conversations') return Response.json({
      conversation_id: 'fake-live', conversation_url: 'https://mock.daily.co/room', meeting_token: 'mock',
    });
    if (path === '/v2/conversations/fake-live/send-app-message') {
      spoken.push(JSON.parse(String(init?.body)).properties.text);
      return Response.json({});
    }
    throw new Error('Unexpected provider target');
  }));
  const guest = await login('guest');
  expect((await post({ op: 'live-start', explicit: true }, guest)).status).toBe(200);
  const welcome = async (turnId: string, video?: true) => (await (await post({
    op: 'turn', video, turn: { turnId, locale: 'gu-IN', welcome: true },
  }, guest)).json()).result.spoken;
  const greeting = 'નમસ્તે! હું વાણી છું. હું તમને કેવી રીતે મદદ કરી શકું?';
  expect(await welcome('welcome', true)).toBe(greeting);
  expect(await welcome('duplicate', true)).toBe('');
  await turn(guest, 'quote', 'Send two water bottles', 'gu-IN', true);
  const confirmed = await turn(guest, 'confirm', 'હા', 'gu-IN', true);
  const { orderId } = confirmed.result.paymentChoice;
  expect(await welcome('audio-resume')).toBe(confirmed.result.spoken);
  expect((await turn(guest, 'yes-only', 'હા', 'gu-IN', true)).result.spoken).toBe('ઓનલાઇન કે રૂમના બિલમાં?');
  const bill = await turn(guest, 'charge', 'રૂમના બિલમાં ઉમેરો', 'gu-IN', true);
  expect(chargeForOrder(bill.state.billing, orderId)?.status).toBe('room');
  expect(bill.state.orders.filter(({ id }: { id: string }) => id === orderId)).toHaveLength(1);
  expect(spoken).toEqual([greeting, 'બે પાણીની બોટલના કુલ ૪૦ રૂપિયા થશે. ઓર્ડર કરું?',
    confirmed.result.spoken, 'ઓનલાઇન કે રૂમના બિલમાં?', bill.result.spoken]);
});

test('fresh live calls use the selected language, greet once, and resume a pending guest quote', async () => {
  setup('live');
  const starts: Array<{ key: string | null; locale: string; dynamic: boolean }> = [];
  const echoed: Array<{ key: string | null; text: string }> = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const key = new Headers(init?.headers).get('x-api-key');
    if (path.startsWith('/v2/pals/')) return Response.json({ pipeline_mode: 'echo' });
    const payload = JSON.parse(String(init?.body));
    if (path === '/v2/conversations') {
      starts.push({ key, locale: payload.properties.languages[0], dynamic: payload.dynamic_greeting });
      return Response.json({ conversation_id: key, conversation_url: 'https://mock.daily.co/room', meeting_token: 'mock' });
    }
    if (path.endsWith('/send-app-message')) {
      echoed.push({ key, text: payload.properties.text });
      return Response.json({});
    }
    throw new Error('Unexpected provider target');
  }));
  const staff = await login('staff');
  const guest = await login('guest');
  const welcome = async (cookie: string, turnId: string, locale: string, video?: true) => (await (await post({
    op: 'turn', video, turn: { turnId, locale, welcome: true },
  }, cookie)).json()).result;
  expect((await welcome(staff, 'audio-maya', 'en-IN')).spoken).toBe('Hi, I’m MAYA. What can I help you with?');
  expect((await post({ op: 'live-start', explicit: true, locale: 'hi-IN' }, staff)).status).toBe(200);
  const maya = await welcome(staff, 'maya-live', 'hi-IN', true);
  expect(maya.spoken).toContain('मैं माया हूँ');
  expect(maya.spoken).toContain('मदद कर सकती हूँ');
  expect((await welcome(staff, 'maya-duplicate', 'hi-IN', true)).spoken).toBe('');
  const quote = await turn(guest, 'guest-quote', 'Send two water bottles', 'gu-IN');
  expect((await post({ op: 'live-start', explicit: true, locale: 'as-IN' }, guest)).status).toBe(422);
  expect((await post({ op: 'live-start', explicit: true, locale: 'gu-IN' }, guest)).status).toBe(200);
  const resume = await welcome(guest, 'guest-resume', 'gu-IN', true);
  expect(resume.pending.id).toBe(quote.result.pending.id);
  expect(resume.spoken).toBe(quote.result.spoken);
  expect(starts).toEqual([
    { key: 'sentinel-staff', locale: 'hi', dynamic: false },
    { key: 'sentinel-guest', locale: 'gu', dynamic: false },
  ]);
  expect(echoed).toEqual([{ key: 'sentinel-staff', text: maya.spoken }, { key: 'sentinel-guest', text: quote.result.spoken }]);
});

test.each(['guest', 'staff'] as const)('simulated %s quota failure does not block the other PAL', async (failed) => {
  setup('live');
  const sent: string[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    const credential = new Headers(init?.headers).get('x-api-key');
    sent.push(credential ?? '');
    if (String(url).includes('/pals/')) return Response.json({ pipeline_mode: 'echo' });
    if (credential === `sentinel-${failed}`) return Response.json({}, { status: 429 });
    return Response.json({ conversation_id: 'mock-conversation', conversation_url: 'https://mock.daily.co/room', meeting_token: 'mock' });
  }));
  const guest = await login('guest');
  const staff = await login('staff');
  const failure = await post({ op: 'live-start', explicit: true }, failed === 'staff' ? staff : guest);
  expect(failure.status).toBe(502);
  expect(await failure.json()).toMatchObject({ diagnostic: { stage: 'tavus-session-creation', status: 429 } });
  expect((await post({ op: 'live-start', explicit: true }, failed === 'staff' ? guest : staff)).status).toBe(200);
  expect(sent).toContain('sentinel-staff');
  expect(sent).toContain('sentinel-guest');
  expect((await turn(failed === 'staff' ? staff : guest, 't1', failed === 'staff' ? 'Which items are running low?' : 'Show my bill')).result.spoken).toBeTruthy();
});

test('live startup separates missing app authorization from Tavus lookup failure without exposing provider details', async () => {
  setup('live');
  const provider = vi.fn<typeof fetch>(async () => Response.json({ detail: 'private mock key or join URL' }, { status: 401 }));
  vi.stubGlobal('fetch', provider);
  const start = { op: 'live-start', explicit: true };
  const unauthorized = await post(start);
  expect(unauthorized.status).toBe(401);
  expect(await unauthorized.json()).toMatchObject({ diagnostic: { stage: 'app-authorization', status: 401 } });
  expect(provider).not.toHaveBeenCalled();
  const guest = await login('guest');
  const lookup = await post(start, guest);
  const failure = await lookup.json();
  expect(failure).toMatchObject({ diagnostic: { stage: 'tavus-pal-lookup', status: 401 } });
  expect(JSON.stringify(failure)).not.toContain('private mock key or join URL');
  expect(String(provider.mock.calls[0][0])).toMatch(/\/pals\/guest-echo$/);
  expect(new Headers(provider.mock.calls[0][1]?.headers).get('x-api-key')).toBe('sentinel-guest');
  expect(provider).toHaveBeenCalledTimes(1);
});

test('separates the private Daily token, preserves the room on cleanup failure and reuses no ended room', async () => {
  setup('live');
  let endCount = 0;
  const provider = vi.fn<typeof fetch>(async (resource, options) => {
    const path = new URL(String(resource)).pathname;
    if (path.includes('/pals/')) return Response.json({ pipeline_mode: 'echo' });
    if (path.endsWith('/end')) return Response.json({}, { status: ++endCount === 1 ? 503 : 200 });
    expect(new Headers(options?.headers).get('x-api-key')).toBe('sentinel-guest');
    expect(JSON.parse(String(options?.body))).toMatchObject({ pal_id: 'guest-echo', require_auth: true, max_participants: 2 });
    return Response.json({ conversation_id: 'mock', room_url: 'https://maker.tavus.io/room/mock',
      conversation_url: 'https://mock.daily.co/room?t=strip-this', meeting_token: 'mock-daily-token' });
  });
  vi.stubGlobal('fetch', provider);
  const guest = await login('guest');
  const start = { op: 'live-start', explicit: true };
  const starting = await post(start, guest);
  expect(starting.status).toBe(200);
  const { room } = await starting.json();
  const daily = { join: vi.fn().mockResolvedValueOnce({ local: { joined: true } })
    .mockRejectedValueOnce({ statusCode: 403, errorMsg: 'A private URL or token could appear here' }) };
  expect(await joinDailyRoom(daily, room)).toEqual({ local: { joined: true } });
  expect(daily.join).toHaveBeenCalledWith({
    url: 'https://mock.daily.co/room', token: 'mock-daily-token', startAudioOff: true, startVideoOff: true,
  });
  const browserFailure = await joinDailyRoom(daily, room).catch(dailyJoinDiagnostic);
  expect(browserFailure).toMatchObject({ stage: 'browser-join', status: 403 });
  expect(JSON.stringify(browserFailure)).not.toContain('A private URL');
  const end = { op: 'live-end' };
  const cleanupFailure = await post(end, guest);
  expect(await cleanupFailure.json()).toMatchObject({ diagnostic: { stage: 'room-cleanup', status: 503 }, cleanupRequired: true });
  expect((await post(start, guest)).status).toBe(409);
  expect(await (await post(end, guest)).json()).toEqual({ ended: true });
  const cooldown = await post(start, guest);
  expect(cooldown.status).toBe(429);
  expect(await cooldown.json()).toMatchObject({ diagnostic: { stage: 'app-authorization', status: 429 } });
  expect(provider.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
    '/v2/pals/guest-echo', '/v2/conversations', '/v2/conversations/mock/end', '/v2/conversations/mock/end',
  ]);
});

test('ends a Tavus room that returns a conversation ID without a usable token or SDK URL', async () => {
  setup('live');
  const provider = vi.fn<typeof fetch>(async (resource) => {
    const path = new URL(String(resource)).pathname;
    if (path.includes('/pals/')) return Response.json({ pipeline_mode: 'echo' });
    if (path.endsWith('/end')) return Response.json({});
    return Response.json({ conversation_id: 'malformed-mock', conversation_url: 'https://private.example/not-a-daily-room' });
  });
  vi.stubGlobal('fetch', provider);
  const guest = await login('guest');
  const response = await post({ op: 'live-start', explicit: true }, guest);
  expect(response.status).toBe(502);
  const failure = await response.json();
  expect(failure).toMatchObject({ diagnostic: { stage: 'tavus-session-creation', status: 200 }, cleanupRequired: false });
  expect(JSON.stringify(failure)).not.toContain('private.example');
  expect(String(provider.mock.calls.at(-1)?.[0])).toMatch(/\/conversations\/malformed-mock\/end$/);
});

test('Groq failures fall back and a failed Echo cannot roll back a committed turn', async () => {
  setup('live');
  vi.stubEnv('GROQ_API_KEY', 'sentinel-groq');
  vi.stubEnv('TAVUS_GUEST_API_KEY', '');
  const fetcher = vi.fn<typeof fetch>(async (path) => {
    const address = String(path);
    if (address.includes('groq.com') || address.endsWith('send-app-message')) return Response.json({}, { status: 502 });
    if (address.includes('/pals/')) return Response.json({ pipeline_mode: 'echo' });
    return Response.json({ conversation_id: 'mock', conversation_url: 'https://mock.daily.co/room', meeting_token: 'mock' });
  });
  vi.stubGlobal('fetch', fetcher);
  const staff = await login('staff');
  const guest = await login('guest');
  expect((await post({ op: 'live-start', explicit: true }, guest)).status).toBe(409);
  expect((await turn(staff, 'unknown', 'Tell me about astronomy')).result.spoken).toMatch(/hotel stock/);
  expect(fetcher.mock.calls.some(([path]) => String(path).includes('groq.com'))).toBe(true);
  expect((await post({ op: 'live-start', explicit: true }, staff)).status).toBe(200);
  await turn(staff, 'preview', 'Create burger price 50 quantity 50');
  const committed = await turn(staff, 'confirm', 'Yes', 'en-IN', true);
  expect(committed.videoFailed).toBe(true);
  expect(committed.result.spoken).toBe('Burger added.');
  expect((await turn(staff, 'confirm', 'Yes')).result).toEqual(committed.result);
  expect(Object.values((await (await get(staff)).json()).state.inventory.items).filter((item) =>
    (item as { englishName: string }).englishName === 'Burger')).toHaveLength(1);
});

test('Gujarati voice continues a failed video preview and commits the real order once without Echo', async () => {
  setup('live');
  const sent = vi.fn<typeof fetch>(async (path) => {
    const address = String(path);
    if (address.endsWith('send-app-message')) return Response.json({}, { status: 502 });
    if (address.includes('/pals/')) return Response.json({ pipeline_mode: 'echo' });
    return Response.json({ conversation_id: 'mock', conversation_url: 'https://mock.daily.co/room', meeting_token: 'mock' });
  });
  vi.stubGlobal('fetch', sent);
  const guest = await login('guest');
  expect((await post({ op: 'live-start', explicit: true }, guest)).status).toBe(200);
  const quote = await turn(guest, 'water-quote', 'મારે બે પાણીની બોટલ જોઈએ છે.', 'gu-IN', true);
  expect(quote.videoFailed).toBe(true);
  expect(quote.result).toMatchObject({ spoken: 'બે પાણીની બોટલના કુલ ૪૦ રૂપિયા થશે. ઓર્ડર કરું?', speechLocale: 'gu-IN', status: 'pending' });
  sent.mockClear();
  const confirmed = await turn(guest, 'water-yes', 'હા.', 'gu-IN');
  expect(confirmed.result.spoken).toBe('૪૦ રૂપિયા કેવી રીતે ચૂકવશો? ઓનલાઇન કે રૂમના બિલમાં?');
  const ref = confirmed.result.receipts[0].reference;
  expect(confirmed.state.orders.find((order: { id: string }) => order.id === ref))
    .toMatchObject({ room: '1002', total: 40, items: ['water-bottle', 'water-bottle'] });
  expect((await turn(guest, 'water-yes', 'હા.', 'gu-IN')).result).toEqual(confirmed.result);
  expect(sent).not.toHaveBeenCalled();
});

test('Hinglish mixed request records a separate order and complaint', async () => {
  setup();
  const guest = await login('guest');
  const preview = await turn(guest, 'mixed-quote', 'Do towels bhejo aur AC se paani tapak raha hai.', 'hi-IN-x-hinglish');
  expect(preview.result).toMatchObject({ speechLocale: 'hi-IN-x-hinglish', status: 'pending' });
  expect(preview.result.spoken).toMatch(/शिकायत/u);
  const committed = await turn(guest, 'mixed-yes', 'हाँ', 'hi-IN-x-hinglish');
  expect(committed.result.receipts.map((receipt: { title: string }) => receipt.title)).toEqual(['Order confirmed', 'Request filed']);
  expect(committed.state.escalations.at(-1).originalText).toContain('tapak raha hai');
});

test('repairs a contextual homophone, waits on implicit agreement and revises one pending order', async () => {
  setup();
  const guest = await login('guest');
  const quote = await turn(guest, 'repair1', 'I want to water bottle');
  expect(quote.result.spoken).toBe('Two water bottles, ₹40 total. Shall I place the order?');
  expect((await turn(guest, 'repair2', 'Not yet')).result.pending.id).toBe(quote.result.pending.id);
  const revised = await turn(guest, 'repair3', 'Yes, but make it three');
  expect(revised.result.spoken).toBe('3 × Water bottle, ₹60. Confirm?');
  expect(revised.result.pending.id).not.toBe(quote.result.pending.id);
  expect((await turn(guest, 'repair4', 'Yes')).result.receipts).toHaveLength(1);
  expect((await turn(guest, 'repair4', 'Yes')).result.receipts).toHaveLength(1);
  expect((await turn(guest, 'repair5', 'What did I just order?')).result.spoken).toContain('3 × Water bottle, ₹60.');
  expect((await turn(guest, 'repair6', 'Send water to my room')).result.spoken).toContain('1 × Water bottle');
  expect((await turn(guest, 'repair7', 'I want to cancel')).result.spoken).not.toContain('2 ×');
});

test.each(['Confirm it.', 'Yes, please confirm it.', 'Go ahead and place the order.'])('%s places the quoted water bottles once and starts payment choice', async (approval) => {
  setup();
  const guest = await login('guest');
  const quote = await turn(guest, 'bottles-quote', 'I want two water bottles');
  expect(quote.result.spoken).toBe('2 × Water bottle, ₹40. Confirm?');
  const confirmed = await turn(guest, 'bottles-confirm-it', approval);
  expect(confirmed.result.spoken).toBe('How would you like to pay the ₹40: online or on your room bill?');
  const { orderId } = confirmed.result.paymentChoice;
  expect(confirmed.result.receipts[0].reference).toBe(orderId);
  expect(confirmed.state.orders).toHaveLength(quote.state.orders.length + 1);
  const duplicate = await turn(guest, 'bottles-confirm-again', 'Confirm it.');
  expect(duplicate.result.spoken).toBe('Online or room bill?');
  expect(duplicate.state.orders).toEqual(confirmed.state.orders);
});

test('an unrecognized turn keeps the exact quote and declining it prevents a later approval', async () => {
  setup();
  const guest = await login('guest');
  const quote = await turn(guest, 'bottles-quote', 'I want two water bottles');
  const unclear = await turn(guest, 'bottles-unclear', 'Could you sort that out for me?');
  expect(unclear.result.pending.id).toBe(quote.result.pending.id);
  expect(unclear.state.orders).toEqual(quote.state.orders);
  const question = await turn(guest, 'bottles-balance', 'What is my room balance?');
  expect(question.result.pending.id).toBe(quote.result.pending.id);
  const declined = await turn(guest, 'bottles-decline', 'Do not confirm it.');
  expect(declined.result.status).toBe('cancelled');
  const late = await turn(guest, 'bottles-late-approval', 'Confirm it.');
  expect(late.result.spoken).toBe('There is nothing to confirm.');
  expect(late.state.orders).toEqual(quote.state.orders);
});

test('a guest can repeat a quote, pause payment and resume it with conversational wording', async () => {
  setup();
  const guest = await login('guest');
  const quote = await turn(guest, 'repeat-quote', 'Send two water bottles');
  const repeat = await turn(guest, 'repeat-request', 'Can you say that again?');
  expect(repeat.result).toMatchObject({ spoken: quote.result.spoken, pending: quote.result.pending, repeated: true });
  expect(repeat.state.orders).toEqual(quote.state.orders);
  const placed = await turn(guest, 'resume-confirm', 'Confirm it');
  const { orderId } = placed.result.paymentChoice;
  const paused = await turn(guest, 'pause-qr', 'Cancel payment');
  expect(paused.result.spoken).toContain('Your order is still saved.');
  expect(paused.state.billing.charges).toEqual(placed.state.billing.charges);
  const resumed = await turn(guest, 'resume-qr', 'What am I paying for?');
  expect(resumed.result.spoken).toContain('2 × Water bottle, ₹40.');
  expect(resumed.result.paymentChoice.orderId).toBe(orderId);
  const billed = await turn(guest, 'room-bill-by-voice', 'Could you put that on my room bill?');
  expect(billed.result.spoken).toContain('Added ₹40 to your room bill.');
  expect(chargeForOrder(billed.state.billing, orderId)?.status).toBe('room');
  const readBack = await turn(guest, 'repeat-balance', 'Repeat that');
  expect(readBack.result.spoken).toBe(billed.result.spoken);
  expect(readBack.state.billing).toEqual(billed.state.billing);
});

test.each([
  ['uh No, thank you.', 'en-IN'], ['Um, no, no, thank you very much.', 'en-IN'],
  ['Nope, I’m all set for now.', 'en-IN'], ['Thanks, that will be all for today.', 'en-IN'],
  ['Well, nothing more is needed.', 'en-IN'], ['I don’t need anything else today, thanks.', 'en-IN'],
  ['I’m okay, thanks for checking.', 'en-IN'], ['Maybe later, thank you.', 'en-IN'],
  ['That’s all I needed. Have a good day!', 'en-IN'], ['No gracias.', 'en-IN'],
  ['Nahi ji, bas itna hi, shukriya.', 'hi-IN-x-hinglish'], ['नहीं धन्यवाद, और कुछ नहीं चाहिए।', 'hi-IN'],
  ['ના, આભાર. બસ એટલું જ.', 'gu-IN'], ['હમણાં નહીં, આભાર.', 'gu-IN'],
])('guest wrap-up understands %s without sending known phrasing to Groq', async (transcript, locale) => {
  setup();
  const guest = await login('guest');
  await turn(guest, 'towel-quote', 'Send two towels');
  const finished = await turn(guest, 'towel-confirm', 'Confirm it');
  expect(finished.result.spoken).toContain('Is there anything else I can help you with?');
  vi.stubEnv('GROQ_API_KEY', 'wrap-sentinel');
  const provider = vi.fn();
  vi.stubGlobal('fetch', provider);
  const goodbye = await turn(guest, 'hesitant-no', transcript, locale);
  expect(goodbye.result).toMatchObject({ endConversation: true, speechLocale: locale });
  if (locale === 'en-IN') expect(goodbye.result.spoken).toBe('Thank you for reaching out. Have a good day!');
  expect(goodbye.state.orders).toEqual(finished.state.orders);
  expect(provider).not.toHaveBeenCalled();
});

test.each([
  'No thanks, but can you send one towel?',
  'No thanks could you send one towel',
  'Thanks, please send one towel.',
  'Uh, yes, do send one towel.',
])('a conversational prefix leaves the new request actionable: %s', async (transcript) => {
  setup();
  const guest = await login('guest');
  await turn(guest, 'initial-order', 'Send two towels');
  const initial = await turn(guest, 'initial-confirm', 'Confirm it');
  const after = await turn(guest, 'another-order', transcript);
  expect(after.result.spoken).toContain('1 × Towel');
  expect(after.result.endConversation).toBeUndefined();
  expect(after.result.status).toBe('pending');
  expect(after.state.orders).toEqual(initial.state.orders);
});

test('a delay stays open, a polite no declines a quote, and an explicit goodbye saves pending work', async () => {
  setup();
  const guest = await login('guest');
  const quoted = await turn(guest, 'quote-delay', 'Send two water bottles');
  const wait = await turn(guest, 'wait-now', 'Um, give me a minute, thanks.');
  expect(wait.result.pending.id).toBe(quoted.result.pending.id);
  expect(wait.result.endConversation).toBeUndefined();
  const decline = await turn(guest, 'decline-quote', 'Uh, no thank you.');
  expect(decline.result.status).toBe('cancelled');
  expect(decline.result.endConversation).toBeUndefined();
  expect(decline.state.orders).toEqual(quoted.state.orders);
  const another = await turn(guest, 'quote-leave', 'Send three water bottles');
  const end = await turn(guest, 'stop-listening', 'Thanks, you can stop listening now.');
  expect(end.result.endConversation).toBe(true);
  const { result } = await (await post({ op: 'turn', turn: { turnId: 'welcome-back', locale: 'en-IN', welcome: true } }, guest)).json();
  expect(result.pending.id).toBe(another.result.pending.id);
  expect(result.spoken).toContain('3 × Water bottle');
  expect(result.endConversation).toBeUndefined();
});

test('the offer stays active through a side question and the optional model can only end an idle wrap-up', async () => {
  setup();
  const guest = await login('guest');
  await turn(guest, 'quote-help', 'Send two towels');
  await turn(guest, 'confirm-help', 'Confirm it');
  await turn(guest, 'side-question', 'What is my room balance?');
  vi.stubEnv('GROQ_API_KEY', 'wrap-sentinel');
  const provider = vi.fn()
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"intent":"other"}' } }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"intent":"end","action":"commit"}' } }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"intent":"end"}' } }] }));
  vi.stubGlobal('fetch', provider);
  expect((await turn(guest, 'ambiguous-wrap', 'Hmm, interesting.')).result.endConversation).toBeUndefined();
  expect((await turn(guest, 'read-only-wrap', 'Can you tell me my room balance?')).result.endConversation).toBeUndefined();
  expect(provider).toHaveBeenCalledTimes(1);
  expect((await turn(guest, 'invalid-wrap', 'We can wrap up on your side.')).result.endConversation).toBeUndefined();
  expect((await turn(guest, 'valid-wrap', 'We can draw a line under this.')).result.endConversation).toBe(true);
  expect(provider).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(provider.mock.calls[0][1].body)).not.toContain('room balance');
});

test('hesitation, closing clauses and courtesy compose across variations', () => {
  for (const filler of ['', 'uh, ', 'umm… ', 'Well, uh, ']) {
    for (const close of ['no', 'nope', 'that’s all', 'I’m all set', 'nothing else', 'we are good']) {
      for (const ending of ['', ', thank you very much', ' for now, thanks']) {
        expect(['end', 'decline']).toContain(guestDialogue(filler + close + ending)?.kind);
      }
    }
  }
  for (const command of ['No hot water', 'No towels in my room', 'Do not cancel my order', 'Not yet', 'No, pay online instead']) {
    expect(['end', 'decline']).not.toContain(guestDialogue(command)?.kind);
  }
});

test('numbered payment choices stay bound to the listed orders, even if one is paid elsewhere', async () => {
  setup();
  const guest = await login('guest');
  await turn(guest, 'first-unpaid-quote', 'Send two water bottles');
  const first = (await turn(guest, 'first-unpaid-confirm', 'Confirm it')).result.paymentChoice.orderId;
  await turn(guest, 'second-unpaid-quote', 'Send three water bottles');
  const second = (await turn(guest, 'second-unpaid-confirm', 'Confirm it')).result.paymentChoice.orderId;
  const selectionGuest = await login('guest');
  const hindiList = await turn(selectionGuest, 'list-hindi', 'भुगतान जारी रखें', 'hi-IN');
  expect(hindiList.result.spoken).toContain('विकल्प का नंबर बताइए');
  const selected = await turn(selectionGuest, 'choose-hindi', 'विकल्प २', 'hi-IN');
  expect(selected.result.paymentChoice).toMatchObject({ orderId: second, amountPaise: 6000 });
  expect(chargeForOrder(selected.state.billing, second)?.status).toBe('choice');
  const newSession = await login('guest');
  const list = await turn(newSession, 'list-unpaid', 'Resume payment');
  expect(list.result.spoken).toContain('1. 2 × Water bottle, ₹40. 2. 3 × Water bottle, ₹60.');
  const requested = await turn(newSession, 'request-upi', 'I’d like to pay with UPI');
  expect(requested.result.spoken).toContain('Which option number');
  await turn(guest, 'pay-second-elsewhere', 'Room bill');
  const stale = await turn(newSession, 'pick-second', 'The second one');
  expect(stale.result.spoken).toContain('That order is no longer waiting for payment.');
  expect(chargeForOrder(stale.state.billing, second)?.status).toBe('room');
  expect(chargeForOrder(stale.state.billing, first)?.status).toBe('choice');
  expect(Object.keys(stale.state.billing.attempts)).toHaveLength(0);
  const resumed = await turn(newSession, 'resume-first', 'Continue paying');
  expect(resumed.result.paymentChoice.orderId).toBe(first);
  const qr = await turn(newSession, 'open-first-qr', 'Use UPI');
  expect(qr.result.onlinePayment.orderId).toBe(first);
  const other = await login('guest', '2013');
  expect((await turn(other, 'other-unpaid', 'Resume payment')).result.spoken).toBe('You have no orders waiting for a payment choice.');
});

test.each([
  ['gu-IN', 'મારે બે પાણીની બોટલ જોઈએ છે.', 'ખરેખર ત્રણ', /૩|ત્રણ/u],
  ['hi-IN-x-hinglish', 'Do towels bhejo', 'Actually, teen kar do', /३/u],
  ['en-IN', 'Send two towels', 'Send two towels, sorry, three', /3 ×/u],
])('accepts a quantity correction in %s and keeps it pending', async (locale, order, correction, match) => {
  setup();
  const guest = await login('guest');
  await turn(guest, 'count1', order, locale);
  const revised = await turn(guest, 'count2', correction, locale);
  expect(revised.result.status).toBe('pending');
  expect(revised.result.spoken).toMatch(match);
});

test('keeps product and price while staff resolve competing fifteen and fifty transcripts', async () => {
  setup();
  const staff = await login('staff');
  const first = await post({ op: 'turn', turn: { turnId: 'st1', locale: 'en-IN',
    transcript: 'Create Burger price 50 quantity fifteen', alternativeTranscript: 'Create Burger price 50 quantity fifty' } }, staff);
  expect((await first.json()).result.spoken).toBe('Did you say fifteen or fifty?');
  expect((await turn(staff, 'st2', 'Fifty')).result.spoken).toBe('Create Burger, ₹50 each, 50 units. Confirm?');
  expect((await turn(staff, 'st3', 'Yes')).result.spoken).toBe('Burger added.');
});

test('handles every recognized locale and explicitly distinguishes text from available voices', async () => {
  setup();
  vi.stubEnv('SARVAM_API_KEY', 'translation-sentinel');
  const translate = vi.fn<typeof fetch>(async (url, args) => {
    expect(String(url)).toContain('/translate');
    const body = JSON.parse(String(args?.body));
    return Response.json({ translated_text: `[${body.target_language_code}] ${body.input}` });
  });
  vi.stubGlobal('fetch', translate);
  const guest = await login('guest');
  for (const locale of voiceLocales) {
    const response = await turn(guest, `locale-${locale}`, 'Show my room bill', locale);
    expect(response.result.speechLocale).toBe(locale);
    expect(Boolean(speechVoice(locale))).toBe(
      ['en-IN','hi-IN','gu-IN','bn-IN','kn-IN','ml-IN','mr-IN','od-IN','pa-IN','ta-IN','te-IN'].includes(locale),
    );
  }
  expect(voiceLocales).toHaveLength(23);
  expect(endOfTurnDelay('I want', false, false)).toBeGreaterThan(4000);
  expect(endOfTurnDelay('yes', true, true)).toBeLessThan(endOfTurnDelay('two water bottles', true, false));
});

test('one failed Groq guess leaves the guest with a safe clarification', async () => {
  setup();
  vi.stubEnv('GROQ_API_KEY', 'mock-groq');
  const groq = vi.fn<typeof fetch>().mockRejectedValue(new DOMException('deadline', 'TimeoutError'));
  vi.stubGlobal('fetch', groq);
  const guest = await login('guest');
  expect((await turn(guest, 'groq-timeout', 'I want something purple')).result.spoken).toBe('What would you like to order?');
  expect(groq).toHaveBeenCalledTimes(1);
});

test('names two matching catalog products and carries the requested quantity into the chosen quote', async () => {
  setup();
  const staff = await login('staff');
  for (const [id, englishName] of [['apple-juice', 'Apple juice'], ['orange-juice', 'Orange juice']]) {
    const request = { op: 'manual', requestId: id, action: { type: 'INVENTORY', action: {
      kind: 'create', item: { id, englishName, pricePaise: 5500, category: 'Beverage', unit: 'glass', aliases: ['juice'], lowStock: 2 },
      quantity: 10, at: new Date().toISOString(),
    } } };
    expect((await (await post(request, staff)).json()).applied).toBe(true);
  }
  const guest = await login('guest');
  expect((await turn(guest, 'choice1', 'Send two juice')).result.spoken).toBe('Did you mean Apple juice or Orange juice?');
  expect((await turn(guest, 'choice2', 'Orange juice')).result.spoken).toBe('2 × Orange juice, ₹110. Confirm?');
});

test('shared manual and voice writes reject an unauthorized role and preserve the order reference on amendment', async () => {
  setup();
  const staff = await login('staff');
  const guest = await login('guest');
  const action = { type: 'INVENTORY', action: {
    kind: 'create', item: { id: 'fresh-bread', englishName: 'Bread', pricePaise: 3500, category: 'Snack', unit: 'slice', aliases: [], lowStock: 2 },
    quantity: 6, at: new Date().toISOString(),
  } };
  const request = { op: 'manual', requestId: 'bread', action };
  expect((await (await post(request, guest)).json()).applied).toBe(false);
  expect((await (await post(request, staff)).json()).applied).toBe(true);
  await turn(guest, 'g1', 'Send two bread');
  const original = await turn(guest, 'g2', 'Yes');
  const orderId = original.result.receipts[0].reference;
  await turn(guest, 'g3', 'Change my order to three bread');
  const amended = await turn(guest, 'g4', 'Yes');
  expect(amended.result.spoken).toBe('Order updated. Is there anything else I can help you with?');
  expect(amended.result.receipts[0].reference).toBe(orderId);
  expect(amended.state.billing.charges[`charge-${orderId}`].amountPaise).toBe(10500);
  expect((await (await get(staff)).json()).state.inventory.items['fresh-bread'].quantity).toBe(3);
});
