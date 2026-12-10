import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const port = process.env.PAL_TEST_PORT || '3018';
const familyJourney = process.argv.includes('--family');
const databasePath = join(mkdtempSync(join(tmpdir(), 'mehmaan-hotel-')), 'hotel.sqlite');
const base = `http://127.0.0.1:${port}`;
const receptionBase = `http://hotel.test:${port}`;
const guestBase = `http://localhost:${port}`;
const password = randomBytes(32).toString('base64url');
const workerHash = createHash('sha256').update(password).digest('hex');
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync);
const server = spawn(process.execPath, ['--require', resolve('tooling/block-pal-network.cjs'),
  'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port], {
  env: {
    ...process.env, PAL_MODE: 'demo', PAL_ACCESS_MODE: 'hotel', PAL_DATABASE_URL: '', PAL_GUEST_APP_URL: guestBase,
    PAL_DB_PATH: databasePath,
    PAL_RECEPTION_PASSWORD: password, PAL_WORKER_ACCOUNTS: JSON.stringify({ alex: workerHash }),
    GROQ_API_KEY: '', SARVAM_API_KEY: '', RESEND_API_KEY: 'mock-resend-key', PAL_EMAIL_FROM: 'Mehmaan <stays@example.com>',
    MEHMAAN_MOCK_GUEST_EMAIL: '1', MEHMAAN_BLOCK_SPEECH_NETWORK: '1', NEXT_TELEMETRY_DISABLED: '1',
  },
});
let logs = '';
let startError;
server.on('error', (error) => { startError = error; });
server.stdout.on('data', (chunk) => { logs += chunk; });
server.stderr.on('data', (chunk) => { logs += chunk; });
let browser;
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

function seedFamilyFolio() {
  const database = new DatabaseSync(databasePath);
  try {
    database.exec('PRAGMA busy_timeout=4000; BEGIN IMMEDIATE');
    const doc = JSON.parse(database.prepare('SELECT payload FROM pal_state WHERE id = 2').get().payload);
    const stay = doc.state.billing.stays['1002'];
    const id = 'family-lodging-fixture';
    doc.state.billing.charges[id] = { id, orderId: id, stayId: stay.id, amountPaise: 245000,
      lines: [], status: 'room', createdAt: new Date().toISOString() };
    database.prepare('UPDATE pal_state SET payload = ? WHERE id = 2').run(JSON.stringify(doc));
    database.exec('COMMIT');
  } finally {
    database.close();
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
  await page.goto(base);
  await page.getByLabel('Check-in code').fill(code);
  await button(page, 'Sign in').click();
  await link(page, 'My Fleet').waitFor();
}

try {
  await waitForServer();
  browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--host-resolver-rules=MAP hotel.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${receptionBase}`, '--no-proxy-server'] });
  const reception = await browser.newPage();
  const worker = await browser.newPage();
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const neighbor = await browser.newPage();
  for (const page of [reception, worker, guest, neighbor]) page.setDefaultTimeout(60_000);
  await reception.addInitScript(() => {
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, transfer) {
      if (message.type === 'view-pose' && message.robotId === 'robot_1') window.receptionSimulatorPose = message.pose;
      return transfer ? postMessage.call(this, message, transfer) : postMessage.call(this, message);
    };
  });
  await worker.addInitScript(() => {
    window.SpeechRecognition = class {
      start() { window.workerMic = this; this.onstart?.(); }
      stop() { this.onend?.(); }
      abort() { this.onend?.(); }
    };
  });

  await reception.goto(receptionBase);
  await button(reception, 'Reception sign-in').click();
  await reception.getByLabel('Reception password').fill(password);
  await button(reception, 'Sign in').click();
  await heading(reception, 'Rooms').waitFor();
  await reception.getByLabel('Room number').fill('1001');
  await button(reception, 'Add room').click();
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
  const guestInvite = await checkIn('1002');
  const neighborInvite = await checkIn('1001');
  const guestEmails = reception.getByRole('region', { name: 'Guest emails' });
  for (const room of ['1002', '1001']) {
    await guestEmails.getByRole('row').filter({ hasText: `guest-${room}@example.com` }).getByText('Sent', { exact: true }).waitFor();
  }
  for (const invite of [guestInvite, neighborInvite]) {
    const url = new URL(invite.link);
    assert.equal(url.origin, receptionBase);
    assert.equal(url.pathname, '/guest');
  }
  await reception.getByLabel('Find a room').fill('1001');
  await reception.getByRole('region', { name: 'Room directory', exact: true })
    .getByRole('cell', { name: '1002', exact: true }).waitFor({ state: 'detached' });
  await reception.getByLabel('Find a room').clear();
  await reception.goto(`${receptionBase}/?tab=fleet`);
  const robot = reception.getByRole('article', { name: 'Robot 1', exact: true });
  await robot.getByText('Offline', { exact: true }).waitFor();
  await robot.locator('canvas').waitFor({ state: 'visible' });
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
  await neighbor.getByText('There are no orders for this room yet.', { exact: true }).waitFor();
  if (familyJourney) {
    seedFamilyFolio();
    for (const [id, quantity] of [['water-bottle', 12], ['coffee', 6], ['tea', 8]]) {
      const response = await api(reception, { op: 'manual', requestId: randomUUID(), action: {
        type: 'INVENTORY', action: { kind: 'adjust', id, revision: 0, movement: { kind: 'correct', quantity },
          at: new Date().toISOString(), reason: 'Family scenario opening stock', source: 'Staff dashboard' },
      } });
      assert.equal(response.applied, true);
    }
    const before = (await api(reception)).state;
    const counts = ['water-bottle', 'coffee', 'tea'];
    const quantities = (state) => counts.map((id) => state.inventory.items[id].quantity);
    const startingStock = quantities(before);
    assert.deepEqual(startingStock, [12, 6, 8]);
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
    await typeRequest(reception, 'MAYA', 'What’s the outstanding balance for room 1002?', /Room 1002 owes ₹2,660\./u);
    await reception.goto(`${receptionBase}/?tab=fleet`);
  } else {
    await link(guest, 'Menu').click();
    await button(guest.getByRole('article', { name: 'Towel', exact: true }), 'Review order').click();
    await button(guest, 'Confirm order').click();
    await guest.getByText('Complimentary order received.', { exact: true }).waitFor();
  }
  await link(guest, 'My Fleet').click();

  await worker.goto(base);
  await button(worker, 'Worker sign-in').click();
  await worker.getByLabel('Worker username').fill('alex');
  await worker.getByLabel('Worker password').fill(password);
  await button(worker, 'Sign in').click();
  await heading(worker, 'Request Queue').waitFor();
  if (familyJourney) {
    const workerView = await api(worker);
    assert.equal(workerView.actor.role, 'worker');
    assert.equal(workerView.state.billing, undefined);
  }
  await button(worker, 'Assistant').click();
  await button(worker, 'Use manual mode').click();
  await button(worker, 'Tap to speak').click();
  await worker.evaluate(() => {
    const words = Object.assign([{ transcript: 'What requests are waiting?' }], { isFinal: true });
    window.workerMic.onresult({ results: [words] });
  });
  await button(worker, 'Done speaking').click();
  const waiting = worker.getByLabel('Worker Assistant captions').getByText(familyJourney ? /^2 waiting requests\./u : '1 waiting request. Room 1002.');
  await waiting.waitFor();
  if (familyJourney) console.log(`Worker Assistant: ${await waiting.innerText()}`);
  await button(worker, 'Open Request Queue').click();
  await worker.getByLabel('Search requests').fill('1001');
  await worker.getByText('No requests match these filters.', { exact: true }).waitFor();
  await worker.getByLabel('Search requests').clear();
  await button(familyJourney ? worker.getByRole('row').filter({ hasText: /coffee/iu }) : worker, 'Claim request').click();
  await heading(worker, 'Prepare & Load').waitFor();
  if (familyJourney) {
    await button(worker, 'Assistant').click();
    await button(worker, 'Tap to speak').click();
    await worker.evaluate(() => {
      const words = Object.assign([{ transcript: 'What do I need to load for room 1002?' }], { isFinal: true });
      window.workerMic.onresult({ results: [words] });
    });
    await button(worker, 'Done speaking').click();
    const packing = worker.getByLabel('Worker Assistant captions').getByText(/3 × .*water.*500 ml.*1 × coffee.*1 × tea/iu);
    await packing.waitFor();
    console.log(`Worker Assistant: ${await packing.innerText()}`);
    await button(worker, 'Open Prepare & Load').click();
  }
  await worker.getByRole('option', { name: 'Robot 1', exact: true }).waitFor({ state: 'attached' });
  await worker.getByLabel('Available robots').selectOption('robot_1');
  await button(worker, 'Assign robot').click();
  await button(worker, 'Confirm loaded and send').click();
  await guest.getByText('On the way', { exact: true }).waitFor();
  await guest.locator('ol[aria-label="Delivery progress"] [aria-current="step"]').filter({ hasText: 'In transit' }).waitFor();
  assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  await robot.getByText('Room 1002', { exact: true }).waitFor();
  await robot.locator('canvas').waitFor({ state: 'visible' });
  const fleetSnapshot = await api(reception);
  assert.ok(fleetSnapshot.fleet[0].scene?.joints.length, 'Reception should receive the active simulator pose');
  await reception.waitForFunction(() => window.receptionSimulatorPose?.joints[0] > 0.1);
  assert.equal(await button(reception, 'Confirm loaded and send').count(), 0);
  if (familyJourney) {
    await button(guest, 'Confirm items collected').waitFor();
    let snapshot = (await api(guest)).state;
    assert.equal(snapshot.orders[0].phase, 'ARRIVED');
    assert.ok(!snapshot.orders[0].collected);
    assert.equal(snapshot.escalations[0].status, 'Open');
    await link(guest, 'VAANI').click();
    await typeRequest(guest, 'VAANI', 'The robot is outside my room. Does that mean my order is completed?', /arrived.*collection.*My Fleet/iu);
    snapshot = (await api(guest)).state;
    assert.ok(!snapshot.orders[0].collected);
    await link(guest, 'My Fleet').click();
  }
  await button(guest, 'Confirm items collected').click();
  await guest.getByText('Delivered', { exact: true }).waitFor();
  await robot.getByText('Available at desk', { exact: true }).waitFor();
  await neighbor.getByText('There are no orders for this room yet.', { exact: true }).waitFor();
  await button(worker, 'Completed').click();
  await worker.getByRole('row').filter({ hasText: familyJourney ? /1002.*coffee.*Completed/iu : /1002.*Towel.*Completed/u }).waitFor();
  if (familyJourney) {
    assert.equal((await api(guest)).state.escalations[0].status, 'Open');
    await worker.getByRole('navigation', { name: 'Worker dashboard' }).getByRole('button', { name: /^Request Queue\b/u }).click();
    await button(worker.getByRole('row').filter({ hasText: /AC isn’t cooling properly/u }), 'Claim request').click();
    await worker.getByLabel('Resolution note').fill('Cleared the AC filter and verified that cold air is flowing.');
    await worker.getByLabel('I confirm the issue is resolved.').check();
    await button(worker, 'Mark complete').click();
    await button(worker, 'Completed').click();
    await worker.getByRole('row').filter({ hasText: /AC isn’t cooling properly.*Completed/u }).waitFor();
    console.log('Worker dashboard: AC request completed with a repair note.');
    await link(guest, 'VAANI').click();
    await typeRequest(guest, 'VAANI', 'What’s the status of my AC maintenance request?', /marked it resolved/iu);
    await typeRequest(guest, 'VAANI', 'My cab is waiting. Please check me out.', /Before completing checkout.*₹2,660.*resolved/iu);
    assert.ok(!(await api(guest)).state.billing.stays['1002'].checkedOutAt);
    await link(guest, 'Room bill').click();
    await button(guest, 'Pay ₹2,660 online').click();
    await button(guest, 'Simulate successful payment').click();
    await heading(guest, 'Payment recorded').waitFor();
    await guest.getByRole('status').getByText(/Outstanding balance ₹0/u).waitFor();
    await button(guest, 'Done').click();
    await link(guest, 'VAANI').click();
    await typeRequest(guest, 'VAANI', 'Everything is paid. I’m ready to leave.', /₹0.*confirm your checkout/iu);
    const checkoutResponse = guest.waitForResponse((response) => response.url().endsWith('/api/pal') &&
      response.request().method() === 'POST' && response.request().postDataJSON()?.turn?.confirm);
    await button(guest, 'Confirm').click();
    const confirmation = await (await checkoutResponse).json();
    assert.match(confirmation.result.spoken, /Your checkout is complete/u);
    console.log(`VAANI: ${confirmation.result.spoken}`);
    await reception.goto(`${receptionBase}/?tab=rooms`);
  } else {
    await reception.goto(`${receptionBase}/?tab=rooms`);
    await button(reception.getByRole('row').filter({ has: reception.getByRole('cell', { name: '1002', exact: true }) }), 'Check out').click();
    await button(reception, 'Confirm checkout').click();
  }
  await heading(guest, 'Guest sign-in').waitFor();
  if (familyJourney) {
    const closed = (await api(reception)).state;
    assert.ok(closed.billing.stays['1002'].checkedOutAt);
    assert.equal(closed.orders.length, 1);
    assert.equal(closed.orders[0].collected, true);
    assert.equal(closed.escalations.length, 1);
    assert.equal(closed.escalations[0].status, 'Resolved');
    const settlements = Object.values(closed.billing.attempts).filter(({ status, purpose }) => status === 'paid' && purpose === 'folio');
    assert.deepEqual(settlements.map(({ amountPaise }) => amountPaise), [266000]);
    assert.doesNotMatch(logs, /MEHMAAN_BLOCKED_VIDEO_NETWORK|MEHMAAN_BLOCKED_SPEECH_NETWORK/u);
    console.log('Family journey passed, including shared ledger, simulator, collection, maintenance, and checkout.');
  }
  await guestEmails.getByRole('row').filter({ hasText: /Thank you and bill.*guest-1002@example\.com/u }).getByText('Sent', { exact: true }).waitFor();
  const nextInvite = await checkIn('1002');
  assert.notEqual(nextInvite.code, guestInvite.code);
  assert.notEqual(nextInvite.link, guestInvite.link);
  assert.notEqual(nextInvite.pattern, guestInvite.pattern);
  await guest.goto(nextInvite.link);
  assert.equal(await guest.getByLabel('Check-in code').inputValue(), nextInvite.code);
  await button(guest, 'Sign in').click();
  await link(guest, 'My Fleet').click();
  await guest.getByText('There are no orders for this room yet.', { exact: true }).waitFor();

  const room1001 = reception.getByRole('row').filter({ has: reception.getByRole('cell', { name: '1001', exact: true }) });
  await button(room1001, 'Issue guest code').click();
  await button(reception, 'Send new invite').click();
  await reception.getByRole('img', { name: 'Guest sign-in QR code for room 1001', exact: true }).waitFor();
  const room1001Link = await reception.getByLabel('Guest sign-in link').inputValue();
  assert.equal((await api(guest)).actor.room, '1002');
  await guest.goto(room1001Link);
  await heading(guest, 'Guest sign-in').waitFor();
  await button(guest, 'Sign in').click();
  await link(guest, 'My Fleet').click();
  await guest.getByText('Your room 1001', { exact: true }).waitFor();
  assert.equal((await api(guest)).actor.room, '1001');
  await guest.goto(room1001Link);
  await button(guest, 'Sign in').click();
  await guest.getByRole('alert').filter({ hasText: /expired, or already used/u }).waitFor();
  assert.equal(await link(guest, 'My Fleet').count(), 0);
  const legacyLink = new URL('/', room1001Link);
  legacyLink.hash = new URL(room1001Link).hash;
  await guest.goto(legacyLink.href);
  await heading(guest, 'Guest sign-in').waitFor();
  assert.equal(await link(guest, 'My Fleet').count(), 0);
  console.log('Guest invites and inline email content passed, including room switching, checkout, and robot delivery.');
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
