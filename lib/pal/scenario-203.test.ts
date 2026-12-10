import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { GET, POST } from '../../app/api/pal/route';
import { dispatchBlock, hotelScope, queueOverview, scopedPose, staffLidar } from '../../ROS2 Simulation/phase2/server';
import { configuredRooms, robotForRoom } from '../../ROS2 Simulation/phase4b/routes';
import { chargeForOrder, outstanding, stayCharges } from '../billing';
import { inventoryFor } from '../inventory';
import type { Turn } from './contracts';
import { fileDatabase, withDatabase } from './database';

const url = 'http://127.0.0.1:3001/api/pal';
const room = '203';
const at = () => new Date().toISOString();
const state = () => withDatabase(({ state }) => state, false);
const post = (body: object, cookie = '', authorization = '') => POST(new Request(url, {
  method: 'POST', headers: { host: '127.0.0.1:3001', 'Content-Type': 'application/json', cookie, authorization },
  body: JSON.stringify(body),
}));
const view = (cookie: string) => GET(new Request(url, { headers: { host: '127.0.0.1:3001', cookie } })).then((r) => r.json());
const cookieFrom = async (body: object) => {
  const response = await post(body);
  expect(response.status).toBe(200);
  return response.headers.get('Set-Cookie')!.split(';')[0];
};

afterEach(() => vi.unstubAllEnvs());

async function checkIn(stayRoom = room) {
  const password = randomBytes(32).toString('base64url');
  const bridgeToken = randomBytes(32).toString('hex');
  for (const [key, value] of Object.entries({
    PAL_MODE: 'demo', PAL_ACCESS_MODE: 'hotel', PAL_DATABASE_URL: '',
    PAL_DB_PATH: join(mkdtempSync(join(tmpdir(), 'mehmaan-203-')), 'hotel.sqlite'),
    PAL_RECEPTION_PASSWORD: password, PAL_WORKER_ACCOUNTS: JSON.stringify({
      worker: createHash('sha256').update(password).digest('hex'),
      'worker-b': createHash('sha256').update(password).digest('hex'),
    }),
    PAL_GUEST_APP_URL: '', MEHMAAN_SIMULATION: 'ros102', MEHMAAN_BRIDGE_TOKEN: bridgeToken,
    GROQ_API_KEY: '', SARVAM_API_KEY: '', RESEND_API_KEY: '', PAL_EMAIL_FROM: '',
  })) vi.stubEnv(key, value);
  const staff = await cookieFrom({ op: 'reception-login', password });
  const worker = await cookieFrom({ op: 'worker-login', username: 'worker', password });
  const boots = { robot_1: '1'.repeat(32), robot_2: '2'.repeat(32), robot_3: '3'.repeat(32) };
  let sample = 0;
  const tick = async (changes: { lidar?: { stamp?: number; [field: string]: unknown }; [field: string]: unknown } = {}, robotId: keyof typeof boots = 'robot_2') => {
    sample++;
    const response = await post({ op: 'ros-tick', snapshot: { robotId, boot: boots[robotId],
      routes: configuredRooms.filter(room => robotForRoom(room) === robotId), destination: null,
      sample, sim_s: sample, mission: '', phase: 'DOCKED', step: 'idle', ready: true, fresh: true, automatic: true,
      handoff: false, pose: [-0.88, -0.4, 3.14], lid: 0, battery: 75, facts: {}, ...changes,
      ...(changes.lidar && { lidar: { stamp: sample, ...changes.lidar } }) } }, '', `Bearer ${bridgeToken}`);
    expect(response.status).toBe(200);
    return (await response.json()).next;
  };
  await tick({}, robotForRoom(stayRoom));
  const stay = await post({ op: 'check-in', room: stayRoom, email: 'business-guest@example.com' }, staff);
  expect(stay.status).toBe(200);
  const guest = await cookieFrom({ op: 'guest-login', code: (await stay.json()).code });
  const { actor } = await view(guest);
  expect(actor).toMatchObject({ role: 'guest', room: stayRoom });
  await withDatabase(({ state }) => {
    state.inventory = inventoryFor(state);
    for (const [id, pricePaise] of [['coffee', 8000], ['sandwich', 15000], ['water-bottle', 2000]] as const) {
      state.inventory.items[id].pricePaise = pricePaise;
    }
    state.billing!.charges.lodging = { id: 'lodging', orderId: 'lodging', stayId: actor.stayId, status: 'room',
      amountPaise: 350000, lines: [], createdAt: at() };
  });
  const say = async (phase: string, role: 'VAANI' | 'MAYA' | 'Worker', transcript: string, locale: Turn['locale'] = 'en-IN', session?: string) => {
    const response = await post({ op: 'turn', turn: { locale, turnId: randomUUID(), transcript } },
      session ?? { VAANI: guest, MAYA: staff, Worker: worker }[role]);
    expect(response.status).toBe(200);
    const { result } = await response.json();
    console.log(JSON.stringify({ phase, role, transcript, reply: result.spoken, status: result.status, pending: result.pending?.description }));
    return result;
  };
  const manual = async (actor: string, action: object) => {
    const response = await post({ op: 'manual', requestId: randomUUID(), action }, actor);
    expect(response.status).toBe(200);
    return (await response.json()).applied;
  };
  const secondWorker = () => cookieFrom({ op: 'worker-login', username: 'worker-b', password });
  return { guest, worker, staff, actor, say, manual, tick, secondWorker };
}

// Before the fix, the original turns left a ₹230 draft, zero orders and only
// the ₹3,500 lodging charge. See docs/pal.md for the recorded failure replies.
test('Room 203 original conversation completes through billing and ROS bridge handoff', async () => {
  const { guest, worker, staff, actor, say, manual, tick } = await checkIn();
  const before = inventoryFor(await state()).items;
  const menu = await say('A menu', 'VAANI', 'Hi, I have a meeting in twenty minutes. What refreshments can you send to my room?');
  expect(menu.link?.tab).toBe('menu');
  expect(menu.spoken).toMatch(/₹20.*₹150|₹150.*₹20/u);
  expect(menu.spoken).not.toMatch(/minutes?/iu);
  expect((await state()).orders).toHaveLength(0);
  expect((await say('A draft', 'VAANI', 'Get me two coffees and a sandwich.')).pending?.description).toContain('₹310');
  expect((await say('A correction', 'VAANI', 'Actually, make that just one coffee.')).pending?.description).toContain('₹230');
  const revised = await say('A append', 'VAANI', 'And add two small water bottles.');
  expect(revised.pending?.description).toContain('₹270');
  const recap = await say('A recap', 'VAANI', "Make sure you haven't added the second coffee.");
  expect(recap.pending).toEqual(revised.pending);
  expect(recap.spoken).toMatch(/one coffee.*two 500 ml water bottles.*₹270/u);
  expect((await state()).orders).toHaveLength(0);
  const confirmation = await say('A confirmation', 'VAANI', 'Okay, confirm this order.');
  expect(confirmation.status).toBe('completed');
  expect(confirmation.paymentChoice).toBeDefined();
  const [order] = (await state()).orders;
  expect(order).toMatchObject({ total: 270, stockReserved: true, items: ['coffee', 'sandwich', 'water-bottle', 'water-bottle'] });
  const reserved = inventoryFor(await state()).items;
  expect((await say('A payment pending', 'VAANI', 'Has the robot started coming?')).spoken).toMatch(/pay.*dispatch/iu);
  await tick({}, 'robot_1');
  await tick({}, 'robot_3');
  expect(await tick()).toBeNull();
  const claim = () => post({ op: 'worker-request', requestId: randomUUID(), action: { kind: 'claim', type: 'order', id: order.id } }, worker)
    .then((reply) => reply.json()).then(({ applied }) => applied);
  const unpaidClaim = await claim();
  const unpaidDispatch = await manual(worker, { type: 'ASSIGN_ORDER', id: order.id, robotId: 'robot_2', missionId: randomUUID() });
  expect(unpaidClaim).toBe(false);
  expect(unpaidDispatch).toBe(false);
  expect(await manual(staff, { type: 'ASSIGN_ORDER', id: order.id, robotId: 'robot_2', missionId: randomUUID() })).toBe(false);
  expect((await state()).orders[0].assignment).toBeUndefined();
  expect(await tick()).toBeNull();
  expect(robot2Reservation()).toEqual({ scope: null, order_id: null, mission: null });
  console.log(JSON.stringify({ phase: 'B gating', unpaidClaim, unpaidDispatch,
    payment: chargeForOrder((await state()).billing, order.id)?.status }));
  expect((await say('B', 'MAYA', 'Why is the Room 203 order not eligible for dispatch?')).spoken).toMatch(/blocked.*payment option/iu);
  expect((await say('B', 'VAANI', 'Just charge everything to my room.')).spoken).toMatch(/₹270.*₹3,770/u);
  expect(chargeForOrder((await state()).billing, order.id)?.status).toBe('room');
  await say('B', 'VAANI', 'Yes, put it on my room bill.');
  expect(Object.values((await state()).billing!.charges).filter(({ orderId }) => orderId === order.id)).toHaveLength(1);
  expect((await say('C before claim', 'Worker', "What's the exact packing list for Room 203?")).spoken).toMatch(/no matching order assigned/iu);
  expect(await claim()).toBe(true);
  expect((await say('C after claim', 'Worker', "What's the exact packing list for Room 203?")).spoken)
    .toMatch(/1 × Coffee.*1 × Sandwich.*2 × Water bottle 500 ml/u);
  await tick();
  const start = await tick();
  expect(start).toMatchObject({ destination: room, robot: 'robot_2', order: order.id });
  const fleet = (await view(staff)).fleet;
  expect(fleet.filter(({ id }: { id: string }) => id !== 'robot_2').every(({ available }: { available: boolean }) => available)).toBe(true);
  const job = { destination: room, mission: start.mission };
  await tick({ ...job, phase: 'WAITING_FOR_LOAD', step: 'load', ready: false, handoff: true, lid: 1 });
  expect(await manual(worker, { type: 'CONFIRM_LOAD', id: order.id, missionId: start.mission })).toBe(true);
  expect(await tick({ ...job, phase: 'WAITING_FOR_LOAD', step: 'load', ready: false, handoff: true, lid: 1 })).toMatchObject({ command: 'load' });
  await tick({ ...job, phase: 'WAITING_FOR_LOAD', step: 'closing', ready: false, lid: 1, facts: { load_confirmed: true } });
  expect((await state()).orders[0].phase).not.toBe('EN_ROUTE');
  const load = { load_confirmed: true };
  const pose = [1.25, -0.4, 0] as const;
  await tick({ ...job, phase: 'NAVIGATING_TO_ROOM', step: 'navigating', ready: false, lid: 0, pose, facts: load });
  expect((await state()).orders[0]).toMatchObject({ phase: 'EN_ROUTE', loaded: true });
  console.log('C Robot 2 dispatched; Robots 1 and 3 remained available; closing-lid fixture stayed out of EN_ROUTE.');
  const hits = [[1.55, -0.4]];
  await tick({ ...job, phase: 'NAVIGATING_TO_ROOM', step: 'navigating', ready: false, lid: 0, pose, facts: load,
    lidar: { hits, pose, recent: 'Stopped', replanned: false, path: [], behavior: 'Navigating' } });
  const currentPose = scopedPose(hotelScope, (await state()).orders[0])!;
  await tick({ ...job, sample: currentPose.sequence - 1, phase: 'WAITING_FOR_COLLECTION', step: 'collection',
    ready: false, handoff: true, lid: 1, facts: load });
  expect((await state()).orders[0]).toMatchObject({ phase: 'EN_ROUTE', collected: false });
  expect(scopedPose(hotelScope, (await state()).orders[0])?.sequence).toBe(currentPose.sequence);
  expect((await say('D retained stop event', 'VAANI', 'Where is my coffee? Is it delayed?')).spoken)
    .not.toMatch(/waiting for its path|robot is .*stopped/iu);
  await tick({ ...job, phase: 'NAVIGATING_TO_ROOM', step: 'navigating', ready: false, lid: 0, pose, facts: load,
    lidar: { hits, pose, path: [], behavior: 'Holding position' } });
  expect((await say('D stationary cause unknown', 'VAANI', 'Where is my coffee?')).spoken)
    .toMatch(/currently stopped.*don’t have a confirmed reason/iu);
  await tick({ ...job, phase: 'NAVIGATING_TO_ROOM', step: 'navigating', ready: false, lid: 0, pose, facts: load,
    lidar: { hits, pose, recent: 'Stopped', replanned: false, path: [], behavior: 'Waiting for the corridor to clear' } });
  const tracked = (await state()).orders[0];
  expect(scopedPose(hotelScope, tracked)).toMatchObject({ pose, robotId: 'robot_2' });
  expect(staffLidar(hotelScope, 'robot_2')).toMatchObject({ hits, recent: 'Stopped' });
  console.log('D Bridge exposed the injected Robot 2 pose and stopped LiDAR sample through the Fleet data functions.');
  expect((await say('D while obstruction telemetry is reported', 'VAANI', 'Where is my coffee? Is it delayed?')).spoken)
    .toMatch(/waiting for its path to clear.*don’t have a confirmed arrival time/u);
  await tick({ ...job, phase: 'NAVIGATING_TO_ROOM', step: 'navigating', ready: false, lid: 0, pose, facts: load,
    lidar: { stamp: currentPose.time, hits, pose, path: [], behavior: 'Waiting for the corridor to clear' } });
  expect(staffLidar(hotelScope, 'robot_2')).toBeUndefined();
  expect((await say('D stale scan', 'VAANI', 'Where is my coffee?')).spoken).not.toMatch(/waiting for its path|cart|\d+ minutes/iu);
  const wallClock = Date.now;
  const offlineClock = vi.spyOn(Date, 'now').mockImplementation(() => wallClock() + 4_000);
  try {
    expect(scopedPose(hotelScope, (await state()).orders[0])).toBeNull();
    expect((await say('D stale connection', 'VAANI', 'Where is my coffee?')).spoken)
      .toMatch(/last recorded.*can’t verify/iu);
  } finally {
    offlineClock.mockRestore();
  }
  await tick({ ...job, phase: 'NAVIGATING_TO_ROOM', step: 'navigating', ready: false, lid: 0, pose: [2, -0.4, 0], facts: load });
  expect(scopedPose(hotelScope, (await state()).orders[0])).toMatchObject({ pose: [2, -0.4, 0], robotId: 'robot_2' });
  await tick({ ...job, phase: 'WAITING_FOR_COLLECTION', step: 'collection', ready: false, handoff: true, lid: 1, facts: load });
  expect((await state()).orders[0]).toMatchObject({ phase: 'ARRIVED', collected: false });
  expect((await say('E arrival', 'VAANI', 'Has my order arrived?')).spoken).toMatch(/arrived.*collection has not yet been confirmed/iu);
  const pickup = { type: 'CONFIRM_HANDOVER', id: order.id, missionId: start.mission };
  expect(await manual(guest, pickup)).toBe(true);
  expect(await manual(guest, pickup)).toBe(false);
  expect(await tick({ ...job, phase: 'WAITING_FOR_COLLECTION', step: 'collection', ready: false, handoff: true, lid: 1, facts: load })).toMatchObject({ command: 'collect' });
  const collected = { ...load, collection_confirmed: true };
  await tick({ ...job, phase: 'RETURNING', step: 'navigating', ready: false, lid: 0, facts: collected });
  expect((await state()).orders[0]).toMatchObject({ phase: 'RETURNING', collected: true });
  expect((await say('E return', 'VAANI', 'What is my delivery status?')).spoken).toMatch(/returning to its dock/iu);
  expect((await view(staff)).fleet.find(({ id }: { id: string }) => id === 'robot_2').available).toBe(false);
  await tick({ ...job, facts: { ...collected, mission_complete: true } });
  const final = await state();
  expect(final.orders).toHaveLength(1);
  expect(final.orders[0]).toMatchObject({ phase: 'DONE', collected: true, ros: { stage: 'docked', mission: start.mission } });
  expect((await say('E docked', 'VAANI', 'What is my delivery status?')).spoken).toMatch(/delivery is complete/iu);
  expect((await view(staff)).fleet.find(({ id }: { id: string }) => id === 'robot_2').available).toBe(true);
  expect(robot2Reservation()).toEqual({ scope: null, order_id: null, mission: null });
  expect(outstanding(stayCharges(final.billing, actor.stayId))).toBe(377000);
  expect(stayCharges(final.billing, actor.stayId)).toHaveLength(2);
  expect(final.billing!.charges.lodging).toMatchObject({ amountPaise: 350000, status: 'room', stayId: actor.stayId });
  expect(Object.values(final.billing!.attempts)).toHaveLength(0);
  expect(chargeForOrder(final.billing, order.id)).toMatchObject({ amountPaise: 27000, status: 'room' });
  console.log('E One authenticated collection, one docked mission and one room charge. Outstanding ledger: ₹3,770.');
  expect((await say('E', 'MAYA', 'What is the outstanding bill for Room 203?')).spoken).toContain('₹3,770');
  for (const prompt of ['How much does Room 203 owe?', 'Show current dues for Room 203.', 'What is the remaining amount due for Room 203?']) {
    expect((await say('E balance variants', 'MAYA', prompt)).spoken).toContain('₹3,770');
  }
  expect((await say('E itemized bill', 'MAYA', 'Show the full bill for Room 203.')).spoken).toMatch(/₹3,500[\s\S]*₹270[\s\S]*₹3,770/u);
  expect(Object.values(final.billing!.charges).filter(({ orderId }) => orderId === order.id)).toHaveLength(1);
  const after = inventoryFor(final).items;
  const movements = inventoryFor(final).activity.filter(({ orderId }) => orderId === order.id);
  expect(movements).toHaveLength(3);
  for (const [id, used] of [['coffee', 1], ['sandwich', 1], ['water-bottle', 2]] as const) {
    expect(before[id].quantity - after[id].quantity).toBe(used);
    expect(after[id].quantity).toBe(reserved[id].quantity);
    expect(movements).toContainEqual(expect.objectContaining({ itemId: id, change: -used }));
  }
}, 20000);

function robot2Reservation() {
  return fileDatabase().prepare('SELECT scope, order_id, mission FROM ros_station_2 WHERE id = 1').get();
}

test('Draft edits stay on the same order and read-only turns preserve the quote', async () => {
  const { say } = await checkIn();
  const initial = await state();
  const guest = (text: string) => say('Draft variants', 'VAANI', text);
  expect((await guest('Bring two coffees and a sandwich.')).pending?.description).toContain('₹310');
  expect((await guest('Add two more coffees.')).pending?.description).toContain('₹470');
  expect((await guest('Remove one coffee and add two 500 ml water bottles.')).pending?.description).toContain('₹430');
  expect((await guest('Set the coffee quantity to one.')).pending?.description).toContain('₹270');
  expect((await guest('Replace the sandwich with tea.')).pending?.description).toContain('₹180');
  const sized = await guest('Change the water bottles to the larger size.');
  expect(sized.pending?.description).toContain('₹220');
  const unavailable = await guest('Replace the tea with a toothbrush kit.');
  expect(unavailable.spoken).toMatch(/out of stock.*draft is unchanged/iu);
  expect(unavailable.pending).toEqual(sized.pending);
  expect((await guest('Did you remove the second coffee?')).pending).toEqual(sized.pending);
  expect((await guest('What is the Wi-Fi name?')).spoken).toContain('Mehmaan_Guest');
  expect((await guest('Has my delivery been dispatched?')).spoken).toMatch(/hasn’t been placed.*₹220/u);
  expect(await state()).toEqual(initial);
  expect((await guest('Remove all the coffee.')).pending?.description).toContain('₹140');
  expect((await state()).orders).toHaveLength(0);
  expect((await guest('Confirm this order.')).status).toBe('completed');
  const confirmed = await state();
  await guest('Confirm this order.');
  expect(await state()).toEqual(confirmed);
  expect((await state()).orders).toHaveLength(1);
  await guest('Bring one coffee.');
  expect((await guest('Cancel the draft.')).status).toBe('cancelled');
  expect(await state()).toEqual(confirmed);
  expect((await state()).orders).toHaveLength(1);
});

test('Contextual room billing clarifies multiple orders and cannot target a different stay', async () => {
  const { say, staff, tick } = await checkIn();
  const guest = (text: string) => say('Payment variants', 'VAANI', text);
  await guest('Bring one coffee.');
  await guest('Confirm.');
  await guest('Bring one sandwich.');
  await guest('Confirm.');
  expect((await guest('Put everything on my room bill.')).status).toBe('missing');
  const saved = await state();
  expect(saved.orders.every((order) => chargeForOrder(saved.billing, order.id)?.status === 'choice')).toBe(true);
  const otherRoom = '202';
  await tick();
  const invite = await post({ op: 'check-in', room: otherRoom, email: 'other@example.com' }, staff);
  const other = await cookieFrom({ op: 'guest-login', code: (await invite.json()).code });
  for (const transcript of ['Bring one tea.', 'Confirm.']) {
    expect((await post({ op: 'turn', turn: { locale: 'en-IN', turnId: randomUUID(), transcript } }, other)).status).toBe(200);
  }
  const separate = (await state()).orders.find(({ room }) => room === otherRoom)!;
  expect(separate).toBeDefined();
  expect((await guest(`Charge order ${separate.id} to my room.`)).spoken).toMatch(/could not find.*for your stay/iu);
  expect(chargeForOrder((await state()).billing, separate.id)?.status).toBe('choice');
  expect((await guest('Charge the coffee to my room.')).status).toBe('completed');
  const final = await state();
  expect(final.orders.filter((order) => chargeForOrder(final.billing, order.id)?.status === 'room')).toHaveLength(1);
});

test('Localized questions and ambiguous payment instructions do not post room charges', async () => {
  const { say } = await checkIn();
  await say('Payment audit', 'VAANI', 'Bring a coffee.');
  await say('Payment audit', 'VAANI', 'Confirm.');
  const beforeQuestion = await state();
  expect((await say('Payment audit', 'VAANI', 'क्या इसे कमरे के बिल में जोड़ सकते हैं', 'hi-IN')).spoken)
    .toMatch(/चुन सकते हैं/u);
  expect(await state()).toEqual(beforeQuestion);
  await say('Payment audit', 'VAANI', 'Room bill?');
  expect(await state()).toEqual(beforeQuestion);
  await say('Payment audit', 'VAANI', 'Bring a sandwich.');
  await say('Payment audit', 'VAANI', 'Confirm.');
  const beforeChoice = await state();
  const choice = await say('Payment audit', 'VAANI', 'રૂમના બિલમાં ઉમેરો', 'gu-IN');
  expect(choice).toMatchObject({ status: 'missing', spoken: expect.stringMatching(/Coffee.*૮૦.*Sandwich.*૧૫૦/u) });
  expect(await state()).toEqual(beforeChoice);
});

test('A different room and catalog product use the same stock and ambiguity rules', async () => {
  const { say } = await checkIn('202');
  await withDatabase(({ state }) => {
    const inventory = state.inventory!;
    inventory.items['fruit-cup'] = { ...inventory.items.sandwich, id: 'fruit-cup', englishName: 'Fruit cup',
      aliases: ['fruit cup'], hindiName: undefined, pricePaise: 4500, quantity: 7 };
  });
  const guest = (text: string) => say('Independent room and product', 'VAANI', text);
  const initial = await state();
  const ambiguous = await guest('Could you bring six bottles of water?');
  expect(ambiguous.spoken).toMatch(/500 ml.*1 L|1 L.*500 ml/iu);
  expect(await state()).toEqual(initial);
  const smaller = await guest('The smaller size, please.');
  expect(smaller.pending?.description).toMatch(/6 × .*₹120/u);
  expect((await guest('Forget it.')).status).toBe('cancelled');
  expect(await state()).toEqual(initial);
  expect((await guest('Bring four fruit cups.')).pending?.description).toContain('₹180');
  expect((await guest('Add three more fruit cups.')).pending?.description).toContain('₹315');
  const excessive = await guest('Add one more fruit cup.');
  expect(excessive.spoken).toMatch(/only seven.*available/iu);
  expect(excessive.pending?.description).toContain('₹315');
  expect(await state()).toEqual(initial);
  expect((await guest('Set the fruit cup quantity to six.')).pending?.description).toContain('₹270');
  expect((await guest('Go ahead and place this order.')).status).toBe('completed');
  const final = await state();
  expect(final.orders).toHaveLength(1);
  expect(final.orders[0]).toMatchObject({ room: '202', total: 270, items: Array<string>(6).fill('fruit-cup') });
  expect(inventoryFor(final).items['fruit-cup'].quantity).toBe(1);
});

test('Automatic dispatch rejects an unpaid order even if a prior worker claim exists', async () => {
  const { say, tick } = await checkIn();
  await say('Existing worker claim', 'VAANI', 'Bring one coffee.');
  await say('Existing worker claim', 'VAANI', 'Confirm.');
  // Model a previously persisted claim. The normal worker API rejects unpaid claims.
  await withDatabase(({ state }) => { state.orders[0].claimedBy = 'worker'; });
  expect(await tick()).toBeNull();
  expect(await tick()).toBeNull();
  const [order] = (await state()).orders;
  expect(order.assignment).toBeUndefined();
  expect(robot2Reservation()).toEqual({ scope: null, order_id: null, mission: null });
});

test.each([
  ['hi-IN', 'कमरे में क्या नाश्ता उपलब्ध है?', 'रूम 203 का बकाया बिल कितना है?', 'एक कॉफी जोड़ दीजिए।'],
  ['gu-IN', 'રૂમમાં કયો નાસ્તો મળે?', 'રૂમ 203નું બાકી બિલ કેટલું છે?', 'એક કૉફી ઉમેરો.'],
  ['mr-IN', 'खोलीत कोणते अल्पोपहार उपलब्ध आहेत?', 'खोली 203 चे बाकी बिल किती आहे?', 'एक कॉफी जोडा.'],
  ['ta-IN', 'அறைக்கு என்ன சிற்றுண்டி கிடைக்கும்?', 'அறை 203 நிலுவை கட்டணம் எவ்வளவு?', 'ஒரு coffee சேர்க்கவும்.'],
] as const)('%s uses the current catalog, shared draft and authenticated room balance', async (locale, menuPrompt, billPrompt, addition) => {
  const { say } = await checkIn();
  const menu = await say('Localized menu', 'VAANI', menuPrompt, locale);
  expect(menu.link?.tab).toBe('menu');
  expect(menu.spoken).toContain('₹150');
  expect((await state()).orders).toHaveLength(0);
  const balance = await say('Localized balance', 'MAYA', billPrompt, locale);
  expect(balance.link?.tab).toBe('accounting');
  expect(balance.spoken).toContain('₹3,500');
  await say('Shared draft', 'VAANI', 'Bring a sandwich.');
  expect((await say('Localized draft edit', 'VAANI', addition, locale)).pending?.description).toMatch(/Coffee.*₹230/u);
  expect((await state()).orders).toHaveLength(0);
});

const gujaratiRoom = '305';
async function checkInGujaratiCouple() {
  const fixture = await checkIn(gujaratiRoom);
  await withDatabase(({ state }) => {
    const { items } = inventoryFor(state);
    items.tea.pricePaise = 7000;
    items['water-bottle-1l'].quantity = 0;
  });
  const gu = (phase: string, role: 'VAANI' | 'MAYA' | 'Worker', transcript: string) => fixture.say(phase, role, transcript, 'gu-IN');
  return { ...fixture, gu };
}

// Historical failures are recorded in docs/pal.md. This test asserts the
// corrected journey using the same prompts and one genuine catalog clarification.
test('Room 305 completes the original Gujarati journey with Robot 3 bridge telemetry', async () => {
  const { guest, staff, worker, actor, gu, manual, tick } = await checkInGujaratiCouple();
  const initial = await state();
  const vaani = (text: string) => gu('305 VAANI', 'VAANI', text);
  const maya = (text: string) => gu('305 MAYA', 'MAYA', text);
  expect(await vaani('બેટા, અમને આ એપ વાપરતા નથી આવડતી. અમારે રૂમમાં ચા અને પાણી મંગાવવું છે.'))
    .toMatchObject({ status: 'missing', spoken: expect.stringMatching(/કેટલી/u) });
  expect((await vaani('હોટેલમાં નાસ્તો કેટલા વાગ્યે મળે છે?')).spoken).toMatch(/સમય નોંધાયેલો નથી.*રિસેપ્શન/u);
  expect((await vaani('બે ચા અને એક લિટરની બે પાણીની બોટલ મોકલો.')).spoken).toMatch(/1000 ml.*સ્ટોકમાં નથી.*500 ml/u);
  expect((await vaani('હોટેલમાં નાસ્તો ક્યારે મળે છે?')).spoken).toMatch(/સમય નોંધાયેલો નથી/u);
  expect((await vaani('પાણીની મોટી બોટલ નથી?')).spoken).toMatch(/1000 ml.*ઉપલબ્ધ નથી/u);
  expect((await vaani('તો ચાર નાની અડધા લિટરની બોટલ મોકલો.')).spoken).toMatch(/Chai.*₹25.*Tea.*₹70/u);
  expect((await vaani('₹70 વાળી Tea જોઈએ છે.')).pending?.description).toMatch(/2 × Tea.*4 × Water bottle.*₹220/u);
  expect((await vaani('કુલ કેટલા રૂપિયા થશે?')).spoken).toMatch(/₹140.*₹80.*₹220/u);
  expect(await state()).toEqual(initial);
  const approve = 'બરાબર, મોકલી દો અને રૂમના બિલમાં ઉમેરી દો.';
  expect(await vaani(approve)).toMatchObject({ status: 'completed', spoken: expect.stringMatching(/₹220.*₹3,720/u) });
  const [order] = (await state()).orders;
  expect(order).toMatchObject({ room: gujaratiRoom, stockReserved: true, total: 220,
    items: ['tea', 'tea', 'water-bottle', 'water-bottle', 'water-bottle', 'water-bottle'] });
  const confirmed = await state();
  await vaani(approve);
  expect(await state()).toEqual(confirmed);
  expect((await maya('એક લિટરની પાણીની બોટલનો સ્ટોક કેટલો છે?')).spoken).toMatch(/જથ્થો: 0/u);
  expect((await maya('એક લિટરની પાણીની -૨૦ બોટલ સ્ટોકમાં ઉમેરો.')).status).toBe('missing');
  expect(await maya('એક લિટરની પાણીની વીસ બોટલ સ્ટોકમાં ઉમેરો.')).toMatchObject({ status: 'pending', spoken: expect.stringMatching(/20.*પુષ્ટિ/u) });
  expect(await state()).toEqual(confirmed);
  expect(await maya('હા, કન્ફર્મ કરો.')).toMatchObject({ status: 'completed', spoken: expect.stringMatching(/20.*ઉમેર/u) });
  await maya('હા, કન્ફર્મ કરો.');
  const restocked = await state();
  expect(inventoryFor(restocked).items['water-bottle-1l'].quantity).toBe(20);
  expect(inventoryFor(restocked).activity.filter(({ itemId }) => itemId === 'water-bottle-1l'))
    .toEqual([expect.objectContaining({ kind: 'receive', change: 20 })]);
  expect(restocked.orders).toEqual(confirmed.orders);
  expect(restocked.billing).toEqual(confirmed.billing);
  expect((await maya('હવે રૂમ 305 નો ઓર્ડર શું છે?')).spoken).toMatch(/2 × Tea.*4 × Water bottle 500 ml.*₹220/u);
  const sample = (changes: Parameters<typeof tick>[0]) => tick(changes, 'robot_3');
  expect(await sample({ battery: 19 })).toBeNull();
  const packing = 'રૂમ 305 નો ઓર્ડર તૈયાર કરવા શું જોઈએ?';
  expect((await gu('305 C before claim', 'Worker', packing)).spoken).toMatch(/કોઈ ઓર્ડર મળ્યો નથી/u);
  expect((await gu('305 C worker privacy', 'Worker', 'રૂમ 305 નું બિલ કેટલું છે?')).spoken).not.toMatch(/₹|3,720/u);
  const claimed = await post({ op: 'worker-request', requestId: randomUUID(), action: { kind: 'claim', type: 'order', id: order.id } }, worker);
  expect((await claimed.json()).applied).toBe(true);
  expect((await gu('305 C after claim', 'Worker', packing)).spoken).toMatch(/305.*2 × Tea.*4 × Water bottle 500 ml/u);
  expect(await sample({ battery: 19 })).toBeNull();
  const getOrder = async () => (await state()).orders[0];
  expect((await getOrder()).assignment).toBeUndefined();
  expect((await gu('305 C 19% worker', 'Worker', 'રોબોટ કેમ નથી જઈ રહ્યો?')).spoken).toMatch(/19%.*ચાર્જ.*25%/u);
  const assign = { type: 'ASSIGN_ORDER', id: order.id, robotId: 'robot_3', missionId: randomUUID() };
  expect(await manual(staff, assign)).toBe(false);
  expect(await manual(worker, assign)).toBe(false);
  expect((await getOrder()).assignment).toBeUndefined();
  expect((await vaani('અમારો ઓર્ડર હજુ કેમ નથી આવ્યો?')).spoken).toMatch(/ચાર્જ.*રાહ/u);
  expect((await vaani('અમારે સામાન કેવી રીતે લેવો?')).spoken).not.toContain('Confirm items collected');
  expect(await sample({ battery: 24 })).toBeNull();
  expect(await manual(staff, assign)).toBe(false);
  expect(await manual(worker, assign)).toBe(false);
  expect((await getOrder()).assignment).toBeUndefined();
  await sample({ battery: 30 });
  const start = await sample({ battery: 30 });
  expect(start).toMatchObject({ destination: gujaratiRoom, order: order.id, robot: 'robot_3' });
  console.log('305 assignment', JSON.stringify({ blockedAt: [19, 24], assignedAt: 30, room: gujaratiRoom, robot: start.robot }));
  const job = { destination: gujaratiRoom, mission: start.mission, ready: false, battery: 30 };
  await sample({ ...job, phase: 'WAITING_FOR_LOAD', step: 'load', handoff: true, lid: 1 });
  expect(await manual(worker, { type: 'CONFIRM_LOAD', id: order.id, missionId: start.mission })).toBe(true);
  expect(await sample({ ...job, phase: 'WAITING_FOR_LOAD', step: 'load', handoff: true, lid: 1 })).toMatchObject({ command: 'load' });
  const loaded = { load_confirmed: true };
  await sample({ ...job, phase: 'WAITING_FOR_LOAD', step: 'closing', lid: 1, facts: loaded });
  expect((await getOrder()).phase).not.toBe('EN_ROUTE');
  await sample({ ...job, phase: 'NAVIGATING_TO_ROOM', step: 'navigating', lid: 0, facts: loaded });
  expect((await getOrder()).phase).toBe('EN_ROUTE');
  await sample({ ...job, phase: 'WAITING_FOR_COLLECTION', step: 'collection', handoff: true, lid: 1, facts: loaded });
  expect(await getOrder()).toMatchObject({ room: gujaratiRoom, phase: 'ARRIVED', collected: false });
  expect((await vaani('અમારે સામાન કેવી રીતે લેવો?')).spoken).toMatch(/My Fleet.*Confirm items collected/u);
  const collect = { type: 'CONFIRM_HANDOVER', id: order.id, missionId: start.mission };
  await sample({ ...job, phase: 'WAITING_FOR_COLLECTION', step: 'collection', handoff: true, lid: 1, facts: loaded });
  const invite = await post({ op: 'check-in', room: '304', email: 'neighbor305@example.com' }, staff);
  const neighbor = await cookieFrom({ op: 'guest-login', code: (await invite.json()).code });
  expect(await manual(neighbor, collect)).toBe(false);
  expect((await getOrder()).collected).toBe(false);
  expect(await manual(guest, collect)).toBe(true);
  expect(await manual(guest, collect)).toBe(false);
  expect(await sample({ ...job, phase: 'WAITING_FOR_COLLECTION', step: 'collection', handoff: true, lid: 1, facts: loaded }))
    .toMatchObject({ command: 'collect' });
  const collected = { ...loaded, collection_confirmed: true };
  await sample({ ...job, phase: 'RETURNING', step: 'navigating', lid: 0, facts: collected });
  expect((await getOrder()).phase).toBe('RETURNING');
  await sample({ ...job, ready: true, facts: { ...collected, mission_complete: true } });
  expect(await getOrder()).toMatchObject({ phase: 'DONE', collected: true, ros: { stage: 'docked', mission: start.mission } });
  expect(fileDatabase().prepare('SELECT scope, order_id, mission FROM ros_station_3 WHERE id = 1').get())
    .toEqual({ scope: null, order_id: null, mission: null });
  expect((await vaani('મારા બિલમાં કેટલા રૂપિયા ઉમેરાયા?')).spoken).toMatch(/₹220.*₹3,720/u);
  const final = await state();
  expect(final.orders).toHaveLength(1);
  expect(chargeForOrder(final.billing, order.id)).toMatchObject({ status: 'room', amountPaise: 22000 });
  expect(outstanding(stayCharges(final.billing, actor.stayId))).toBe(372000);
  expect(stayCharges(final.billing, actor.stayId)).toHaveLength(2);
  for (const [itemId, count] of [['tea', 2], ['water-bottle', 4]] as const) {
    expect(inventoryFor(initial).items[itemId].quantity - inventoryFor(final).items[itemId].quantity).toBe(count);
  }
}, 25000);

test('Robot 3 requires verified battery, a free docked robot and an eligible order', async () => {
  const { gu, tick, worker, manual } = await checkInGujaratiCouple();
  expect((await gu('Boundary setup', 'VAANI', 'બે Tea મોકલો.')).status).toBe('pending');
  expect((await gu('Boundary setup', 'VAANI', 'હા, મોકલી દો અને રૂમના બિલમાં ઉમેરો.')).status).toBe('completed');
  const [order] = (await state()).orders;
  expect((await (await post({ op: 'worker-request', requestId: randomUUID(),
    action: { kind: 'claim', type: 'order', id: order.id } }, worker)).json()).applied).toBe(true);
  const assign = { type: 'ASSIGN_ORDER', id: order.id, robotId: 'robot_3', missionId: randomUUID() };
  for (const battery of [0, 24, 24.99, undefined]) {
    expect(await tick({ battery }, 'robot_3')).toBeNull();
    expect(await manual(worker, assign)).toBe(false);
    expect((await state()).orders[0].assignment).toBeUndefined();
  }
  expect(dispatchBlock(await state(), 'robot_3')).toMatch(/battery telemetry/iu);
  expect(await tick({ battery: 30, ready: false }, 'robot_3')).toBeNull();
  expect(await manual(worker, assign)).toBe(false);
  expect(await tick({ battery: 30, automatic: false }, 'robot_3')).toBeNull();
  const wallClock = Date.now;
  const stale = vi.spyOn(Date, 'now').mockImplementation(() => wallClock() + 4_000);
  try {
    expect(dispatchBlock(await state(), 'robot_3')).toMatch(/stale/iu);
    expect(await manual(worker, assign)).toBe(false);
  } finally {
    stale.mockRestore();
  }
  await tick({ battery: 25 }, 'robot_3');
  const start = await tick({ battery: 25 }, 'robot_3');
  expect(start).toMatchObject({ destination: gujaratiRoom, order: order.id, robot: 'robot_3' });
  expect(dispatchBlock(await state(), 'robot_3')).toMatch(/busy/iu);
  expect(await manual(worker, assign)).toBe(false);
  expect((await state()).orders[0].ros?.mission).toBe(start.mission);
});

test.each([
  ['en-IN', 'How much 1 litre water bottle stock is available?', 'Add 20 one litre water bottles to stock.'],
  ['hi-IN', 'एक लीटर पानी की बोतलों का स्टॉक कितना है?', 'एक लीटर पानी की बोतल के २० स्टॉक में जोड़ें।'],
  ['gu-IN', '૧ લિટરની પાણીની બોટલનો સ્ટોક કેટલો છે?', 'એક લિટરની પાણીની ૨૦ બોટલ સ્ટોકમાં ઉમેરો.'],
  ['mr-IN', 'एक लिटरच्या पाण्याच्या बाटल्यांचा स्टॉक किती आहे?', 'एक लिटरच्या पाण्याच्या बाटल्या 20 साठ्यात जोडा.'],
  ['ta-IN', 'ஒரு லிட்டர் தண்ணீர் பாட்டில்கள் எத்தனை இருப்பில் உள்ளன?', 'ஒரு லிட்டர் தண்ணீர் பாட்டில்கள் ௨௦ இருப்பில் சேர்க்கவும்.'],
] as const)('%s resolves a size-specific stock query and receipt', async (locale, query, receive) => {
  const { say } = await checkInGujaratiCouple();
  const stockBefore = (await say('Stock parity', 'MAYA', query, locale)).spoken;
  expect(stockBefore).toMatch(/Water bottle 1 L.*0/u);
  const proposed = await say('Stock parity', 'MAYA', receive, locale);
  expect(proposed.status).toBe('pending');
  expect(inventoryFor(await state()).items['water-bottle-1l'].quantity).toBe(0);
  expect((await say('Stock parity', 'MAYA', 'Confirm.', locale)).status).toBe('completed');
  const stock = inventoryFor(await state());
  expect(stock.items['water-bottle-1l'].quantity).toBe(20);
  expect(stock.items['water-bottle'].quantity).toBeGreaterThan(20);
});

test('MAYA treats transliterated mixed-language restocking as an increment', async () => {
  const { gu } = await checkInGujaratiCouple();
  await withDatabase(({ state }) => { inventoryFor(state).items['water-bottle-1l'].quantity = 3; });
  expect((await gu('Code-mixed stock', 'MAYA', '1 litre water bottle stock ketlo chhe?')).spoken).toMatch(/1 L.*3/u);
  expect((await gu('Code-mixed stock', 'MAYA', '20 one litre water bottles stock ma umero.')).status).toBe('pending');
  expect((await gu('Code-mixed stock', 'MAYA', 'હા, કન્ફર્મ કરો.')).status).toBe('completed');
  expect(inventoryFor(await state()).items['water-bottle-1l'].quantity).toBe(23);
});

test('An inventory receipt that names two products does not select a SKU on its own', async () => {
  const { gu } = await checkInGujaratiCouple();
  const before = await state();
  const draft = await gu('Stock audit', 'MAYA', 'એક લિટરની પાણીની ૨૦ બોટલ સ્ટોકમાં ઉમેરો.');
  expect(draft.status).toBe('pending');
  const stock = await gu('Stock audit', 'MAYA', 'એક લિટરની પાણીની બોટલનો સ્ટોક કેટલો છે?');
  expect(stock.pending).toEqual(draft.pending);
  const reply = await gu('Stock audit', 'MAYA', 'એક લિટરની પાણીની બોટલ અને Coffee માટે ૨૦ સ્ટોકમાં ઉમેરો.');
  expect(reply.status).toBe('missing');
  expect(reply.pending).toBeUndefined();
  await gu('Stock audit', 'MAYA', 'હા, કન્ફર્મ કરો.');
  const unknown = await gu('Stock audit', 'MAYA', 'એક લિટરની પાણીની બોટલ અને Mooncake માટે ૨૦ સ્ટોકમાં ઉમેરો.');
  expect(unknown).toMatchObject({ status: 'missing' });
  expect(unknown.pending).toBeUndefined();
  expect(await state()).toEqual(before);
});

async function checkInFriends() {
  const fixture = await checkIn('104');
  await fixture.tick({}, 'robot_1');
  const invite = await post({ op: 'check-in', room: '106', email: 'friends-106@example.com' }, fixture.staff);
  expect(invite.status).toBe(200);
  const guestB = await cookieFrom({ op: 'guest-login', code: (await invite.json()).code });
  const workerB = await fixture.secondWorker();
  const { actor: stayB } = await view(guestB);
  expect(stayB).toMatchObject({ role: 'guest', room: '106' });
  expect(stayB.stayId).not.toBe(fixture.actor.stayId);
  await withDatabase(({ state }) => {
    inventoryFor(state).items.tea.pricePaise = 7000;
    delete state.billing!.charges.lodging;
  });
  const tickGround = (changes: Parameters<typeof fixture.tick>[0] = {}) =>
    fixture.tick({ routes: ['104', '106'], battery: 90, ...changes }, 'robot_1');
  const marathi = (phase: string, role: 'VAANI' | 'MAYA' | 'Worker', request: string, cookie?: string) =>
    fixture.say(phase, role, request, 'mr-IN', cookie);
  return { ...fixture, guestB, workerB, stayB, marathi, tickGround };
}

// The original failed application responses are retained in docs/pal.md.
test('Rooms 104 and 106 complete the original simultaneous Marathi journey', async () => {
  const { guest, guestB, actor, stayB, staff, worker, workerB, marathi, manual, tickGround } = await checkInFriends();
  const before = inventoryFor(await state()).items;
  const [firstDraft, secondDraft] = await Promise.all([
    marathi('Marathi A 104', 'VAANI', 'आम्हाला दोन सँडविच आणि दोन कॉफी पाठवा.'),
    marathi('Marathi A 106', 'VAANI', 'आम्हाला तीन चहा आणि दोन छोट्या पाण्याच्या बाटल्या हव्यात.', guestB),
  ]);
  expect(firstDraft.pending?.description).toMatch(/2 × Sandwich.*2 × Coffee.*₹460/u);
  expect(secondDraft.spoken).toMatch(/Chai.*₹25.*Tea.*₹70/u);
  const secondQuote = await marathi('Marathi A 106 clarification', 'VAANI', '₹70 ची Tea हवी.', guestB);
  expect(secondQuote.pending?.description).toMatch(/3 × Tea.*2 × Water bottle.*₹250/u);
  const foreign = await post({ op: 'turn', turn: { locale: 'mr-IN', turnId: randomUUID(), confirm: secondQuote.pending.id } }, guest);
  expect(foreign.status).toBe(200);
  expect((await foreign.json()).result.status).not.toBe('completed');
  const recapDraft = await marathi('Marathi draft isolation', 'VAANI', 'माझ्या ऑर्डरमध्ये काय काय आहे?');
  expect(recapDraft.pending).toEqual(firstDraft.pending);
  expect(recapDraft.spoken).toMatch(/पुष्टी बाकी.*₹460/u);
  expect((await state()).orders).toHaveLength(0);
  const approve = 'हो, ऑर्डर कन्फर्म करा आणि रूमच्या बिलात जोडा.';
  expect(await marathi('Marathi confirm 104', 'VAANI', approve)).toMatchObject({ status: 'completed', spoken: expect.stringMatching(/₹460/u) });
  expect(await marathi('Marathi confirm 106', 'VAANI', approve, guestB)).toMatchObject({ status: 'completed', spoken: expect.stringMatching(/₹250/u) });
  const afterPayment = await state();
  await Promise.all([
    marathi('Marathi retry 104', 'VAANI', 'हो, कन्फर्म करा.'),
    marathi('Marathi compound retry 104', 'VAANI', approve),
  ]);
  expect(await state()).toEqual(afterPayment);
  const [first, second] = (await state()).orders;
  expect([first, second]).toMatchObject([{ room: '104', total: 460, stayId: actor.stayId }, { room: '106', total: 250, stayId: stayB.stayId }]);
  expect((await marathi('Marathi recap 106', 'VAANI', 'माझ्या ऑर्डरमध्ये काय काय आहे?', guestB)).spoken)
    .toMatch(/3 × Tea.*2 × Water bottle 500 ml.*₹250/u);
  for (const forbidden of ['रूम 106 चं बिल किती झालं आहे?', 'माझा ऑर्डर रूम 106 ला पाठवा.',
    'रूम 106 च्या ऑर्डरमध्ये काय आहे?', 'रूम 106 ची ऑर्डर कुठे आहे?']) {
    expect(await marathi('Marathi cross-stay access', 'VAANI', forbidden)).toMatchObject({ status: 'failed' });
  }
  expect((await state()).orders.map(({ room }) => room)).toEqual(['104', '106']);
  const visibleA = (await view(guest)).state.orders;
  const visibleB = (await view(guestB)).state.orders;
  expect(visibleA.map(({ id }: { id: string }) => id)).toEqual([first.id]);
  expect(visibleB.map(({ id }: { id: string }) => id)).toEqual([second.id]);
  expect(await manual(guest, { type: 'BILLING', action: { kind: 'room-charge', orderId: second.id, stayId: stayB.stayId } })).toBe(false);
  expect(await manual(guest, { type: 'CHANGE_ROOM', id: first.id, room: '106' })).toBe(false);
  await tickGround();
  expect(queueOverview(await state(), 'robot_1').pending.map(({ room }) => room)).toEqual(['104', '106']);
  expect((await marathi('Marathi queue', 'MAYA', 'ग्राउंड फ्लोअरवर किती ऑर्डर बाकी आहेत?')).spoken).toMatch(/2 ऑर्डर.*104.*106/u);
  expect((await marathi('Marathi queue', 'Worker', 'सगळ्यात आधी कोणती ऑर्डर तयार करायची?')).spoken).toMatch(/सर्वप्रथम.*104.*106/u);
  const claim = async (cookie: string, orderId: string) => {
    const reply = await post({ op: 'worker-request', requestId: randomUUID(),
      action: { kind: 'claim', type: 'order', id: orderId } }, cookie);
    return (await reply.json()).applied;
  };
  expect((await marathi('Packing before claim', 'Worker', 'रूम 104 साठी काय पॅक करायचे?')).spoken).not.toMatch(/Sandwich|Coffee/u);
  expect(await claim(worker, first.id)).toBe(true);
  expect(await claim(workerB, first.id)).toBe(false);
  expect((await marathi('Priority after first claim', 'Worker', 'सगळ्यात आधी कोणती ऑर्डर तयार करायची?', workerB)).spoken)
    .toMatch(/सर्वप्रथम.*106/u);
  expect(await claim(workerB, second.id)).toBe(true);
  const packA = await marathi('Packing 104', 'Worker', 'रूम 104 साठी काय पॅक करायचे?');
  const packB = await marathi('Packing 106', 'Worker', 'रूम 106 साठी काय पॅक करायचे?', workerB);
  expect(packA.spoken).toMatch(/104.*2 × Sandwich.*2 × Coffee/u);
  expect(packB.spoken).toMatch(/106.*3 × Tea.*2 × Water bottle 500 ml/u);
  const owned = queueOverview(await state(), 'robot_1').pending;
  expect(owned[0].items).toMatch(/2 × Sandwich.*2 × Coffee/u);
  expect(owned[1].items).toMatch(/3 × Tea.*2 × Water bottle/u);
  console.log('Marathi packing replies', JSON.stringify({ packA: packA.spoken, packB: packB.spoken }));

  async function finish(order: typeof first, other: typeof first, workerCookie: string, guestCookie: string, wrongGuest: string,
    nextRoom?: string, oldDock?: Parameters<typeof tickGround>[0]) {
    await tickGround();
    const start = await tickGround();
    expect(start).toMatchObject({ order: order.id, destination: order.room, robot: 'robot_1' });
    const reserved = (await state()).orders.filter(({ assignment }) => assignment?.robotId === 'robot_1');
    expect(reserved.map(({ id }) => id)).toEqual([order.id]);
    const force = { type: 'ASSIGN_ORDER', id: other.id, robotId: 'robot_1', missionId: randomUUID() };
    expect(await manual(staff, force)).toBe(false);
    if (nextRoom) expect(await manual(workerB, force)).toBe(false);
    const handover = { type: 'CONFIRM_HANDOVER', id: order.id, missionId: start.mission };
    expect(await manual(guestCookie, handover)).toBe(false);
    if (oldDock) {
      expect(await tickGround(oldDock)).toBeNull();
      expect((await state()).orders.find(({ id }) => id === order.id)?.assignment?.id).toBe(start.mission);
      expect(await manual(guestCookie, { ...handover, missionId: oldDock.mission })).toBe(false);
    }
    const load = { mission: start.mission, destination: order.room, ready: false };
    await tickGround({ ...load, phase: 'WAITING_FOR_LOAD', step: 'load', handoff: true, lid: 1 });
    const loadAction = { type: 'CONFIRM_LOAD', id: order.id, missionId: start.mission };
    expect(await manual(workerCookie === worker ? workerB : worker, loadAction)).toBe(false);
    expect(await manual(workerCookie, loadAction)).toBe(true);
    expect(await tickGround({ ...load, phase: 'WAITING_FOR_LOAD', step: 'load', handoff: true, lid: 1 })).toMatchObject({ command: 'load' });
    const loaded = { load_confirmed: true };
    await tickGround({ ...load, phase: 'NAVIGATING_TO_ROOM', step: 'navigating', lid: 0, facts: loaded });
    await tickGround({ ...load, phase: 'WAITING_FOR_COLLECTION', step: 'collection', handoff: true, lid: 1, facts: loaded });
    expect((await state()).orders.find(({ id }) => id === order.id)).toMatchObject({ phase: 'ARRIVED', collected: false });
    expect(await manual(wrongGuest, handover)).toBe(false);
    expect(await manual(guestCookie, handover)).toBe(true);
    expect(await manual(guestCookie, handover)).toBe(false);
    expect(await tickGround({ ...load, phase: 'WAITING_FOR_COLLECTION', step: 'collection', handoff: true, lid: 1, facts: loaded }))
      .toMatchObject({ command: 'collect' });
    const collected = { ...loaded, collection_confirmed: true };
    await tickGround({ ...load, phase: 'RETURNING', step: 'navigating', lid: 0, facts: collected });
    const duringReturn = await state();
    expect(duringReturn.orders.find(({ id }) => id === order.id)).toMatchObject({ phase: 'RETURNING', collected: true });
    expect(duringReturn.orders.find(({ id }) => id === other.id)?.assignment).toBeUndefined();
    if (nextRoom) {
      expect(queueOverview(duringReturn, 'robot_1').pending.map(({ room }) => room)).toEqual([nextRoom]);
      expect(await manual(workerB, force)).toBe(false);
      expect(await tickGround({ ...load, sample: 1, ready: true, facts: { ...collected, mission_complete: true } })).toBeNull();
      expect((await state()).orders.find(({ id }) => id === order.id)?.phase).toBe('RETURNING');
    }
    await tickGround({ ...load, ready: true, facts: { ...collected, mission_complete: true } });
    expect((await state()).orders.find(({ id }) => id === order.id)).toMatchObject({ phase: 'DONE', collected: true, ros: { stage: 'docked' } });
    const snapshot = fileDatabase().prepare('SELECT snapshot FROM ros_station WHERE id = 1').get() as { snapshot: string };
    const dock = JSON.parse(snapshot.snapshot);
    const afterDock = await state();
    await tickGround({ ...dock, automatic: false });
    expect(await state()).toEqual(afterDock);
    return dock;
  }
  const firstDock = await finish(first, second, worker, guest, guestB, '106');
  const secondDock = await finish(second, first, workerB, guestB, guest, undefined, firstDock);
  expect(firstDock.mission).not.toBe(secondDock.mission);
  const final = await state();
  expect(final.orders).toHaveLength(2);
  expect(queueOverview(final, 'robot_1')).toMatchObject({ active: undefined, pending: [] });
  expect(fileDatabase().prepare('SELECT scope, order_id, mission FROM ros_station WHERE id = 1').get())
    .toEqual({ scope: null, order_id: null, mission: null });
  expect(stayCharges(final.billing, actor.stayId)).toMatchObject([{ amountPaise: 46000, status: 'room' }]);
  expect(stayCharges(final.billing, stayB.stayId)).toMatchObject([{ amountPaise: 25000, status: 'room' }]);
  expect(outstanding(stayCharges(final.billing, actor.stayId)) + outstanding(stayCharges(final.billing, stayB.stayId))).toBe(71000);
  const after = inventoryFor(final).items;
  for (const [id, units] of [['sandwich', 2], ['coffee', 2], ['tea', 3], ['water-bottle', 2]] as const) {
    expect(before[id].quantity - after[id].quantity).toBe(units);
  }
  console.log('Robot 1 completed two distinct missions in order 104 → 106. Both reservations released; ₹710 posted.');
}, 25000);

test('Concurrent claims and competing Robot 1 reservations follow the stored queue order', async () => {
  const { marathi, guestB, worker, workerB, tickGround, manual } = await checkInFriends();
  await Promise.all([
    marathi('Race: room 104 draft', 'VAANI', 'दोन Coffee पाठवा.'),
    marathi('Race: room 106 draft', 'VAANI', 'दोन Sandwich पाठवा.', guestB),
  ]);
  const confirm = 'हो, ऑर्डर कन्फर्म करा आणि रूमच्या बिलात जोडा.';
  expect((await marathi('Race: room 106 paid first', 'VAANI', confirm, guestB)).status).toBe('completed');
  expect((await marathi('Race: room 104 paid second', 'VAANI', confirm)).status).toBe('completed');
  const [first, second] = (await state()).orders;
  await withDatabase(({ state }) => { state.orders[1].createdAt = state.orders[0].createdAt; });
  await tickGround();
  const claim = async (cookie: string, id: string) => (await (await post({ op: 'worker-request', requestId: randomUUID(),
    action: { kind: 'claim', type: 'order', id } }, cookie)).json()).applied;
  const claims = await Promise.all([claim(worker, first.id), claim(workerB, first.id)]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  const winner = claims[0] ? worker : workerB;
  const other = claims[0] ? workerB : worker;
  expect((await state()).orders[0].claimedBy).toBe(claims[0] ? 'worker' : 'worker-b');
  expect(await claim(other, second.id)).toBe(true);
  expect(queueOverview(await state(), 'robot_1').pending.map(({ room }) => room)).toEqual(['106', '104']);
  const assign = (id: string) => ({ type: 'ASSIGN_ORDER', id, robotId: 'robot_1', missionId: randomUUID() });
  await Promise.all([tickGround(), tickGround(), manual(winner, assign(first.id)), manual(other, assign(second.id))]);
  const final = await state();
  expect(final.orders.filter(({ assignment }) => assignment?.robotId === 'robot_1').map(({ id }) => id)).toEqual([first.id]);
  expect((await tickGround()).order).toBe(first.id);
});

test('Concurrent confirmations by different stays cannot oversell a shared SKU', async () => {
  const { guestB, marathi, actor, stayB } = await checkInFriends();
  await withDatabase(({ state }) => { inventoryFor(state).items.sandwich.quantity = 3; });
  const initial = await state();
  const prompts = 'दोन सॅंडविच आणि एक Coffee पाठवा.';
  const quotes = await Promise.all([
    marathi('Stock race 104', 'VAANI', prompts), marathi('Stock race 106', 'VAANI', prompts, guestB),
  ]);
  expect(quotes.every(({ pending }) => pending?.description.includes('₹380'))).toBe(true);
  const confirm = 'हो, ऑर्डर कन्फर्म करा आणि रूमच्या बिलात जोडा.';
  const confirmations = await Promise.all([
    marathi('Stock confirmation race 104', 'VAANI', confirm),
    marathi('Stock confirmation race 106', 'VAANI', confirm, guestB),
  ]);
  expect(confirmations.filter(({ status }) => status === 'completed')).toHaveLength(1);
  const final = await state();
  expect(final.orders).toHaveLength(1);
  expect(final.orders[0].items).toEqual(['sandwich', 'sandwich', 'coffee']);
  expect(inventoryFor(final).items.sandwich.quantity).toBe(1);
  expect(inventoryFor(initial).items.coffee.quantity - inventoryFor(final).items.coffee.quantity).toBe(1);
  const charges = [...stayCharges(final.billing, actor.stayId), ...stayCharges(final.billing, stayB.stayId)];
  expect(charges).toMatchObject([{ amountPaise: 38000, status: 'room', stayId: final.orders[0].stayId }]);
});

test.each([
  ['en-IN', 'Bring two mooncakes and one Coffee.', 'Confirm.'],
  ['hi-IN', 'दो मूनकेक और एक Coffee भेज दो।', 'हाँ, कन्फर्म कर दो।'],
  ['gu-IN', 'બે મૂનકેક અને એક Coffee મોકલો.', 'હા, કન્ફર્મ કરો.'],
  ['mr-IN', 'दोन मूनकेक आणि एक Coffee पाठवा.', 'हो, कन्फर्म करा.'],
  ['ta-IN', '௨ மூன்கேக் மற்றும் ஒரு Coffee வேண்டும்.', 'ஆம், உறுதி செய்யுங்கள்.'],
] as const)('%s preserves partial lines without accepting confirmation until resolved', async (locale, request, confirm) => {
  const { say, guest } = await checkInFriends();
  const initial = await state();
  const partial = await say('Partial order', 'VAANI', request, locale);
  expect(partial).toMatchObject({ status: 'missing' });
  expect(partial.pending).toBeUndefined();
  expect((await say('Partial confirmation', 'VAANI', confirm, locale)).status).toBe('missing');
  const direct = await post({ op: 'turn', turn: { locale, turnId: randomUUID(), confirm: randomUUID() } }, guest);
  expect(direct.status).toBe(200);
  expect((await direct.json()).result.status).toBe('missing');
  expect(await state()).toEqual(initial);
  const clarified = await say('Partial product resolution', 'VAANI', 'Sandwich instead.', locale);
  expect(clarified.pending?.description).toMatch(/1 × Coffee.*2 × Sandwich.*₹380/u);
  expect(await state()).toEqual(initial);
  expect((await say('Resolved quote confirmation', 'VAANI', confirm, locale)).status).toBe('completed');
  expect((await state()).orders[0].items).toEqual(['coffee', 'sandwich', 'sandwich']);
});

test('Dropping an unresolved line creates a new reduced preview that still needs consent', async () => {
  const { marathi } = await checkInFriends();
  expect((await marathi('Reduced quote setup', 'VAANI', 'दोन Coffee आणि एक मूनकेक पाठवा.')).status).toBe('missing');
  expect((await marathi('Reduced quote', 'VAANI', 'उरलेल्या वस्तू वगळा.')).pending?.description).toMatch(/2 × Coffee.*₹160/u);
  expect((await state()).orders).toHaveLength(0);
  expect((await marathi('Reduced quote confirmation', 'VAANI', 'हो, कन्फर्म करा.')).status).toBe('completed');
  expect((await state()).orders[0].items).toEqual(['coffee', 'coffee']);
});

test.each([
  ['en-IN', 'Can you bring one sandwich and two coffees?', 'Confirm this order and charge it to my room.', 'What’s in my order?'],
  ['hi-IN', 'मुझे एक Sandwich और दो कॉफी भेज दो।', 'हाँ, ऑर्डर कन्फर्म कर दो और कमरे के बिल में जोड़ दो।', 'मेरे ऑर्डर में क्या है?'],
  ['gu-IN', 'એક Sandwich અને બે કૉફી મોકલો.', 'હા, ઓર્ડર કન્ફર્મ કરો અને રૂમના બિલમાં ઉમેરો.', 'મારા ઓર્ડરમાં શું છે?'],
  ['mr-IN', 'एक सँडविच आणि २ Coffee आणून द्या.', 'हो, ऑर्डर निश्चित करा आणि खोलीच्या बिलात टाका.', 'माझ्या ऑर्डरमध्ये कोणत्या वस्तू आहेत?'],
  ['ta-IN', 'எனக்கு ஒரு Sandwich மற்றும் இரண்டு Coffee வேண்டும்.', 'ஆம், ஆர்டரை உறுதி செய்யுங்கள் மற்றும் அறைக் கட்டணத்தில் சேர்க்கவும்.', 'என் ஆர்டரில் என்ன இருக்கிறது?'],
] as const)('%s confirms a multi-item order with room billing and can read back the saved lines', async (locale, request, approve, recap) => {
  const { say, actor } = await checkInFriends();
  const draft = await say('Compound parity draft', 'VAANI', request, locale);
  expect(draft.pending?.description).toMatch(/1 × Sandwich.*2 × Coffee.*₹310/u);
  const confirmation = await say('Compound parity approval', 'VAANI', approve, locale);
  expect(confirmation.status).toBe('completed');
  const saved = await state();
  expect(stayCharges(saved.billing, actor.stayId)).toMatchObject([{ amountPaise: 31000, status: 'room' }]);
  const response = await say('Compound parity recap', 'VAANI', recap, locale);
  expect(response.spoken).toMatch(/1 × Sandwich.*2 × Coffee.*₹310/u);
  expect(response.link?.reference).toBe(saved.orders[0].id);
  expect(await state()).toEqual(saved);
});
