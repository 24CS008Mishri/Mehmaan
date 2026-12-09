import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, openSync, closeSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const sim = join(repo, 'ROS2 Simulation');
const evidence = process.env.PHASE2_EVIDENCE || join(sim, 'verification/phase2');
mkdirSync(evidence, { recursive: true });
const port = process.env.PAL_TEST_PORT || '3022';
const base = 'http://127.0.0.1:' + port;
const env = { ...process.env, PAL_DB_PATH: join(mkdtempSync(join(tmpdir(), 'mehmaan-ros-')), 'pal.sqlite'),
  MEHMAAN_SIMULATION: 'ros102', PAL_MODE: 'demo', PAL_ACCESS_MODE: 'demo', PAL_DATABASE_URL: '',
  GROQ_API_KEY: '', SARVAM_API_KEY: '', MEHMAAN_BRIDGE_TOKEN: randomBytes(32).toString('hex') };
function launch(cmd, args, log, append = false) {
  const fd = openSync(join(evidence, log), append ? 'a' : 'w');
  try { return spawn(cmd, args, { cwd: repo, env, stdio: ['ignore', fd, fd] }); }
  finally { closeSync(fd); }
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const stopped = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGTERM');
  await stopped;
}
const server = launch(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port], 'website.log');
const startBridge = fault => launch('python3', ['-u', join(sim, 'phase2/bridge.py'), '--port', port,
  ...(fault ? ['--drop-first-start-reply'] : [])], 'bridge.log', !fault);
const api = async (ctx, body) => {
  const response = body ? await ctx.request.post(base + '/api/pal', { data: body }) : await ctx.request.get(base + '/api/pal');
  assert(response.ok(), await response.text());
  return response.json();
};
const manual = (ctx, action) => api(ctx, { op: 'manual', requestId: randomUUID(), action });
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function until(fn, label, limit = 105_000) {
  const start = Date.now();
  while (Date.now() - start < limit) {
    const result = await fn();
    if (result) return result;
    await sleep(350);
  }
  throw Error('Timed out waiting for ' + label);
}
async function orderWater(page) {
  await page.goto(base);
  await page.locator('.talk-top').getByText('Room 102', { exact: true }).waitFor();
  await button(page, 'Type instead').click();
  await page.getByLabel('Type your request').fill('Two water bottles');
  await button(page, 'Send').click();
  await page.getByLabel('VAANI captions').getByText(/₹40/).waitFor();
  await button(page, 'Confirm').click();
  await button(page, 'Add to room bill').click();
  await page.getByLabel('VAANI captions').getByText(/Added ₹40 to your room bill/).waitFor();
  const { state } = await api(page.context());
  assert.equal(state.orders.length, 1);
  assert.equal(state.orders[0].room, '102');
  assert.equal(Object.values(state.billing.charges)[0].status, 'room');
  return state.orders[0].id;
}
function gazebo(label, x, y, heading) {
  const output = execFileSync('ign', ['model', '-m', 'delivery_robot', '--pose'], { encoding: 'utf8', timeout: 12000 });
  const [, xyz, angles] = /Pose[^\n]*:\s*\[([^\]]+)\]\s*\[([^\]]+)\]/.exec(output);
  const values = s => s.trim().split(/\s*\|\s*|\s+/).map(Number);
  const [px, py] = values(xyz), yaw = values(angles)[2];
  const distance = Math.hypot(px-x, py-y), error = Math.abs(Math.atan2(Math.sin(yaw-heading), Math.cos(yaw-heading)));
  console.log('GAZEBO', label, { px, py, yaw, distance, headingError: error });
  assert(distance < .15 && error < .16);
  return [px, py, yaw];
}
let bridge, browser;
try {
  await until(async () => (await fetch(base).catch(() => null))?.ok, 'website', 15000);
  bridge = startBridge(true);
  browser = await chromium.launch();
  const ctx = await browser.newContext(), other = await browser.newContext();
  const errors = [], workers = [];
  function observe(page) {
    page.on('worker', worker => workers.push(worker.url()));
    page.on('pageerror', err => errors.push(err.message));
  }
  let page = await ctx.newPage();
  observe(page);
  const orderId = await orderWater(page);
  const stranger = await other.newPage();
  const secondOrder = await orderWater(stranger);
  await stranger.close();
  await button(page, 'Staff').click();
  await page.getByRole('link', { name: /^Order Queue/ }).click();
  let assign;
  page.on('request', r => {
    if (r.method() === 'POST' && r.url() === base + '/api/pal') {
      const body = r.postDataJSON();
      if (body?.action?.type === 'ASSIGN_ORDER') assign = body;
    }
  });
  await button(page, 'Assign food robot').click({ timeout: 90_000 });
  await until(() => assign, 'assignment');
  const duplicate = await api(ctx, assign);
  assert.equal(duplicate.applied, true);
  const job = duplicate.state.orders[0].ros;
  assert.equal(job.command, assign.action.missionId);
  console.log('ORDER', orderId, 'COMMAND', job.command, 'MISSION', job.mission);
  const repeatClick = await manual(ctx, assign.action);
  assert.equal(repeatClick.applied, true);
  assert.equal(repeatClick.state.orders[0].ros.mission, job.mission);
  const readOrder = async () => (await api(ctx)).state.orders.find(o => o.id === orderId);
  const foreign = await api(other);
  assert.equal(foreign.state.connection, 'busy');
  assert(!JSON.stringify(foreign).includes(job.mission));
  assert(!foreign.state.orders.some(o => o.id === orderId));
  const collect = { type: 'CONFIRM_HANDOVER', id: orderId, missionId: job.mission };
  assert.equal((await manual(other, collect)).applied, false);
  await api(other, { op: 'local-role', role: 'staff' });
  assert.equal((await manual(other, { ...assign.action, id: secondOrder })).applied, false);
  const queued = (await api(other)).state.orders[0];
  assert.equal(queued.phase, 'QUEUED');
  assert(!queued.assignment);
  assert.equal((await manual(ctx, collect)).applied, false);
  assert.equal((await ctx.request.post(base + '/api/pal', { data: { op: 'local-fleet', close: true } })).status(), 403);
  console.log('PASS independent session isolated, second order queued, early handoff and browser progress rejected');
  await page.getByText('Ready to load', { exact: true }).waitFor({ timeout: 90000 });
  assert.equal((await readOrder()).ros.mission, job.mission);
  gazebo('loading', .12, .04, 0);
  await page.screenshot({ path: join(evidence, 'reception.png') });
  await stop(bridge);
  await page.getByText(/Bridge offline/).waitFor();
  assert(await button(page, 'Confirm bin loaded').isDisabled());
  assert.equal((await manual(ctx, { type: 'CONFIRM_LOAD', id: orderId, missionId: job.mission })).applied, false);
  bridge = startBridge(false);
  await button(page, 'Confirm bin loaded').click({ timeout: 30000 });
  await page.getByText('On the way to Room 102', { exact: true }).waitFor({ timeout: 30000 });
  await page.close();
  assert.equal(ctx.pages().length + other.pages().length, 0);
  await stop(bridge);
  await until(async () => (await api(ctx)).state.connection === 'offline', 'outbound link loss');
  const lastConfirmed = await readOrder();
  assert.equal(lastConfirmed.phase, 'EN_ROUTE');
  assert.equal(lastConfirmed.ros.mission, job.mission);
  bridge = startBridge(false);
  await until(async () => (await api(ctx)).state.connection === 'ready', 'outbound bridge restart');
  console.log('PASS bridge restarted at loading and again en route; all tabs closed after departure', job.mission);
  await until(async () => (await readOrder()).ros.stage === 'collection', 'physical arrival without tabs');
  const first = gazebo('room102', 5.42, 4.10, 0);
  await sleep(3200);
  assert.deepEqual(gazebo('room102 hold', 5.42, 4.10, 0), first);
  page = await ctx.newPage();
  observe(page);
  await page.goto(base);
  await button(page, 'Guest').click();
  await page.getByRole('link', { name: 'My Fleet' }).click();
  await page.getByText('At your door', { exact: true }).waitFor();
  await page.screenshot({ path: join(evidence, 'at-door.png') });
  assert.equal((await manual(ctx, { ...collect, missionId: randomUUID() })).applied, false);
  await button(page, 'Confirm items collected').click();
  await page.getByText('Docking verified', { exact: true }).waitFor({ timeout: 105000 });
  gazebo('dock', -.88, -.40, Math.PI);
  await button(page, 'Staff').click();
  await page.getByRole('heading', { name: 'MAYA · Staff Operations' }).waitFor();
  const { state } = await api(ctx);
  const completed = state.orders[0];
  assert.equal(state.orders.length, 1);
  assert.equal(completed.ros.mission, job.mission);
  assert.equal(completed.phase, 'DONE');
  assert.equal(completed.collected, true);
  assert(!completed.assignment);
  const charges = Object.values(state.billing.charges);
  assert.equal(charges.length, 1);
  assert.equal(charges[0].amountPaise, 4000);
  assert.equal(charges[0].orderId, orderId);
  assert.equal(charges[0].status, 'room');
  const movements = state.inventory.activity.filter(a => a.orderId === orderId);
  assert.equal(movements.length, 1);
  assert.equal(movements[0].change, -2);
  console.log('BILL', charges[0].id, charges[0].status, charges[0].amountPaise, 'paise; INVENTORY', movements[0]);
  const log = readFileSync(join(evidence, 'bridge.log'), 'utf8');
  assert(log.includes('FAULT discarded in-flight start reply ' + job.mission));
  assert.equal(log.split('\n').filter(line => line.includes(job.mission) && line.includes('"event": "mission_started"')).length, 1);
  assert(log.includes('"event": "mission_complete"'));
  assert.equal((await api(other)).state.connection, 'ready');
  assert.deepEqual(errors, []);
  assert.deepEqual(workers, []);
  console.log('PASS one physical start after lost reply, measured arrival and docking, one bill and stock movement, zero browser workers');
} finally {
  await browser?.close();
  await stop(bridge);
  await stop(server);
}
