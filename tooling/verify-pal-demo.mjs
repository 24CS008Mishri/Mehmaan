import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const port = process.env.PAL_TEST_PORT || '3014';
const base = `http://127.0.0.1:${port}`;
const guard = resolve('tooling/block-pal-network.cjs');
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
const server = spawn(process.execPath, ['--require', guard, 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port], {
  env: {
    ...process.env, MEHMAAN_SIMULATION: '', PAL_ACCESS_MODE: 'demo', PAL_MODE: 'demo', PAL_DATABASE_URL: '',
    PAL_DB_PATH: join(mkdtempSync(join(tmpdir(), 'mehmaan-demo-')), 'demo.sqlite'),
    TAVUS_GUEST_API_KEY: 'guest-sentinel', TAVUS_STAFF_API_KEY: 'staff-sentinel',
    TAVUS_GUEST_PAL_ID: 'guest-sentinel', TAVUS_STAFF_PAL_ID: 'staff-sentinel', GROQ_API_KEY: '', SARVAM_API_KEY: '',
    NEXT_TELEMETRY_DISABLED: '1',
  },
});
let serverOutput = '';
server.stdout.on('data', (chunk) => { serverOutput += chunk; });
server.stderr.on('data', (chunk) => { serverOutput += chunk; });
let browser;
const network = [];
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

try {
  for (let i = 0; i < 90; i++) {
    if (server.exitCode !== null) throw new Error(serverOutput || 'Demo server exited');
    const response = await fetch(base + '/api/pal').catch(() => null);
    if (response?.ok) break;
    if (i === 89) throw new Error('Demo server did not start. Build first.\n' + serverOutput);
    await pause(200);
  }
  browser = await chromium.launch({ executablePath, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const staff = await browser.newContext({ serviceWorkers: 'block' });
  const guest = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const context of [staff, guest]) {
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (/(?:tavus(?:api)?\.com|tavus\.io|daily\.co|daily\.video)$/iu.test(url.hostname)) {
        network.push(url.hostname);
        return route.abort();
      }
      return route.continue();
    });
    await context.addInitScript(() => {
      window.palMics = [];
      window.palMicAborts = 0;
      window.palLoginShown = false;
      new MutationObserver(() => {
        if (document.querySelector('.pal-login')) window.palLoginShown = true;
      }).observe(document, { childList: true, subtree: true });
      window.SpeechRecognition = class {
        constructor() { window.palMics.push(this); }
        start() { this.onstart?.(); }
        stop() { this.onend?.(); }
        abort() { window.palMicAborts++; }
      };
    });
  }
  const s = await staff.newPage();
  const g = await guest.newPage();
  for (const page of [s, g]) page.on('pageerror', (error) => errors.push(error.message));
  async function dashboard(page, role) {
    await page.getByRole('heading', { name: role === 'staff' ? 'MAYA · Staff Operations' : 'VAANI · Guest Front Desk', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.palLoginShown), false);
    assert.equal(await button(page, 'Start video call').isDisabled(), true);
    if (await button(page, 'Use manual mode').count()) await button(page, 'Use manual mode').click();
  }
  async function openDemo(page) {
    await page.goto(base + '/login');
    await dashboard(page, 'guest');
    await page.locator('.talk-top').getByText('Room 102', { exact: true }).waitFor();
  }
  await openDemo(s);
  await button(s, 'Staff').click();
  await dashboard(s, 'staff');
  await openDemo(g);
  const blocked = await staff.request.post(base + '/api/pal', { data: { op: 'live-start', explicit: true } });
  assert.equal(blocked.status(), 403);
  async function send(page, message) {
    if (!(await page.getByLabel('Type your request', { exact: true }).count())) await button(page, 'Type instead').click();
    await page.getByLabel('Type your request', { exact: true }).fill(message);
    await button(page, 'Send').click();
  }
  async function say(page, expected) {
    await page.getByLabel(/^(VAANI|MAYA) captions$/u).getByText(expected, { exact: true }).waitFor();
  }
  async function mic(page, transcript, stop) {
    await page.evaluate(({ transcript, stop }) => {
      const session = window.palMics.at(-1);
      const words = Object.assign([{ transcript }], { isFinal: true });
      session.onresult({ results: [words] });
      if (stop) session.onend();
    }, { transcript, stop });
  }
  await button(s, 'Tap to speak').click();
  await mic(s, 'Create Burger', true);
  await s.waitForTimeout(4100);
  assert.equal(await button(s, 'Confirm').count(), 0);
  assert.equal(await s.evaluate(() => window.palMics.length), 2);
  await mic(s, 'price fifty, quantity fifty', false);
  await button(s, 'Done speaking').evaluate((node) => { node.click(); node.click(); });
  await say(s, 'Create Burger, ₹50 each, 50 units. Confirm?');
  await button(s, 'Confirm').evaluate((node) => { node.click(); node.click(); });
  await say(s, 'Burger added.');

  await button(s, 'Guest').click();
  await dashboard(s, 'guest');
  await send(s, 'Send two burgers');
  await say(s, 'That’s two burgers for ₹100. Would you like me to place the order?');
  await button(s, 'Confirm').click();
  await button(s, 'Add to room bill').click();
  await s.getByLabel('VAANI captions').getByText(/Added ₹100/).waitFor();
  await send(s, 'Pay cash at reception');
  await button(s, 'Confirm').click();
  await say(s, 'Cash requested. Reception still needs to confirm receipt.');
  await button(s, 'Staff').click();
  await s.getByRole('link', { name: /^Stock/ }).click();
  await s.locator('.inventory-list li').filter({ hasText: 'Burger' }).getByText('48 pieces', { exact: true }).waitFor();
  await s.getByRole('link', { name: /^Cash confirmations/ }).click();
  await button(s, 'Confirm cash received').click();
  await s.getByText('Recorded ₹100 cash for room 102.').waitFor();
  await button(s, 'Guest').click();
  await s.getByRole('link', { name: 'Room bill' }).click();
  await s.locator('.folio-balance .folio-money').getByText('₹0', { exact: true }).waitFor();
  await send(g, 'Show my bill for room 203');
  await say(g, 'I can only help with your current stay.');
  await send(g, 'Send two towels and the AC is leaking');
  await button(g, 'Confirm').click();
  await button(g, 'View request').waitFor();
  await button(g, 'End conversation · View recap').click();
  await g.getByRole('region', { name: 'PAL actions' }).getByText('Request filed ✓', { exact: true }).waitFor();

  const guestSnapshot = await (await guest.request.get(base + '/api/pal')).json();
  const towelOrder = guestSnapshot.state.orders.find((order) => order.lines?.some((line) => /towel/i.test(line.name)) &&
    order.phase === 'QUEUED');
  assert(towelOrder, 'Expected the guest’s queued towels');
  await button(g, 'Staff').click();
  await dashboard(g, 'staff');
  await send(g, 'Create eucalyptus gum price 33 quantity 7');
  await button(g, 'Confirm').waitFor();
  await button(g, 'Tap to speak').click();
  await g.getByText('Microphone active', { exact: true }).waitFor();
  await button(g, 'Guest').click();
  await dashboard(g, 'guest');
  assert.equal(await g.evaluate(() => window.palMicAborts), 1);
  await send(g, 'Yes');
  await g.getByRole('region', { name: 'PAL actions' }).getByText(/no .*confirm|nothing to confirm/i).waitFor();
  const before = await (await guest.request.get(base + '/api/pal')).json();
  await g.getByRole('link', { name: 'My Fleet' }).click();
  const canvas = g.locator('canvas[data-pose]:not([data-pose=""])');
  await canvas.waitFor();
  const initialPose = await canvas.getAttribute('data-pose');
  await button(g, 'Play delivery').click();
  await g.waitForFunction(pose => document.querySelector('canvas')?.dataset.pose !== pose, initialPose);
  await button(g, 'Pause').click();
  const after = await (await guest.request.get(base + '/api/pal')).json();
  assert.deepEqual(after.state.orders, before.state.orders);
  assert.deepEqual(errors, []);
  assert.deepEqual(network, []);
  assert.equal(serverOutput.includes('MEHMAAN_BLOCKED_VIDEO_NETWORK'), false);
  console.log('Guest orders, billing, isolated roles and independent ground-floor playback passed.');
} catch (error) {
  console.error(serverOutput);
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
