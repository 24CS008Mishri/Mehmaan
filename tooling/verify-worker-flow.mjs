import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const port = process.env.PAL_TEST_PORT || '3018';
const base = `http://127.0.0.1:${port}`;
const receptionBase = `http://hotel.localhost:${port}`;
const guestBase = `http://localhost:${port}`;
const evidence = process.env.MEHMAAN_PHASE6_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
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
    PAL_DB_PATH: join(mkdtempSync(join(tmpdir(), 'mehmaan-hotel-')), 'hotel.sqlite'),
    PAL_RECEPTION_PASSWORD: password, PAL_WORKER_ACCOUNTS: JSON.stringify({ alex: workerHash }),
    GROQ_API_KEY: '', SARVAM_API_KEY: '', RESEND_API_KEY: 'mock-resend-key', PAL_EMAIL_FROM: 'Mehmaan <stays@example.com>',
    MEHMAAN_MOCK_GUEST_EMAIL: '1', MEHMAAN_BLOCK_SPEECH_NETWORK: '1', NEXT_TELEMETRY_DISABLED: '1',
    MEHMAAN_CORE_ENABLED: 'false', MEHMAAN_SIMULATION: '',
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
    '--host-resolver-rules=MAP hotel.localhost 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${receptionBase}`, '--no-proxy-server',
    '--disable-background-networking', '--renderer-process-limit=2', '--js-flags=--max-old-space-size=180'] });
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

  await reception.goto(receptionBase);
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
  const guestInvite = await checkIn('102');
  const neighborInvite = await checkIn('101');
  console.log('Reception created two independent fixture stays.');
  const guestEmails = reception.getByRole('region', { name: 'Guest emails' });
  for (const room of ['102', '101']) {
    await guestEmails.getByRole('row').filter({ hasText: `guest-${room}@example.com` }).getByText('Sent', { exact: true }).waitFor();
  }
  for (const invite of [guestInvite, neighborInvite]) {
    const url = new URL(invite.link);
    assert.equal(url.origin, receptionBase);
    assert.equal(url.pathname, '/guest');
  }
  await reception.getByLabel('Find a room').fill('101');
  await reception.getByRole('region', { name: 'Room directory', exact: true })
    .getByRole('cell', { name: '102', exact: true }).waitFor({ state: 'detached' });
  await reception.getByLabel('Find a room').clear();
  async function verifyReplay(page) {
    const replay = page.getByRole('region', { name: 'Ground-floor simulation', exact: true });
    await heading(replay, 'Ground-floor delivery simulation').waitFor();
    const canvas = replay.locator('canvas[data-view="ground"][data-pose]:not([data-pose=""])');
    await canvas.waitFor();
    await button(replay, 'Play delivery').waitFor();
    await replay.getByRole('slider', { name: 'Delivery playback time' }).fill('39');
    await replay.getByText(/Waiting for collection/u).waitFor();
    await page.waitForFunction(() => {
      const frame = document.querySelector('[aria-label="Ground-floor simulation"] canvas[data-view="ground"]');
      const [x, y, , lid] = (frame?.dataset.pose ?? '').split(',').map(Number);
      return Math.hypot(x - 5.42, y - 4.10) < .15 && lid > 1;
    }, null, { timeout: 10_000 });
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
  await neighbor.close();
  console.log('Both guest sessions are signed in and isolated.');
  if (evidence) {
    await link(guest, 'VAANI').click();
    await button(guest, 'Type instead').click();
    await guest.getByLabel('Type your request').fill('Send two coffees without sugar, one paneer sandwich and two towels.');
    await button(guest, 'Send').click();
    const preview = guest.getByRole('region', { name: 'Order preview' });
    await preview.getByText('without sugar', { exact: true }).waitFor();
    console.log('VAANI rendered the mobile compound quote.');
    await preview.screenshot({ path: join(evidence, 'vaani-compound-preview.png'), animations: 'disabled', timeout: 15_000 });
    await button(guest, 'Cancel action').click();
    await guest.getByLabel('VAANI captions').getByText('Cancelled.', { exact: true }).waitFor();
  }
  await link(guest, 'Menu').click();
  await button(guest.getByRole('article', { name: 'Towel', exact: true }), 'Review order').click();
  await button(guest, 'Confirm order').click();
  await guest.getByText('Complimentary order received.', { exact: true }).waitFor();
  await link(guest, 'My Fleet').click();

  await worker.goto(base);
  await button(worker, 'Worker sign-in').click();
  await worker.getByLabel('Worker username').fill('alex');
  await worker.getByLabel('Worker password').fill(password);
  await button(worker, 'Sign in').click();
  await heading(worker, 'Request Queue').waitFor();
  await button(worker, 'Assistant').click();
  await button(worker, 'Use manual mode').click();
  await button(worker, 'Tap to speak').click();
  await worker.evaluate(() => {
    const words = Object.assign([{ transcript: 'What requests are waiting?' }], { isFinal: true });
    window.workerMic.onresult({ results: [words] });
  });
  await button(worker, 'Done speaking').click();
  await worker.getByLabel('Worker Assistant captions').getByText('1 waiting request. Room 102.', { exact: true }).waitFor();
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
  await worker.getByLabel('Search requests').fill('101');
  await worker.getByText('No requests match these filters.', { exact: true }).waitFor();
  await worker.getByLabel('Search requests').clear();
  await button(worker, 'Claim request').click();
  await heading(worker, 'Prepare & Load').waitFor();
  assert.equal(await button(worker, 'Assign food robot').count(), 0);
  await button(worker, 'Return to queue').click();
  assert.equal((await api(guest)).state.orders[0].assignment, undefined);
  await link(reception, 'Rooms').click();
  await button(reception.getByRole('row').filter({ has: reception.getByRole('cell', { name: '102', exact: true }) }), 'Check out').click();
  await button(reception, 'Confirm checkout').click();
  await heading(guest, 'Guest sign-in').waitFor();
  await guestEmails.getByRole('row').filter({ hasText: /Thank you and bill.*guest-102@example\.com/u }).getByText('Sent', { exact: true }).waitFor();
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
  const nextInvite = await checkIn('102');
  assert.notEqual(nextInvite.code, guestInvite.code);
  assert.notEqual(nextInvite.link, guestInvite.link);
  assert.notEqual(nextInvite.pattern, guestInvite.pattern);
  await guest.goto(nextInvite.link);
  assert.equal(await guest.getByLabel('Check-in code').inputValue(), nextInvite.code);
  await button(guest, 'Sign in').click();
  await link(guest, 'My Fleet').click();
  assert.equal((await api(guest)).state.orders.length, 0);

  const room101 = reception.getByRole('row').filter({ has: reception.getByRole('cell', { name: '101', exact: true }) });
  await button(room101, 'Issue guest code').click();
  await button(reception, 'Send new invite').click();
  await reception.getByRole('img', { name: 'Guest sign-in QR code for room 101', exact: true }).waitFor();
  const room101Link = await reception.getByLabel('Guest sign-in link').inputValue();
  assert.equal((await api(guest)).actor.room, '102');
  await guest.goto(room101Link);
  await heading(guest, 'Guest sign-in').waitFor();
  await button(guest, 'Sign in').click();
  await link(guest, 'My Fleet').click();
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
  await verifyReplay(reception);
  console.log('Guest invites and inline email content passed, including room switching, checkout, the delivery preview, and Worker claims.');
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  server.kill();
  await browser?.close();
}
