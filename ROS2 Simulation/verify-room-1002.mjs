import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const repo = fileURLToPath(new URL('../', import.meta.url));
const data = await mkdtemp(join(tmpdir(), 'mehmaan-phase0-'));
const port = process.env.PAL_TEST_PORT || '3014';
const base = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath, [
  '--require', './tooling/block-pal-network.cjs', 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port,
], {
  cwd: repo,
  env: {
    ...process.env, PAL_MODE: 'demo', PAL_ACCESS_MODE: 'demo', PAL_DATABASE_URL: '',
    PAL_DB_PATH: join(data, 'demo.sqlite'), SARVAM_API_KEY: '', GROQ_API_KEY: '',
    NEXT_TELEMETRY_DISABLED: '1',
  },
});
let serverOutput = '';
server.stdout.on('data', (chunk) => { serverOutput += chunk; });
server.stderr.on('data', (chunk) => { serverOutput += chunk; });
const serverClosed = new Promise((resolve) => server.once('close', resolve));
const button = (page, name) => page.getByRole('button', { name, exact: true });
let browser;

try {
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null || attempt === 80) throw new Error('Demo server did not start.');
    const response = await fetch(base).catch(() => null);
    if (response?.ok) break;
    await sleep(250);
  }
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base);
  await page.getByRole('heading', { name: 'VAANI · Guest Front Desk' }).waitFor();
  await page.locator('.talk-top').getByText('Room 1002', { exact: true }).waitFor();

  await button(page, 'Type instead').click();
  await page.getByLabel('Type your request').fill('Two water bottles');
  await button(page, 'Send').click();
  await page.getByLabel('VAANI captions').getByText(/₹40/).waitFor();
  await button(page, 'Confirm').click();
  await button(page, 'Add to room bill').click();
  await page.getByLabel('VAANI captions').getByText(/Added ₹40 to your room bill/).waitFor();
  const view = async () => (await page.request.get(base + '/api/pal')).json();
  const order = (await view()).state.orders.find(({ room, total, items, id }) =>
    room === '1002' && total === 40 && items.length === 2 && !id.startsWith('demo-order-'));
  assert.ok(order, 'Expected a new ₹40 order for Room 1002');
  console.log('Ordered two water bottles for Room 1002 and added ₹40 to the room bill.', order.id);

  await button(page, 'Staff').click();
  await page.getByRole('heading', { name: 'MAYA · Staff Operations' }).waitFor();
  await page.getByRole('link', { name: /^Order Queue/ }).click();
  await button(page.getByRole('row').filter({ hasText: order.id }), 'Select order').click();
  await page.getByLabel('Available robots').selectOption('robot_1');
  await button(page, 'Confirm assignment').click();
  const assignment = page.getByRole('article', { name: 'Assignment for room 1002' });
  await button(assignment, 'Confirm bin loaded').click({ timeout: 30_000 });
  console.log('Staff assigned Robot 1 and confirmed the bin was loaded.');

  await button(page, 'Guest').click();
  await page.getByRole('heading', { name: 'VAANI · Guest Front Desk' }).waitFor();
  await page.getByRole('link', { name: 'My Fleet' }).click();
  const tracker = page.getByRole('region', { name: 'Delivery tracker' });
  const picker = tracker.getByLabel('Order to track');
  if (await picker.count()) await picker.selectOption(order.id);
  await tracker.getByText('On the way', { exact: true }).waitFor();
  await tracker.getByText('At your door', { exact: true }).waitFor({ timeout: 60_000 });
  await button(tracker, 'Confirm items collected').click();
  await tracker.getByText('Delivered', { exact: true }).waitFor();
  const delivered = (await view()).state.orders.find(({ id }) => id === order.id);
  assert.equal(delivered.collected, true);
  assert.deepEqual(errors, []);
  console.log('Guest saw the robot en route and at the door, confirmed collection, and saw Delivered.');
} catch (error) {
  console.error(serverOutput);
  throw error;
} finally {
  await browser?.close();
  server.kill();
  await serverClosed;
  await rm(data, { recursive: true, force: true });
}
