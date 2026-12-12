import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const target = process.argv[2];
const base = target || 'http://127.0.0.1:3029';
const env = { ...process.env, PAL_MODE: 'demo', PAL_DATABASE_URL: process.env.MEHMAAN_TEST_POSTGRES || '',
  VERCEL: process.env.MEHMAAN_TEST_POSTGRES ? '1' : '',
  PAL_DB_PATH: join(mkdtempSync(join(tmpdir(), 'mehmaan-evaluation-')), 'hotel.sqlite'),
  GROQ_API_KEY: '', SARVAM_API_KEY: '', TAVUS_GUEST_API_KEY: '', TAVUS_STAFF_API_KEY: '',
  MEHMAAN_BLOCK_SPEECH_NETWORK: '1', NEXT_TELEMETRY_DISABLED: '1' };
delete env.PAL_STAFF_CODE;
delete env.PAL_GUEST_CODES;
delete env.PAL_ALLOW_LOCAL_DEMO;
const server = !target && spawn(process.execPath, [
  '--require', resolve('tooling/block-pal-network.cjs'), 'node_modules/next/dist/bin/next', 'start',
  '-H', '127.0.0.1', '-p', '3029',
], { env, stdio: 'inherit' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const state = async (ctx) => {
  const response = await ctx.request.get(base + '/api/pal');
  assert.equal(response.status(), 200);
  return response.json();
};
let browser;
let paidVideoRequests = 0;
try {
  for (let i = 0; server && i < 60; i++) {
    if ((await fetch(base + '/api/status').catch(() => null))?.ok) break;
    if (i === 59 || server.exitCode !== null) throw Error('Evaluation test server did not start.');
    await new Promise((done) => setTimeout(done, 200));
  }
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
      ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium'].find(existsSync) });
  async function visitor() {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (/(?:tavus(?:api)?\.com|tavus\.io|daily\.co|daily\.video)$/iu.test(url.hostname) ||
          url.pathname === '/api/pal' && route.request().method() === 'POST' && route.request().postDataJSON()?.op === 'live-start') {
        paidVideoRequests++;
        return route.abort();
      }
      return route.continue();
    });
    await ctx.route('**/api/status', (route) => route.fulfill({ json: { sarvam: false } }));
    await ctx.addInitScript(() => {
      window.SpeechRecognition = class {
        start() { window.demoRecognition = this; this.onstart?.(); }
        stop() { this.onend?.(); }
        abort() { if (window.demoRecognition === this) delete window.demoRecognition; }
      };
      Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [], cancel() {} } });
    });
    const page = await ctx.newPage();
    assert.equal((await page.goto(base + '/login')).status(), 200);
    await page.getByRole('link', { name: 'VAANI', exact: true }).waitFor();
    assert.equal((await state(ctx)).actor.room, '102');
    return { ctx, page };
  }
  const { ctx, page } = await visitor();
  async function checkTheme() {
    await page.evaluate(() => {
      for (const selector of ['.talk-stage', '.ops-role-switch button[aria-pressed="true"]']) {
        if (!getComputedStyle(document.querySelector(selector)).backgroundImage.includes('linear-gradient')) {
          throw new Error('Expected the voice gradient on ' + selector);
        }
      }
      if (document.documentElement.scrollWidth > innerWidth) throw new Error('The voice dashboard overflows horizontally.');
    });
  }
  await checkTheme();
  await page.setViewportSize({ width: 390, height: 844 });
  await checkTheme();
  await page.setViewportSize({ width: 1280, height: 720 });
  const initial = await state(ctx);
  const say = async (text, reply) => {
    const draft = page.getByRole('textbox', { name: 'Type your request' });
    if (!await draft.count()) await button(page, 'Type instead').click();
    await draft.fill(text);
    await button(page, 'Send').click();
    await page.locator('.talk-reply').getByText(reply).waitFor();
  };
  await say('Two 500 ml water bottles', /2 × Water bottle, ₹40/);
  await button(page, 'Tap to speak').click();
  await page.waitForFunction(() => Boolean(window.demoRecognition));
  await page.evaluate(() => {
    window.demoRecognition.onresult({ results: [Object.assign([{ transcript: 'Yes, confirm.' }], { isFinal: true })] });
  });
  await page.locator('.talk-reply').getByText(/How would you like to pay the ₹40/).waitFor();
  await button(page, 'Add to room bill').click();
  await page.locator('.talk-reply').getByText(/outstanding balance is ₹40/).waitFor();
  const guestWritten = await state(ctx);
  const order = guestWritten.state.orders.find(({ id }) => !initial.state.orders.some((entry) => entry.id === id));
  assert(order);
  await button(page, 'Staff').click();
  await page.getByRole('link', { name: 'MAYA', exact: true }).waitFor();
  await checkTheme();
  await page.getByRole('link', { name: /^Order Queue/ }).click();
  const queueRow = page.getByRole('region', { name: 'Waiting orders' }).getByRole('row').filter({ hasText: order.id });
  await page.getByText(/2 × Water bottle/).first().waitFor();
  const verifyStaff = async () => {
    const staff = await state(ctx);
    assert.equal(staff.actor.role, 'staff');
    assert.equal(staff.state.orders.filter(({ id }) => id === order.id).length, 1);
    assert.equal(staff.state.orders.find(({ id }) => id === order.id).total, 40);
    assert.equal(staff.state.billing.charges['charge-' + order.id].status, 'room');
    assert.equal(staff.state.billing.charges['charge-' + order.id].amountPaise, 4000);
    assert.equal(await queueRow.count(), 1);
  };
  await verifyStaff();
  await page.reload();
  await page.getByRole('link', { name: 'MAYA', exact: true }).waitFor();
  await page.getByText(/2 × Water bottle/).first().waitFor();
  await verifyStaff();
  const other = await visitor();
  assert.deepEqual((await state(other.ctx)).state, initial.state);
  assert.notEqual((await state(other.ctx)).actor.id, initial.actor.id);
  await other.ctx.close();
  if (!target) {
    await queueRow.getByRole('button', { name: 'Select order' }).click();
    await page.getByLabel('Available robots').selectOption('robot_1');
    await button(page, 'Confirm assignment').click();
    await page.getByText(/Room 102 assigned to Robot 1/).waitFor();
    assert.equal((await state(ctx)).state.orders.find(({ id }) => id === order.id).assignment.robotId, 'robot_1');
    await page.getByRole('link', { name: 'MAYA', exact: true }).click();
    await say('Create burger price 50 quantity 25', /Create Burger/);
    await button(page, 'Confirm').click();
    await page.locator('.talk-reply').getByText(/Burger added/).waitFor();
    assert.equal(Object.values((await state(ctx)).state.inventory.items).find(({ englishName }) => englishName === 'Burger').quantity, 25);
    await button(page, 'Guest').click();
    await page.getByRole('link', { name: 'VAANI', exact: true }).waitFor();
    await say('The AC is leaking', /service request/);
    await button(page, 'Confirm').click();
    await page.locator('.talk-reply').getByText(/Service request filed/).waitFor();
    await say('Pay cash at reception', /Request ₹40 cash/);
    await button(page, 'Confirm').click();
    await page.locator('.talk-reply').getByText(/Cash requested/).waitFor();
    await button(page, 'Staff').click();
    await page.getByRole('link', { name: /^Cash confirmations/ }).click();
    await button(page, 'Confirm cash received').click();
    await page.getByText(/Recorded ₹40 cash/).waitFor();
    const settled = await state(ctx);
    assert.equal(settled.state.billing.charges['charge-' + order.id].status, 'paid');
    await page.getByRole('link', { name: 'Accounting', exact: true }).click();
    await page.getByRole('region', { name: 'Stay balances' }).waitFor();
  }
  assert.equal(paidVideoRequests, 0);
  console.log('Public evaluation browser flow passed on ' + base + ' with one ₹40 order, refresh persistence, and isolated sample data. Zero Tavus starts.');
} finally {
  await browser?.close();
  if (server) server.kill();
}
