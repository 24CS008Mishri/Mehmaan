import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const port = process.env.PAL_TEST_PORT || '3018';
const hindiJourney = process.argv.includes('--family-hindi');
const familyJourney = hindiJourney || process.argv.includes('--family');
const verifyWebgl = process.argv.includes('--verify-webgl');
const familyRoom = '102';
const databasePath = join(mkdtempSync(join(tmpdir(), 'mehmaan-hotel-')), 'hotel.sqlite');
const base = `http://127.0.0.1:${port}`;
const receptionBase = familyJourney ? base : `http://hotel.test:${port}`;
const guestBase = `http://localhost:${port}`;
const evidence = process.env.MEHMAAN_PHASE6_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
const password = randomBytes(32).toString('base64url');
const workerHash = createHash('sha256').update(password).digest('hex');
const bridgeToken = randomBytes(32).toString('hex');
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync);
const server = spawn(process.execPath, ['--require', resolve('tooling/block-pal-network.cjs'),
  'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port], {
  env: {
    ...process.env, PAL_MODE: 'demo', PAL_ACCESS_MODE: 'hotel', PAL_DATABASE_URL: '', PAL_GUEST_APP_URL: guestBase,
    PAL_SERVICE_ORCHESTRATION: '0',
    PAL_DB_PATH: databasePath,
    MEHMAAN_SIMULATION: familyJourney ? 'ros102' : '', MEHMAAN_BRIDGE_TOKEN: bridgeToken,
    PAL_RECEPTION_PASSWORD: password, PAL_WORKER_ACCOUNTS: JSON.stringify({ alex: workerHash }),
    GROQ_API_KEY: '', SARVAM_API_KEY: '', RESEND_API_KEY: 'mock-resend-key', PAL_EMAIL_FROM: 'Mehmaan <stays@example.com>',
    MEHMAAN_MOCK_GUEST_EMAIL: '1', MEHMAAN_BLOCK_SPEECH_NETWORK: '1', NEXT_TELEMETRY_DISABLED: '1',
    MEHMAAN_CORE_ENABLED: 'false',
  },
});
let logs = '';
let startError;
server.on('error', (error) => { startError = error; });
server.stdout.on('data', (chunk) => { logs += chunk; });
server.stderr.on('data', (chunk) => { logs += chunk; });
let browser;
let verifiedMission;
const button = (page, name) => page.getByRole('button', { name, exact: true });
const link = (page, name) => page.getByRole('link', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const api = (page, body) => page.evaluate(async (command) => {
  const response = await fetch('/api/pal', command ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
  } : undefined);
  return response.json();
}, body);

async function typeRequest(page, role, text, expected) {
  const field = page.getByRole('textbox', { name: 'Type your request', exact: true });
  if (!await field.isVisible()) {
    if (await button(page, 'Use manual mode').isVisible()) await button(page, 'Use manual mode').click();
    if (!await field.isVisible()) await button(page, 'Type instead').click();
  }
  await field.fill(text);
  await button(page, 'Send').click();
  const answer = page.getByLabel(`${role} captions`).getByText(expected);
  await answer.waitFor();
  console.log(`${role}: ${await answer.innerText()}`);
}

async function hindiRequest(page, role, text, ...expected) {
  if (await button(page, 'Use manual mode').isVisible()) await button(page, 'Use manual mode').click();
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('hi-IN');
  const field = page.getByRole('textbox', { name: 'Type your request', exact: true });
  if (!await field.isVisible()) await button(page, 'Type instead').click();
  await field.fill(text);
  const reply = page.waitForResponse((response) => response.url().endsWith('/api/pal') &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.turn?.transcript === text);
  await button(page, 'Send').click();
  const outcome = await (await reply).json();
  assert.ok(outcome.result, JSON.stringify(outcome.error));
  await page.getByLabel(`${role} captions`).getByText(outcome.result.spoken, { exact: true }).waitFor();
  console.log(JSON.stringify({ role, prompt: text, reply: outcome.result.spoken, status: outcome.result.status }));
  assert.match(outcome.result.spoken, /[\u0900-\u097f]/u, `${role} must reply in Hindi`);
  for (const pattern of expected) assert.match(outcome.result.spoken, pattern);
  return outcome;
}

function seedFamilyFolio() {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec('PRAGMA busy_timeout=4000; BEGIN IMMEDIATE');
    const doc = JSON.parse(database.prepare('SELECT payload FROM pal_state WHERE id = 2').get().payload);
    const stay = doc.state.billing.stays[familyRoom];
    const id = 'family-lodging-fixture';
    doc.state.billing.charges[id] = { id, orderId: id, stayId: stay.id, amountPaise: 245000,
      lines: [], status: 'room', createdAt: new Date().toISOString() };
    database.prepare('UPDATE pal_state SET payload = ? WHERE id = 2').run(JSON.stringify(doc));
    database.exec('COMMIT');
  } finally {
    database.close();
  }
}

// Feed the production bridge valid controller observations without requiring ROS or Gazebo in CI.
const bridgeBoot = randomUUID().replaceAll('-', '');
let bridgeSequence = 0;
async function withTestBridge(run) {
  const controller = new AbortController();
  let next;
  let snapshot = { robotId: 'robot_1', boot: bridgeBoot, routes: ['101', familyRoom],
    destination: null, mission: '', phase: 'DOCKED', step: 'idle', ready: true, fresh: true,
    handoff: false, pose: [-0.88, -0.4, 3.14], lid: 0, battery: 85, facts: {},
    ...(hindiJourney && { automatic: true }) };
  const samples = (async () => {
    while (!controller.signal.aborted) {
      bridgeSequence++;
      const response = await fetch(base + '/api/pal', { method: 'POST', headers: {
        Authorization: `Bearer ${bridgeToken}`, 'Content-Type': 'application/json',
      }, body: JSON.stringify({ op: 'ros-tick', snapshot: { ...snapshot, sample: bridgeSequence, sim_s: bridgeSequence / 4 } }) });
      assert.equal(response.status, 200, response.ok ? undefined : await response.text());
      next = (await response.json()).next;
      await pause(250);
    }
  })();
  async function waitCommand(name) {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (next?.command.split('/')[0] === name) return next;
      await pause(250);
    }
    throw new Error(`ROS bridge did not issue ${name}.`);
  }
  try {
    return await Promise.race([samples, run({ waitCommand, update: (changes) => { snapshot = { ...snapshot, ...changes }; } })]);
  } finally {
    controller.abort();
    await samples;
  }
}

async function waitForServer() {
  for (let attempt = 0; attempt < 90; attempt++) {
    if (startError) throw startError;
    if (server.exitCode !== null) throw new Error('Start the test after building Mehmaan.');
    const response = await fetch(`${base}/api/pal`).catch(() => undefined);
    if (response?.status === 401) return;
    await pause(200);
  }
  throw new Error('The hotel test server did not start.');
}

async function guestSignIn(page, code) {
  await page.goto(base + '/login');
  await page.getByLabel('Check-in code').fill(code);
  await button(page, 'Sign in').click();
  await link(page, 'My Fleet').waitFor();
}

try {
  await waitForServer();
  browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--host-resolver-rules=MAP hotel.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${receptionBase}`, '--no-proxy-server',
    '--disable-background-networking', '--renderer-process-limit=2', '--js-flags=--max-old-space-size=180',
    ...(familyJourney && !verifyWebgl ? ['--disable-webgl'] : [])] });
  const reception = await browser.newPage();
  const worker = await browser.newPage();
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const neighbor = await browser.newPage();
  for (const page of [reception, worker, guest, neighbor]) page.setDefaultTimeout(60_000);
  await worker.addInitScript(() => {
    window.SpeechRecognition = class {
      start() { window.workerMic = this; this.onstart?.(); }
      stop() { this.onend?.(); }
      abort() { this.onend?.(); }
    };
  });

  await reception.goto(receptionBase + '/login', { waitUntil: 'domcontentloaded' });
  await button(reception, 'Reception sign-in').click();
  await reception.getByLabel('Reception password').fill(password);
  await button(reception, 'Sign in').click();
  await heading(reception, 'Rooms').waitFor();
  async function checkIn(room) {
    const row = reception.getByRole('row').filter({ has: reception.getByRole('cell', { name: room, exact: true }) });
    await button(row, 'Check in').click();
    await reception.getByRole('textbox', { name: 'Guest email', exact: true }).fill(`guest-${room}@example.com`);
    await button(reception, 'Check in and send email').click();
    await reception.getByLabel(`Guest check-in code for room ${room}`).waitFor();
    const qr = reception.getByRole('img', { name: `Guest sign-in QR code for room ${room}`, exact: true });
    await qr.waitFor();
    const pattern = await qr.locator('path').last().getAttribute('d');
    assert.ok(pattern, 'The guest QR code should have a rendered pattern');
    return { code: await reception.getByLabel(`Guest check-in code for room ${room}`).inputValue(),
      link: await reception.getByLabel('Guest sign-in link').inputValue(), pattern };
  }
  const checkInGuests = async () => [await checkIn(familyRoom), await checkIn('101')];
  const [guestInvite, neighborInvite] = familyJourney ? await withTestBridge(checkInGuests) : await checkInGuests();
  const guestEmails = reception.getByRole('region', { name: 'Guest emails' });
  for (const room of [familyRoom, '101']) {
    await guestEmails.getByRole('row').filter({ hasText: `guest-${room}@example.com` })
      .getByText(familyJourney ? 'Failed' : 'Sent', { exact: true }).waitFor();
  }
  for (const invite of [guestInvite, neighborInvite]) {
    const url = new URL(invite.link);
    assert.equal(url.origin, receptionBase);
    assert.equal(url.pathname, '/guest');
  }
  await reception.getByLabel('Find a room').fill('101');
  await reception.getByRole('region', { name: 'Room directory', exact: true })
    .getByRole('cell', { name: familyRoom, exact: true }).waitFor({ state: 'detached' });
  await reception.getByLabel('Find a room').clear();
  async function verifyReplay(page) {
    const replay = page.getByRole('region', { name: 'Ground-floor simulation', exact: true });
    await heading(replay, 'Ground-floor delivery simulation').waitFor();
    if (familyJourney && !verifyWebgl) return;
    await button(replay, 'Play delivery').waitFor();
    await replay.getByRole('slider', { name: 'Delivery playback time' }).fill('39');
    await replay.getByText(/Waiting for collection/u).waitFor();
    const canvas = replay.locator('canvas[data-view="ground"][data-pose]:not([data-pose=""])');
    await canvas.waitFor();
    await page.waitForFunction(() => {
      const frame = document.querySelector('[aria-label="Ground-floor simulation"] canvas[data-view="ground"]');
      const [x, y, , lid] = (frame?.dataset.pose ?? '').split(',').map(Number);
      return Math.hypot(x - 5.42, y - 4.10) < .15 && lid > 1;
    }, null, { timeout: 10_000 });
  }
  await reception.goto(`${receptionBase}/login?tab=fleet`);
  if (familyJourney) {
    const hotelView = reception.getByRole('region', { name: 'Live hotel view' });
    await hotelView.waitFor();
    if (verifyWebgl) {
      const canvas = hotelView.locator('canvas');
      await canvas.waitFor({ state: 'visible' });
      const renderer = await canvas.evaluate((element) => {
        const context = element.getContext('webgl2');
        return context && { width: context.drawingBufferWidth, height: context.drawingBufferHeight, lost: context.isContextLost() };
      });
      assert.ok(renderer && !renderer.lost && renderer.width > 0 && renderer.height > 0, 'Expected a live WebGL drawing buffer');
      console.log('Three.js browser smoke: Fleet canvas mounted with a live WebGL drawing buffer.');
    }
  } else {
    await heading(reception, 'Ground-floor delivery simulation').waitFor();
    await reception.locator('canvas[data-camera="overview"]').waitFor();
  }
  const stock = await api(reception, { op: 'manual', requestId: randomUUID(), action: {
    type: 'INVENTORY', action: { kind: 'adjust', id: 'towel', revision: 0, movement: { kind: 'receive', quantity: 1 },
      at: new Date().toISOString(), source: 'Staff dashboard' },
  } });
  assert.equal(stock.applied, true);
  await Promise.all([(async () => {
    await guest.goto(guestInvite.link);
    assert.equal(await guest.getByLabel('Check-in code').inputValue(), guestInvite.code);
    assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await button(guest, 'Sign in').click();
    await link(guest, 'My Fleet').waitFor();
    assert.equal(new URL(guest.url()).hash, '');
  })(), guestSignIn(neighbor, neighborInvite.code)]);
  await link(neighbor, 'My Fleet').click();
  assert.equal((await api(neighbor)).state.orders.length, 0);
  if (!familyJourney) await neighbor.close();
  if (familyJourney) {
    seedFamilyFolio();
    for (const [id, quantity, pricePaise] of [['water-bottle', 12, 2000], ['coffee', 6, 8000], ['tea', 8, 7000]]) {
      const response = await api(reception, { op: 'manual', requestId: randomUUID(), action: {
        type: 'INVENTORY', action: { kind: 'adjust', id, revision: 0, movement: { kind: 'correct', quantity },
          ...(hindiJourney && { pricePaise }), at: new Date().toISOString(), reason: 'Family scenario opening stock', source: 'Staff dashboard' },
      } });
      assert.equal(response.applied, true);
    }
    const before = (await api(reception)).state;
    const counts = ['water-bottle', 'coffee', 'tea'];
    const quantities = (state) => counts.map((id) => state.inventory.items[id].quantity);
    const startingStock = quantities(before);
    assert.deepEqual(startingStock, [12, 6, 8]);
    if (hindiJourney) {
      assert.equal((await api(guest)).actor.room, familyRoom);
      await link(reception, 'MAYA').click();
      await hindiRequest(reception, 'MAYA', 'रूम नंबर 102 की जानकारी बताओ।', /102/u, /सक्रिय/u);
      await link(guest, 'VAANI').click();
      await hindiRequest(guest, 'VAANI', 'नमस्ते, हम अभी होटल में आए हैं। होटल का वाई-फाई कैसे इस्तेमाल करें और चेकआउट कितने बजे है?',
        /नमस्ते|स्वागत/u, /Mehmaan_Guest/u, /11\s*AM/u);
      const ambiguous = await hindiRequest(guest, 'VAANI', 'हमें तीन छोटी पानी की बोतलें, एक कॉफी और एक चाय चाहिए।', /Chai.*₹25/u, /Tea.*₹70/u);
      assert.equal(ambiguous.result.status, 'missing');
      assert.equal(ambiguous.result.pending, undefined);
      const quote = await hindiRequest(guest, 'VAANI', '₹70 वाली Tea चाहिए।', /₹210/u);
      assert.equal(quote.result.status, 'pending');
      const review = await hindiRequest(guest, 'VAANI', 'इन सबका कितना होगा?', /₹60/u, /₹80/u, /₹70/u, /₹210/u);
      assert.equal(review.result.pending.id, quote.result.pending.id);
      assert.deepEqual(quantities((await api(reception)).state), startingStock);
      assert.equal((await api(reception)).state.orders.length, 0);
      const confirmation = await hindiRequest(guest, 'VAANI', 'हाँ, ऑर्डर कन्फर्म कर दो।');
      assert.ok(confirmation.result.receipts.some(({ tab }) => tab === 'orders'));
      const ordered = (await api(reception)).state;
      assert.equal(ordered.orders.length, 1);
      assert.deepEqual(ordered.orders[0].items, ['water-bottle', 'water-bottle', 'water-bottle', 'coffee', 'tea']);
      assert.equal(ordered.orders[0].total, 210);
      assert.deepEqual(quantities(ordered), [9, 5, 7]);
      assert.equal(ordered.escalations.length, 0);
      const charge = () => api(reception).then(({ state }) => Object.values(state.billing.charges).find(({ orderId }) => orderId === ordered.orders[0].id));
      assert.equal((await charge()).status, 'choice');
      await hindiRequest(guest, 'VAANI', 'इसका पैसा हमारे कमरे के बिल में जोड़ देना।', /₹210/u, /₹2,660/u);
      assert.equal((await charge()).status, 'room');
      const service = await hindiRequest(guest, 'VAANI', 'और हमारे कमरे का एसी भी ठीक से काम नहीं कर रहा, किसी को भेज दीजिए।');
      assert.equal(service.result.status, 'pending');
      const filed = await hindiRequest(guest, 'VAANI', 'हाँ, एसी की शिकायत दर्ज कर दो।');
      assert.doesNotMatch(filed.result.spoken, /Is there anything else/u);
      const ticket = (await api(reception)).state.escalations[0];
      assert.equal(ticket.issue.key, 'air-conditioning');
      assert.equal(ticket.room, familyRoom);
      assert.match(ticket.originalText, /ठीक से काम नहीं कर रहा/u);
      await hindiRequest(guest, 'VAANI', 'मेरा ऑर्डर कब तक आएगा?', /प्रतीक्षा|तैयार/u);
    } else {
      await link(guest, 'VAANI').click();
      await typeRequest(guest, 'VAANI', 'Hi, what’s the Wi-Fi network and when is checkout?', /Mehmaan_Guest.*11 AM/u);
      await typeRequest(guest, 'VAANI', 'We could use something hot to drink after the trip.', /tea.*coffee/iu);
      await typeRequest(guest, 'VAANI', 'Hi, we just checked in. We’re really tired. Send three small water bottles and two coffees. Also, the AC isn’t cooling properly.', /₹240.*air conditioning.*both/iu);
      await typeRequest(guest, 'VAANI', 'Actually, my daughter wants tea instead of one coffee.', /one coffee.*one tea.*₹210.*both/iu);
      await typeRequest(guest, 'VAANI', 'One less small water bottle.', /two .*water bottles.*₹190.*both/iu);
      await typeRequest(guest, 'VAANI', 'Make that three small water bottles.', /three .*water bottles.*₹210.*both/iu);
      await guest.getByRole('region', { name: 'Room-service order' }).getByText('₹210', { exact: true }).waitFor();
      await guest.getByRole('region', { name: 'Maintenance ticket' }).getByText('Awaiting confirmation', { exact: true }).waitFor();
      const preview = (await api(reception)).state;
      assert.deepEqual(quantities(preview), startingStock);
      assert.equal(preview.orders.length, 0);
      assert.equal(preview.escalations.length, 0);
      await typeRequest(guest, 'VAANI', 'Yes, and add the food and drinks to my room bill.', /₹210.*₹2,660.*submitted.*maintenance request/iu);
      const receipt = guest.getByRole('region', { name: 'Room bill updated' });
      for (const amount of ['₹2,450', '+ ₹210', '₹2,660']) await receipt.getByText(amount, { exact: true }).waitFor();
      const placed = (await api(reception)).state;
      assert.equal(placed.orders.length, 1);
      assert.equal(placed.escalations.length, 1);
      assert.deepEqual(quantities(placed), [9, 5, 7]);
      const order = placed.orders[0];
      assert.deepEqual(order.items, ['water-bottle', 'water-bottle', 'water-bottle', 'coffee', 'tea']);
      assert.equal(placed.escalations[0].status, 'Open');
      assert.deepEqual(Object.values(placed.billing.charges).filter(({ orderId }) => orderId === order.id)
        .map(({ amountPaise, status }) => [amountPaise, status]), [[21000, 'room']]);
      await link(reception, 'MAYA').click();
      await typeRequest(reception, 'MAYA', `What’s the outstanding balance for room ${familyRoom}?`, new RegExp(`Room ${familyRoom} owes ₹2,660`, 'u'));
    }
    await reception.goto(`${receptionBase}/login?tab=rooms`);
  } else {
    await link(guest, 'Menu').click();
    await button(guest.getByRole('article', { name: 'Towel', exact: true }), 'Review order').click();
    await button(guest, 'Confirm order').click();
    await guest.getByText('Complimentary order received.', { exact: true }).waitFor();
  }
  await link(guest, 'My Fleet').click();

  await worker.goto(base + '/login');
  await button(worker, 'Worker sign-in').click();
  await worker.getByLabel('Worker username').fill('alex');
  await worker.getByLabel('Worker password').fill(password);
  await button(worker, 'Sign in').click();
  await heading(worker, 'My Day').waitFor();
  await worker.getByRole('navigation', { name: 'Worker dashboard' }).getByRole('button', { name: /^Request Queue\b/u }).click();
  await heading(worker, 'Request Queue').waitFor();
  if (familyJourney) {
    const workerView = await api(worker);
    assert.equal(workerView.actor.role, 'worker');
    assert.equal(workerView.state.billing, undefined);
  }
  await button(worker, 'Assistant').click();
  if (hindiJourney) {
    await hindiRequest(worker, 'Worker Assistant', 'रूम 102 के लिए क्या-क्या पैक करना है?', /कोई ऑर्डर नहीं मिला/u);
    await worker.getByRole('navigation', { name: 'Worker dashboard' }).getByRole('button', { name: /^Request Queue\b/u }).click();
  } else {
  if (await button(worker, 'Use manual mode').isVisible()) await button(worker, 'Use manual mode').click();
  await button(worker, 'Tap to speak').click();
  await worker.evaluate(() => {
    const words = Object.assign([{ transcript: 'What requests are waiting?' }], { isFinal: true });
    window.workerMic.onresult({ results: [words] });
  });
  await button(worker, 'Done speaking').click();
  const waiting = worker.getByLabel('Worker Assistant captions').getByText(familyJourney ? /^2 waiting requests\./u : '1 waiting request. Room 102.');
  await waiting.waitFor();
  if (familyJourney) console.log(`Worker Assistant: ${await waiting.innerText()}`);
  console.log('Mocked Worker microphone reached the authenticated request queue.');
  if (evidence) {
    await link(reception, 'MAYA').click();
    await button(reception, 'Type instead').click();
    await reception.getByLabel('Type your request').fill('Will we have enough water bottles tomorrow?');
    await button(reception, 'Send').click();
    await reception.getByLabel('MAYA captions').getByText(/Tomorrow.s outlook is unavailable/u).waitFor();
    await reception.screenshot({ path: join(evidence, 'maya-stock-outlook.png') });
  }
  await button(worker, 'Open Request Queue').click();
  }
  await worker.getByLabel('Search requests').fill('101');
  await worker.getByText('No requests match these filters.', { exact: true }).waitFor();
  await worker.getByLabel('Search requests').clear();
  await button(familyJourney ? worker.getByRole('row').filter({ hasText: /coffee/iu }) : worker, 'Claim request').click();
  await heading(worker, 'Prepare & Load').waitFor();
  if (familyJourney) {
    await button(worker, 'Assistant').click();
    if (hindiJourney) await hindiRequest(worker, 'Worker Assistant', 'रूम 102 के लिए क्या-क्या पैक करना है?', /102.*3 × .*500 ml.*1 × Coffee.*1 × Tea/u);
    else {
    await button(worker, 'Tap to speak').click();
    await worker.evaluate((room) => {
      const words = Object.assign([{ transcript: `What do I need to load for room ${room}?` }], { isFinal: true });
      window.workerMic.onresult({ results: [words] });
    }, familyRoom);
    await button(worker, 'Done speaking').click();
    const packing = worker.getByLabel('Worker Assistant captions').getByText(/3 × .*water.*500 ml.*1 × coffee.*1 × tea/iu);
    await packing.waitFor();
    console.log(`Worker Assistant: ${await packing.innerText()}`);
    }
    await button(worker, 'Open Prepare & Load').click();
    await withTestBridge(async ({ waitCommand, update }) => {
      if (!hindiJourney) await button(worker, 'Assign food robot').click();
      const start = await waitCommand('start_if');
      assert.equal(start.destination, familyRoom);
      assert.equal(start.robot, 'robot_1');
      verifiedMission = start.mission;
      const delivery = guest.getByRole('article', { name: `Delivery for ${start.order}`, exact: true });
      const dock = [-0.88, -0.4, 3.14];
      update({ destination: familyRoom, mission: start.mission, phase: 'WAITING_FOR_LOAD', step: 'load', ready: false,
        handoff: true, pose: [0.2, -0.4, 3.14], lid: 1 });
      const workerQueueUrl = worker.url();
      await link(worker, `Open Room ${familyRoom} simulation`).click();
      await button(worker, 'Confirm bin loaded').click();
      assert.equal((await waitCommand('load')).mission, start.mission);
      update({ phase: 'NAVIGATING_TO_ROOM', step: 'navigating', handoff: false, lid: 0, pose: [1.5, -0.4, 0], facts: { load_confirmed: true } });
      await delivery.getByText('On the way', { exact: true }).waitFor();
      const transit = (await api(reception)).state.orders[0];
      assert.equal(transit.assignment.robotId, 'robot_1');
      assert.equal(transit.assignment.loadConfirmed, true);
      assert.equal(transit.phase, 'EN_ROUTE');
      assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      update({ phase: 'WAITING_FOR_COLLECTION', step: 'collection', handoff: true, lid: 1 });
      await button(delivery, 'Confirm items collected').waitFor();
      const arrived = (await api(guest)).state;
      assert.equal(arrived.orders[0].phase, 'ARRIVED');
      assert.ok(!arrived.orders[0].collected);
      assert.equal(arrived.escalations[0].status, 'Open');
      assert.equal((await api(neighbor)).state.orders.length, 0);
      await link(guest, 'VAANI').click();
      if (hindiJourney) await hindiRequest(guest, 'VAANI', 'क्या मेरा ऑर्डर कमरे के बाहर आ गया है?', /पहुँच/u, /My Fleet/u);
      else await typeRequest(guest, 'VAANI', 'The robot is outside my room. Does that mean my order is completed?', /arrived.*collection.*My Fleet/iu);
      assert.ok(!(await api(guest)).state.orders[0].collected);
      await link(guest, 'My Fleet').click();
      await button(delivery, 'Confirm items collected').click();
      assert.equal((await waitCommand('collect')).mission, start.mission);
      update({ phase: 'DOCKED', step: 'idle', ready: true, handoff: false, pose: dock, lid: 0,
        facts: { load_confirmed: true, collection_confirmed: true, mission_complete: true } });
      await delivery.getByText('Docking verified', { exact: true }).waitFor();
      assert.equal((await api(reception)).state.orders[0].collected, true);
      await worker.goto(workerQueueUrl);
    });
    await button(worker, 'Completed').click();
    await worker.getByRole('row').filter({ hasText: /102.*coffee.*Completed/iu }).waitFor();
    const openMaintenance = (await api(guest)).state.escalations[0];
    assert.equal(openMaintenance.status, 'Open');
    await worker.getByRole('navigation', { name: 'Worker dashboard' }).getByRole('button', { name: /^Request Queue\b/u }).click();
    const ticketRow = `Request ${openMaintenance.id.slice(0, 8)}`;
    await button(worker.getByRole('row').filter({ hasText: ticketRow }), 'Claim request').click();
    await worker.getByLabel('Resolution note').fill('Cleared the AC filter and verified that cold air is flowing.');
    await worker.getByLabel('I confirm the issue is resolved.').check();
    await button(worker, 'Mark complete').click();
    await button(worker, 'Completed').click();
    await worker.getByRole('row').filter({ hasText: ticketRow }).getByText('Completed', { exact: true }).waitFor();
    console.log('Worker dashboard: AC request completed with a repair note.');
    await link(guest, 'VAANI').click();
    if (hindiJourney) {
      await link(reception, 'MAYA').click();
      await hindiRequest(reception, 'MAYA', 'रूम 102 का कुल बिल कितना है?', /102/u, /₹2,660/u);
      await hindiRequest(guest, 'VAANI', 'मेरा पूरा बिल बताओ।', /₹2,450/u, /₹210/u, /₹2,660/u, /बकाया/u);
    } else {
      await typeRequest(guest, 'VAANI', 'What’s the status of my AC maintenance request?', /marked it resolved/iu);
      await typeRequest(guest, 'VAANI', 'My cab is waiting. Please check me out.', /Before completing checkout.*₹2,660.*resolved/iu);
    }
    assert.ok(!(await api(guest)).state.billing.stays[familyRoom].checkedOutAt);
    await link(guest, 'Room bill').click();
    await button(guest, 'Pay ₹2,660 online').click();
    await button(guest, 'Simulate successful payment').click();
    await heading(guest, 'Payment recorded').waitFor();
    await guest.getByRole('status').getByText(/Outstanding balance ₹0/u).waitFor();
    await button(guest, 'Done').click();
    if (hindiJourney) {
      await reception.goto(`${receptionBase}/login?tab=rooms`);
      await button(reception.getByRole('row').filter({ has: reception.getByRole('cell', { name: familyRoom, exact: true }) }), 'Check out').click();
      await button(reception, 'Confirm checkout').click();
    } else {
      await link(guest, 'VAANI').click();
      await typeRequest(guest, 'VAANI', 'Everything is paid. I’m ready to leave.', /₹0.*confirm your checkout/iu);
      const checkoutResponse = guest.waitForResponse((response) => response.url().endsWith('/api/pal') &&
        response.request().method() === 'POST' && response.request().postDataJSON()?.turn?.confirm);
      await button(guest, 'Confirm').click();
      const confirmation = await (await checkoutResponse).json();
      assert.match(confirmation.result.spoken, /Your checkout is complete/u);
      console.log(`VAANI: ${confirmation.result.spoken}`);
      await reception.goto(`${receptionBase}/login?tab=rooms`);
    }
  } else {
    assert.equal(await button(worker, 'Assign food robot').count(), 0);
    await button(worker, 'Return to queue').click();
    assert.equal((await api(guest)).state.orders[0].assignment, undefined);
    await reception.goto(`${receptionBase}/login?tab=rooms`);
    await button(reception.getByRole('row').filter({ has: reception.getByRole('cell', { name: familyRoom, exact: true }) }), 'Check out').click();
    await button(reception, 'Confirm checkout').click();
  }
  await heading(guest, 'Guest sign-in').waitFor();
  if (familyJourney) {
    const closed = (await api(reception)).state;
    assert.ok(closed.billing.stays[familyRoom].checkedOutAt);
    assert.equal(closed.orders.length, 1);
    const [order] = closed.orders;
    assert.equal(order.total, 210);
    assert.deepEqual(order.lines.map(({ itemId, quantity }) => [itemId, quantity]), [['water-bottle', 3], ['coffee', 1], ['tea', 1]]);
    if (hindiJourney) assert.deepEqual(order.lines.map(({ unitPaise }) => unitPaise), [2000, 8000, 7000]);
    assert.equal(order.phase, 'DONE');
    assert.equal(order.collected, true);
    assert.equal(order.assignment, undefined);
    assert.equal(order.ros.mission, verifiedMission);
    assert.equal(order.ros.stage, 'docked');
    assert.equal(closed.escalations.length, 1);
    assert.equal(closed.escalations[0].status, 'Resolved');
    const settlements = Object.values(closed.billing.attempts).filter(({ status, purpose }) => status === 'paid' && purpose === 'folio');
    assert.deepEqual(settlements.map(({ amountPaise }) => amountPaise), [266000]);
    const charges = Object.values(closed.billing.charges).filter(({ stayId }) => stayId === order.stayId);
    assert.equal(charges.length, 2);
    assert.deepEqual(charges.filter(({ orderId }) => orderId === order.id).map(({ amountPaise }) => amountPaise), [21000]);
    assert.ok(charges.every(({ status, paymentId }) => status === 'paid' && paymentId === settlements[0].id));
    assert.match(closed.escalations[0].resolution.note, /verified that cold air is flowing/u);
    if (hindiJourney) assert.match(closed.escalations[0].originalText, /ठीक से काम नहीं कर रहा/u);
    assert.doesNotMatch(logs, /MEHMAAN_BLOCKED_VIDEO_NETWORK|MEHMAAN_BLOCKED_SPEECH_NETWORK/u);
    console.log(hindiJourney ? 'The strict Hindi scenario reached the expected final hotel state without conversational recovery.' :
      'Family journey passed, including shared ledger, simulator, collection, maintenance, and checkout.');
  }
  const cleaning = worker.getByRole('region', { name: 'Housekeeping queue' }).getByRole('listitem').filter({ hasText: 'Room 102' });
  await button(worker, 'Assistant').click();
  await button(worker, 'Type instead').click();
  const draft = worker.getByLabel('Type your request');
  await draft.fill('Which rooms need cleaning on the ground floor?');
  await button(worker, 'Send').click();
  await worker.getByLabel('Worker Assistant captions').getByText(/Room 102, pending/u).waitFor();
  await draft.fill('Assign me the first one.');
  await button(worker, 'Send').click();
  await worker.getByRole('region', { name: 'Task preview' }).getByRole('heading', { name: 'Review housekeeping claim' }).waitFor();
  if (evidence) await worker.screenshot({ path: join(evidence, 'worker-housekeeping-claim.png') });
  await button(worker, 'Confirm').click();
  await worker.getByLabel('Worker Assistant captions').getByText('Room 102 cleaning is assigned to you.', { exact: true }).waitFor();
  console.log('Worker resolved the ordinal and confirmed a claim against the current housekeeping queue.');
  await button(worker, 'Open Request Queue').click();
  await button(cleaning, 'Confirm room cleaned').click();
  const inspection = reception.getByRole('region', { name: 'Housekeeping queue' }).getByRole('listitem').filter({ hasText: 'Room 102' });
  await button(inspection, 'Confirm inspection and release').click();
  await guestEmails.getByRole('row').filter({ hasText: new RegExp(`Thank you and bill.*guest-${familyRoom}@example\\.com`, 'u') }).getByText('Sent', { exact: true }).waitFor();
  const nextInvite = familyJourney ? await withTestBridge(() => checkIn(familyRoom)) : await checkIn(familyRoom);
  assert.notEqual(nextInvite.code, guestInvite.code);
  assert.notEqual(nextInvite.link, guestInvite.link);
  assert.notEqual(nextInvite.pattern, guestInvite.pattern);
  await guest.goto(nextInvite.link);
  assert.equal(await guest.getByLabel('Check-in code').inputValue(), nextInvite.code);
  await button(guest, 'Sign in').click();
  await link(guest, 'My Fleet').click();
  assert.equal((await api(guest)).state.orders.length, 0);

  const room101 = reception.getByRole('row').filter({ has: reception.getByRole('cell', { name: '101', exact: true }) });
  async function reissueNeighborInvite() {
    await button(room101, 'Issue guest code').click();
    await button(reception, 'Send new invite').click();
    await reception.getByRole('img', { name: 'Guest sign-in QR code for room 101', exact: true }).waitFor();
    return reception.getByLabel('Guest sign-in link').inputValue();
  }
  const room101Link = familyJourney ? await withTestBridge(reissueNeighborInvite) : await reissueNeighborInvite();
  assert.equal((await api(guest)).actor.room, familyRoom);
  await guest.goto(room101Link);
  await heading(guest, 'Guest sign-in').waitFor();
  await button(guest, 'Sign in').click();
  await link(guest, 'My Fleet').click();
  if (familyJourney) await button(guest, 'Recorded delivery').click();
  await verifyReplay(guest);
  assert.equal((await api(guest)).actor.room, '101');
  await guest.goto(room101Link);
  await button(guest, 'Sign in').click();
  await guest.getByRole('alert').filter({ hasText: /expired, or already used/u }).waitFor();
  assert.equal(await link(guest, 'My Fleet').count(), 0);
  const legacyLink = new URL('/', room101Link);
  legacyLink.hash = new URL(room101Link).hash;
  await guest.goto(legacyLink.href);
  await heading(guest, 'Guest sign-in').waitFor();
  assert.equal(await link(guest, 'My Fleet').count(), 0);
  await link(reception, 'Fleet').click();
  if (familyJourney) await button(reception, 'Recorded delivery').click();
  await verifyReplay(reception);
  console.log('Guest invites and inline email content passed, including room switching, checkout, the delivery preview, and Worker claims.');
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  server.kill();
  await browser?.close();
}
