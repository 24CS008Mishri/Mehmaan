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
    ...process.env, PAL_MODE: 'demo', PAL_DATABASE_URL: '',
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
    if (response?.status === 401) break;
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
      window.palWorkers = { starts: [], dispatches: [], frames: [] };
      window.Worker = class extends window.Worker {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', ({ data }) => {
            if (data.type !== 'frame' || data.delivery?.phase !== 'EN_ROUTE') return;
            const { delivery, robotId, robot } = data;
            const { frames } = window.palWorkers;
            frames.push({ robotId, ...delivery, x: robot.x, y: robot.y });
            if (frames.length > 2500) frames.shift();
          });
        }
        postMessage(message, ...rest) {
          if (message.type === 'init') window.palWorkers.starts.push(message.robotId);
          if (message.cmd?.cmd === 'dispatch') window.palWorkers.dispatches.push({
            robotId: message.robotId, orderId: message.orderId, taskId: message.cmd.task_id,
          });
          super.postMessage(message, ...rest);
        }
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
    await page.goto(base);
    await dashboard(page, 'guest');
    await page.locator('.talk-top').getByText('Room 1002', { exact: true }).waitFor();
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

  await send(g, 'Send two burgers');
  await say(g, 'That’s two burgers for ₹100. Would you like me to place the order?');
  await button(g, 'Confirm').click();
  await g.getByRole('button', { name: 'Track order' }).waitFor();
  await s.getByRole('link', { name: /^Stock/ }).click();
  await s.getByRole('button', { name: 'Manage Burger' }).waitFor();
  await s.locator('.inventory-list li').filter({ hasText: 'Burger' }).getByText('48 pieces', { exact: true }).waitFor();
  await send(g, 'Add the order to my room bill');
  await say(g, 'Added ₹100 to your room bill. Your outstanding balance is ₹100. Is there anything else I can help you with?');
  await send(g, 'Pay cash at reception');
  await button(g, 'Confirm').click();
  await say(g, 'Cash requested. Reception still needs to confirm receipt.');
  await s.getByRole('link', { name: /^Cash confirmations/ }).click();
  await button(s, 'Confirm cash received').click();
  await s.getByText('Recorded ₹100 cash for room 1002.').waitFor();
  await g.getByRole('link', { name: 'Room bill' }).click();
  await g.locator('.folio-balance .folio-money').getByText('₹0', { exact: true }).waitFor();
  await g.getByText('Paid at reception', { exact: true }).waitFor();
  await s.getByRole('link', { name: 'MAYA', exact: true }).click();
  await send(s, 'Give robot one the second waiting order for room one zero zero two.');
  await say(s, 'Assign room 1002’s second waiting order to Robot 1?');
  await s.getByRole('region', { name: 'PAL actions' }).getByText(/Room 1002 · 2 × Burger/u).waitFor();
  await button(s, 'Confirm').click();
  await say(s, 'Assigned to Robot 1. Ready for loading.');
  await s.getByRole('link', { name: /^Order Queue/ }).click();
  await s.locator('button:enabled').filter({ hasText: /^Confirm bin loaded$/ }).waitFor();
  await s.getByRole('link', { name: 'MAYA', exact: true }).click();
  await send(s, 'Load order for room 1002');
  await say(s, 'load order for room 1002. Confirm?');
  await button(s, 'Confirm').click();
  await say(s, 'Delivery action recorded.');
  await g.getByRole('link', { name: 'My Fleet' }).click();
  await g.getByRole('heading', { name: 'Your delivery robot' }).waitFor();
  await g.getByRole('img', { name: 'Last reported position of your assigned robot' }).waitFor();
  await g.getByText('On the way', { exact: true }).waitFor();
  await button(g, 'Confirm items collected').click({ timeout: 60_000 });
  await g.getByText('Delivered', { exact: true }).waitFor();
  await s.getByRole('link', { name: /^Fleet/ }).click();
  await s.getByRole('article', { name: 'Robot 1', exact: true }).getByText('Available at desk', { exact: true }).waitFor();
  await g.getByRole('link', { name: 'VAANI', exact: true }).click();
  await send(g, 'Show my bill for room 2013');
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
  async function getOrder(id) {
    return (await (await guest.request.get(base + '/api/pal')).json()).state.orders.find((order) => order.id === id);
  }
  async function assign(orderId, robotId, room) {
    await g.getByRole('row').filter({ hasText: orderId }).getByRole('button', { name: 'Select order' }).click();
    await g.getByLabel('Available robots').selectOption(robotId);
    await button(g, 'Confirm assignment').click();
    const load = g.getByRole('article', { name: `Assignment for room ${room}` }).getByRole('button', { name: 'Confirm bin loaded', exact: true });
    await load.waitFor();
    return (await getOrder(orderId)).assignment.id;
  }
  async function start(room) {
    await g.getByRole('article', { name: `Assignment for room ${room}` })
      .getByRole('button', { name: 'Confirm bin loaded', exact: true }).click({ timeout: 20_000 });
  }
  async function seeMotion(orderId, taskId, concurrentTaskId) {
    const tracker = g.getByRole('region', { name: 'Delivery tracker' });
    if (await g.getByLabel('Order to track').count()) await g.getByLabel('Order to track').selectOption(orderId);
    await tracker.getByText('On the way', { exact: true }).waitFor({ timeout: 30_000 });
    await tracker.locator('canvas').waitFor({ state: 'visible' });
    assert.equal(await tracker.locator('canvas').count(), 1);
    await g.evaluate(() => { window.palWorkers.frames = []; });
    await g.waitForFunction(({ one, two }) => [one, ...(two ? [two] : [])].every((task) => {
      const poses = window.palWorkers.frames.filter(({ taskId }) => taskId === task);
      return poses.some(({ x, y }) => Math.hypot(x - poses[0].x, y - poses[0].y) > 0.08);
    }), { one: taskId, two: concurrentTaskId });
    return tracker;
  }
  await g.getByRole('link', { name: /^Order Queue/ }).click();
  const towelTask = await assign(towelOrder.id, 'robot_1', '1002');
  await start('1002');
  await button(g, 'Guest').click();
  await dashboard(g, 'guest');
  await g.getByRole('link', { name: 'My Fleet' }).click();
  const towelTracker = await seeMotion(towelOrder.id, towelTask);
  await towelTracker.getByText('At your door', { exact: true }).waitFor({ timeout: 60_000 });
  await button(g, 'Staff').click();
  await dashboard(g, 'staff');
  assert.equal((await getOrder(towelOrder.id)).assignment.id, towelTask);
  await g.getByRole('link', { name: /^Order Queue/ }).click();
  await button(g, 'Confirm items collected').click();
  await g.getByRole('link', { name: 'MAYA', exact: true }).click();
  await send(g, 'Create eucalyptus gum price 33 quantity 7');
  await button(g, 'Confirm').waitFor();
  await button(g, 'Tap to speak').click();
  await g.getByText('Microphone active', { exact: true }).waitFor();
  await button(g, 'Guest').click();
  await dashboard(g, 'guest');
  assert.equal(await g.evaluate(() => window.palMicAborts), 1);
  await send(g, 'Yes');
  await g.getByRole('region', { name: 'PAL actions' }).getByText(/no .*confirm|nothing to confirm/i).waitFor();
  await g.getByRole('link', { name: 'My orders' }).click();
  const ownTowels = g.getByRole('row').filter({ hasText: towelOrder.id });
  await ownTowels.getByText('Delivered', { exact: true }).waitFor();

  await g.getByRole('link', { name: 'VAANI', exact: true }).click();
  await send(g, 'Send an extra blanket');
  await button(g, 'Confirm').click();
  await button(g, 'Track order').waitFor();
  const blanket = (await (await guest.request.get(base + '/api/pal')).json()).state.orders.find((order) =>
    order.phase === 'QUEUED' && order.lines?.some((line) => /blanket/i.test(line.name)));
  assert(blanket, 'Expected the guest’s queued blanket');
  await button(g, 'Staff').click();
  await dashboard(g, 'staff');
  await g.getByRole('link', { name: /^Fleet/ }).click();
  await g.getByRole('article', { name: 'Robot 1', exact: true }).getByText('Available at desk', { exact: true }).waitFor();
  await g.getByRole('link', { name: /^Order Queue/ }).click();
  await g.getByRole('article', { name: 'Assignment for room 2013' }).getByRole('button', { name: 'Return order to queue' }).click();
  const otherTask = await assign('demo-order-2', 'robot_2', '2013');
  const blanketTask = await assign(blanket.id, 'robot_1', '1002');
  await start('2013');
  await start('1002');
  await button(g, 'Guest').click();
  await dashboard(g, 'guest');
  await g.getByRole('link', { name: 'My Fleet' }).click();
  const blanketTracker = await seeMotion(blanket.id, blanketTask, otherTask);
  assert.equal(await blanketTracker.getByText(/2013|Paneer sandwich|Robot 2/).count(), 0);
  assert.equal(await g.getByRole('option', { name: /demo-order-2/ }).count(), 0);
  assert.equal(await getOrder('demo-order-2'), undefined);
  await blanketTracker.getByText('At your door', { exact: true }).waitFor({ timeout: 60_000 });
  await button(g, 'Confirm items collected').click();
  await blanketTracker.getByText('Delivered', { exact: true }).waitFor();
  await blanketTracker.getByText('Returning to the desk', { exact: true }).waitFor();
  await button(g, 'Staff').click();
  await dashboard(g, 'staff');
  assert.equal((await getOrder('demo-order-2')).assignment.id, otherTask);
  assert.equal((await getOrder(blanket.id)).collected, true);
  assert.deepEqual(await g.evaluate(() => window.palWorkers.dispatches.map(({ taskId }) => taskId).sort()),
    [towelTask, otherTask, blanketTask].sort());
  assert.deepEqual((await g.evaluate(() => window.palWorkers.starts)).sort(), ['robot_1', 'robot_2']);
  await g.getByRole('link', { name: /^Order Queue/ }).click();
  await g.getByRole('article', { name: 'Assignment for room 2013' })
    .getByRole('button', { name: 'Confirm items collected' }).click({ timeout: 60_000 });
  await button(g, 'Guest').click();
  await dashboard(g, 'guest');
  await g.getByRole('link', { name: 'My Fleet' }).click();
  await g.getByLabel('Order to track').selectOption(blanket.id);
  await g.getByRole('region', { name: 'Delivery tracker' }).getByText('Delivered', { exact: true }).waitFor();
  await button(g, 'Staff').click();
  await dashboard(g, 'staff');
  await g.getByRole('link', { name: /^Fleet/ }).click();
  for (const name of ['Robot 1', 'Robot 2']) {
    await g.getByRole('article', { name, exact: true }).getByText('Available at desk', { exact: true })
      .waitFor({ timeout: 60_000 });
  }
  assert.equal((await getOrder('demo-order-2')).collected, true);
  assert.deepEqual((await g.evaluate(() => window.palWorkers.starts)).sort(), ['robot_1', 'robot_2']);
  await button(g, 'Guest').click();
  await dashboard(g, 'guest');
  await g.getByRole('link', { name: 'My orders' }).click();
  await g.waitForURL((url) => url.searchParams.get('tab') === 'orders');
  await ownTowels.getByText('Delivered', { exact: true }).waitFor();
  await g.reload();
  await ownTowels.getByText('Delivered', { exact: true }).waitFor();
  assert.equal(await g.evaluate(() => window.palLoginShown), false);
  await button(g, 'Staff').click();
  await dashboard(g, 'staff');
  await send(g, 'What is the current orders for room 1002?');
  await say(g, '1 waiting order. Room 1002.');
  await send(g, 'Can you handle that order?');
  await say(g, 'Which available robot should I use? Robot 1 or Robot 2.');
  await send(g, 'Assign first order to the robot one of room 1002.');
  await say(g, 'Assign room 1002’s first waiting order to Robot 1?');
  await g.getByRole('region', { name: 'PAL actions' }).getByText(/Room 1002 · .*Chai.*demo-order-1/u).waitFor();
  await send(g, 'Yes. Yes.');
  await say(g, 'Assigned to Robot 1. Ready for loading.');
  const screenshotOrder = await getOrder('demo-order-1');
  assert.equal(screenshotOrder.assignment.robotId, 'robot_1');
  assert.equal(screenshotOrder.phase, 'COLLECTING');
  assert.equal(Boolean(screenshotOrder.assignment.loadConfirmed), false);
  await send(g, 'Yes');
  await say(g, 'Assigned to Robot 1. Ready for loading.');
  assert.equal((await getOrder('demo-order-1')).assignment.id, screenshotOrder.assignment.id);
  assert.deepEqual(errors, []);
  assert.deepEqual(network, []);
  assert.equal(serverOutput.includes('MEHMAAN_BLOCKED_VIDEO_NETWORK'), false);
  console.log('Staff PAL assigned the screenshot command and reordered spoken numbers once. Guest tracking, concurrent deliveries, login-free switching and role audio cleanup passed. Tavus/Daily outbound attempts: server 0, browser 0.');
} catch (error) {
  console.error(serverOutput);
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
