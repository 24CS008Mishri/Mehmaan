import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import nextEnv from '@next/env';
import { chromium } from 'playwright-core';
import { verifyDevelopmentTarget } from '../lib/database-config.ts';

const host = process.argv[2];
nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
verifyDevelopmentTarget(process.env, host);
const base = 'http://127.0.0.1:3050';
const python = process.env.CORE_PYTHON || (process.platform === 'win32'
  ? '.mehmaan/core-python/Scripts/python.exe' : '.mehmaan/core-python/bin/python');
const children = [];
const env = {
  ...process.env, MEHMAAN_CORE_ENABLED: 'true', MEHMAAN_CORE_DEV_HOST: host,
  MEHMAAN_CORE_SERVICE_TOKEN: randomBytes(32).toString('hex'), MEHMAAN_CORE_SERVICE_URL: 'http://127.0.0.1:8052',
  PAL_ACCESS_MODE: 'demo', PAL_MODE: 'demo', MEHMAAN_SIMULATION: '', RESEND_API_KEY: '', SARVAM_API_KEY: '',
  GROQ_API_KEY: '', MEHMAAN_BLOCK_SPEECH_NETWORK: '1', NEXT_TELEMETRY_DISABLED: '1',
};
const evidence = '.mehmaan/phase1-evidence';
mkdirSync(evidence, { recursive: true });
function start(command, args) {
  const child = spawn(command, args, { env, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  const closed = once(child, 'close').catch(() => undefined);
  children.push({ child, closed });
  return child;
}

async function until(work, timeout = 70000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await work();
    if (result) return result;
    await wait(450);
  }
  throw new Error('Timed out waiting for CORE readiness or experience persistence.');
}

let browser;
try {
  start(python, ['-m', 'uvicorn', 'brain.main:app', '--host', '127.0.0.1', '--port', '8052', '--no-access-log']);
  start(python, ['-m', 'brain.worker']);
  start(process.execPath, ['--require', './tooling/block-pal-network.cjs', 'node_modules/next/dist/bin/next',
    'start', '-H', '127.0.0.1', '-p', '3050']);
  await until(async () => (await fetch(base + '/api/status').catch(() => null)) !== null);
  assert.equal((await fetch(base + '/api/core/summary')).status, 401);
  const unauthorized = await until(async () => fetch('http://127.0.0.1:8052/health').catch(() => null));
  assert.equal(unauthorized.status, 401);
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome',
  ].find(existsSync);
  browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1020 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const api = async (operation) => {
    const response = await context.request.post(base + '/api/pal', { data: operation });
    assert.equal(response.status(), 200);
    return response.json();
  };
  const turn = (input, turnId = randomUUID()) => ({ op: 'turn', turn: { locale: 'en-IN', turnId, ...input } });
  await context.request.get(base + '/api/pal');
  assert.equal((await context.request.get(base + '/api/core/summary')).status(), 403);
  await api({ op: 'local-role', role: 'staff' });
  await page.goto(base + '/core');
  await page.getByRole('heading', { name: 'Neural Overview' }).waitFor();
  await page.locator('canvas').waitFor();
  await page.getByText('Live', { exact: true }).waitFor();
  console.log('Staff dashboard and live stream opened.');
  await api({ op: 'local-role', role: 'guest' });
  const quote = await api(turn({ transcript: 'Two 500 ml water bottles' }));
  assert.equal(quote.result.status, 'pending');
  const confirm = turn({ confirm: quote.result.pending.id });
  const order = await api(confirm);
  assert.equal(order.result.status, 'completed');
  await api(confirm);
  await api({ op: 'local-role', role: 'staff' });
  console.log('Guest order committed and the same confirmation was retried.');
  const data = await until(async () => {
    const summary = await context.request.get(base + '/api/core/summary');
    if (!summary.ok()) return false;
    const report = await summary.json();
    return report.experiences.some(row => row.status === 'validated' && row.source === 'synthetic') && report;
  });
  const activity = await (await context.request.get(base + '/api/core/activity')).json();
  console.log('The worker persisted the validated experience.');
  assert.equal(activity.filter(event => event.type === 'order.created').length, 1);
  assert.ok(activity.every(event => event.source === 'synthetic'));
  assert.ok(activity.some(event => event.type === 'experience.validated' && event.causation));
  const orderEvent = activity.find(event => event.type === 'order.created');
  const reconnected = await (await context.request.get(base + '/api/core/activity?after=' + orderEvent.cursor)).json();
  assert.ok(reconnected.length > 0 && reconnected.every(event => BigInt(event.cursor) > BigInt(orderEvent.cursor)));
  const samples = await (await context.request.get(base + '/api/core/experiences')).json();
  assert.ok(samples.some(item => item.status === 'validated' && item.labels.observed_consumed_units === 2));
  await page.locator('details[data-event="order.created"]').waitFor();
  await page.locator('canvas[data-signaled-modules~="vaani"][data-signaled-modules~="learning"]').waitFor();
  console.log('VAANI and Learning signals reached the Three.js scene.');
  const metrics = page.getByLabel('CORE metrics');
  await metrics.getByText(String(data.total), { exact: true }).waitFor();
  await page.getByRole('button', { name: 'VAANI', exact: true }).click();
  await page.getByRole('button', { name: 'VAANI · Clear filter' }).waitFor();
  await page.getByRole('button', { name: 'Reset camera' }).click();
  await page.getByRole('button', { name: 'VAANI · Clear filter' }).click();
  const browserFrameRate = await page.evaluate(() => new Promise(resolve => {
    let frames = 0;
    const start = performance.now();
    function sample() {
      frames++;
      const elapsed = performance.now() - start;
      if (elapsed < 2000) requestAnimationFrame(sample);
      else resolve(Math.round(frames * 1000 / elapsed));
    }
    requestAnimationFrame(sample);
  }));
  await page.screenshot({ path: evidence + '/neural-overview.png', fullPage: true });
  const other = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await other.request.get(base + '/api/pal');
  await other.request.post(base + '/api/pal', { data: { op: 'local-role', role: 'staff' } });
  const isolated = await (await other.request.get(base + '/api/core/summary')).json();
  assert.equal(isolated.total, 0);
  const limited = await other.newPage();
  await limited.addInitScript(() => {
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (String(kind).startsWith('webgl')) return null;
      return context.call(this, kind, ...args);
    };
  });
  await limited.route('**/api/core/activity/stream?**', route => route.abort());
  await limited.goto(base + '/core');
  await limited.getByText('3D rendering unavailable.', { exact: false }).waitFor();
  await limited.getByText('Polling', { exact: true }).waitFor();
  await limited.getByRole('button', { name: 'MAYA', exact: true }).press('Enter');
  await limited.getByRole('button', { name: 'MAYA · Clear filter' }).waitFor();
  await other.close();
  await page.bringToFront();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: evidence + '/neural-mobile.png', fullPage: true });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ events: data.total, evidence: samples.length, browserFrameRate,
    orderCommitted: true, scopeIsolated: true, pollingFallback: true, webglFallback: true }));
} finally {
  await browser?.close();
  for (const { child } of children.reverse()) if (child.exitCode === null) child.kill();
  await Promise.all(children.map(({ closed }) => closed));
}
