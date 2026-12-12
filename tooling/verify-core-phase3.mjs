import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import pg from 'pg';
import { chromium } from 'playwright-core';
import { applyMigrations } from '../brain/migrate.mjs';
import { grantPalRuntime } from './pal-runtime.mjs';

const adminUrl = new URL(process.env.CORE_TEST_POSTGRES_URL);
assert.equal(adminUrl.hostname, '127.0.0.1');
assert.match(adminUrl.port, /^\d+$/);
assert.equal(adminUrl.search, '');
assert.equal(adminUrl.pathname, '/postgres');
const name = 'mehmaan_core_test_' + randomBytes(8).toString('hex');
const phase5 = process.argv.includes('--phase5');
const finalDashboard = process.argv.includes('--final-dashboard');
const digest = text => createHash('sha256').update(text).digest('hex');
const admin = new pg.Client({ connectionString: adminUrl.href });
const target = new URL('/' + name, adminUrl);
const runtime = new URL(target);
runtime.username = 'mehmaan_core_runtime';
runtime.password = randomBytes(32).toString('hex');
const password = randomBytes(32).toString('hex');
const workerPassword = randomBytes(32).toString('hex');
const base = 'http://127.0.0.1:3053';
const sidecar = 'http://127.0.0.1:8053';
const proxyAddress = 'http://127.0.0.1:8054';
const artifacts = '.mehmaan/phase3-evidence/' + name;
mkdirSync(artifacts, { recursive: true });
const env = { ...process.env, PAL_DATABASE_URL: target.href, PAL_ACCESS_MODE: 'demo', PAL_MODE: 'demo',
  PAL_RECEPTION_PASSWORD: password, PAL_WORKER_ACCOUNTS: JSON.stringify({ fixture: digest(workerPassword) }),
  MEHMAAN_CORE_DATABASE_URL: runtime.href, MEHMAAN_CORE_ENABLED: 'true', MEHMAAN_CORE_DEV_HOST: '127.0.0.1',
  MEHMAAN_CORE_SERVICE_URL: proxyAddress, MEHMAAN_CORE_SERVICE_TOKEN: randomBytes(32).toString('hex'),
  MEHMAAN_CORE_VAANI_MODE: 'development', MEHMAAN_CORE_DEMO_PERSONA: 'business', MEHMAAN_CORE_DEMO_HOUR: '8',
  MEHMAAN_CORE_MAYA_MODE: 'shadow',
  MEHMAAN_CONTINUOUS_LEARNING: phase5 ? 'development' : 'off',
  MEHMAAN_ARTIFACT_ROOT: artifacts + '/models', MEHMAAN_SIMULATION: '', RESEND_API_KEY: '',
  SARVAM_API_KEY: '', GROQ_API_KEY: '', MEHMAAN_BLOCK_SPEECH_NETWORK: '1', NEXT_TELEMETRY_DISABLED: '1',
  OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1',
};
const python = process.env.CORE_PYTHON || (process.platform === 'win32'
  ? '.mehmaan/core-python/Scripts/python.exe' : '.mehmaan/core-python/bin/python');
const binary = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium',
].find(existsSync);
const worker = 'mehmaan_core_runtime';
const running = new Set();
const result = {};
let db, browser;
let pendingRead;
const relay = createServer(async (request, response) => {
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const input = Buffer.concat(chunks);
    const headers = Object.fromEntries(Object.entries(request.headers).filter(([key]) => ['authorization', 'content-type'].includes(key) || key.startsWith('x-core-')));
    const upstream = await fetch(sidecar + request.url, { method: request.method, headers,
      ...(input.length && { body: input }) });
    const payload = await upstream.text();
    if (pendingRead && input.length && JSON.parse(input).op === 'list' && headers['x-core-audience'] === 'guest') {
      const gate = pendingRead;
      pendingRead = undefined;
      gate.captured();
      await gate.release;
    }
    response.writeHead(upstream.status, { 'Content-Type': 'application/json' }).end(payload);
  } catch { response.writeHead(503, { 'Content-Type': 'application/json' }).end('{"error":"Fixture CORE offline"}'); }
});

function start(command, args, extra = {}) {
  const child = spawn(command, args, { env: { ...env, ...extra }, stdio: 'inherit', windowsHide: true });
  const ready = once(child, 'close');
  ready.catch(() => undefined);
  const entry = { child, ready };
  running.add(entry);
  return entry;
}
async function stop(entry) {
  if (!entry) return;
  if (entry.child.exitCode === null && entry.child.signalCode === null) {
    if (process.platform === 'win32') {
      const [code] = await once(spawn('taskkill.exe', ['/PID', String(entry.child.pid), '/T', '/F'],
        { stdio: 'ignore', windowsHide: true }), 'close');
      if (code && entry.child.exitCode === null && entry.child.signalCode === null) {
        // The venv launcher owns a second Python process. Terminate only this fixture's child tree.
        const stopTree = `
import ctypes as c
from ctypes import wintypes as w
import sys
kernel = c.WinDLL("kernel32", use_last_error=True)
class Process(c.Structure):
    _fields_ = [("size", w.DWORD), ("usage", w.DWORD), ("pid", w.DWORD),
                ("heap", c.c_size_t), ("module", w.DWORD), ("threads", w.DWORD), ("parent", w.DWORD),
                ("priority", w.LONG), ("flags", w.DWORD), ("name", w.WCHAR * 260)]
kernel.CreateToolhelp32Snapshot.restype = w.HANDLE
kernel.OpenProcess.restype = w.HANDLE
kernel.Process32FirstW.argtypes = kernel.Process32NextW.argtypes = [w.HANDLE, c.POINTER(Process)]
kernel.TerminateProcess.argtypes = [w.HANDLE, w.UINT]
kernel.CloseHandle.argtypes = [w.HANDLE]
snapshot = kernel.CreateToolhelp32Snapshot(2, 0)
entry = Process()
entry.size = c.sizeof(entry)
parents = {}
found = kernel.Process32FirstW(snapshot, c.byref(entry))
while found:
    parents.setdefault(entry.parent, []).append(entry.pid)
    found = kernel.Process32NextW(snapshot, c.byref(entry))
kernel.CloseHandle(snapshot)
def terminate(pid):
    for child in parents.get(pid, []):
        terminate(child)
    handle = kernel.OpenProcess(1, False, pid)
    if handle:
        kernel.TerminateProcess(handle, 1)
        kernel.CloseHandle(handle)
terminate(int(sys.argv[1]))
`;
        await once(spawn(python, ['-c', stopTree, String(entry.child.pid)],
          { stdio: 'ignore', windowsHide: true }), 'close');
        if (entry.child.exitCode === null && entry.child.signalCode === null) entry.child.kill();
      }
    } else entry.child.kill();
  }
  await entry.ready;
  running.delete(entry);
}
async function poll(check, timeout = 35000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const value = await check();
    if (value) return value;
    await wait(250);
  }
  throw new Error('Fixture did not reach the expected state');
}
async function bootPython() {
  const api = start(python, ['-m', 'uvicorn', 'brain.main:app', '--host', '127.0.0.1', '--port', '8053', '--no-access-log']);
  await poll(() => fetch(sidecar + '/health').then(response => response.status === 401).catch(() => false));
  return api;
}
async function bootNext(mode = 'demo', overrides = {}) {
  const site = start(process.execPath, ['--require', './tooling/block-pal-network.cjs', 'node_modules/next/dist/bin/next',
    'start', '-H', '127.0.0.1', '-p', '3053'], { PAL_ACCESS_MODE: mode, ...overrides });
  await poll(() => fetch(base + '/api/status').then(response => response.ok).catch(() => false));
  return site;
}
function client() {
  return { cookie: '', async request(path, input, expected = 200) {
    const response = await fetch(base + path, { headers: { origin: base, cookie: this.cookie, 'content-type': 'application/json' },
      ...(input && { method: 'POST', body: JSON.stringify(input) }), signal: AbortSignal.timeout(10000) });
    const data = await response.json();
    assert.equal(response.status, expected, path + ': ' + JSON.stringify(data).slice(0, 240));
    this.cookie = response.headers.get('set-cookie')?.split(';')[0] ?? this.cookie;
    this.serverTiming = response.headers.get('server-timing');
    return data;
  } };
}
const submit = (session, input) => session.request('/api/core/lab/jobs', { key: randomUUID(), ...input }, 202);
const turn = (session, input) => session.request('/api/pal', { op: 'turn', turn: { turnId: randomUUID(), locale: 'en-IN', ...input } });
const teach = (session, text, locale = 'en-IN') => session.request('/api/core/memory', { op: 'preview', text, locale });
const preference = { op: 'preference', key: 'item', value: 'coffee' };
const jobReady = (session, id) => poll(async () => {
  const job = (await session.request('/api/core/lab')).jobs.find(row => row.job_id === id);
  assert.ok(job?.status !== 'failed', JSON.stringify(job?.result));
  return job?.status === 'completed' && job.result;
}, 90000);

try {
  await admin.connect();
  relay.listen(8054, '127.0.0.1');
  await once(relay, 'listening');
  const role = await admin.query("SELECT shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=$1", [worker]);
  if (role.rowCount) assert.equal(role.rows[0].marker, 'Mehmaan Phase 3 disposable fixture role');
  else await admin.query(`CREATE ROLE ${worker} LOGIN NOINHERIT NOBYPASSRLS PASSWORD '${runtime.password}';
    COMMENT ON ROLE ${worker} IS 'Mehmaan Phase 3 disposable fixture role'`);
  await admin.query(`CREATE DATABASE ${name}`);
  db = new pg.Client({ connectionString: target.href });
  await db.connect();
  await applyMigrations(db);
  await db.query(`GRANT USAGE ON SCHEMA mehmaan_core TO ${worker};
    GRANT SELECT, INSERT ON mehmaan_core.brain_events,mehmaan_core.brain_outbox TO ${worker};
    GRANT UPDATE(status,retry_count,lease_owner,lease_until,next_attempt_at,delivered_at) ON mehmaan_core.brain_outbox TO ${worker};
    GRANT INSERT ON mehmaan_core.brain_governance_audit TO ${worker}`);
  let api = await bootPython();
  let next = await bootNext();
  const guest = client();
  await guest.request('/api/pal');
  await guest.request('/api/core/memory', undefined, 403);
  if (finalDashboard) await guest.request('/api/core/simulations', undefined, 403);
  await guest.request('/api/pal', { op: 'local-role', role: 'staff' });
  await guest.request('/api/guest-memory', undefined, 403);
  const training = start(python, ['-m', 'brain.learning.worker']);
  const config = { rooms: 24, days: 90, occupancy: .72, orders: 1.6, seed: 42, scenario: 'mixed',
    hotel_mode: 'canonical', profile: 'smoke', languages: { en: 25, hi: 25, gu: 25, hinglish: 25 } };
  const data = await jobReady(guest, (await submit(guest, { kind: 'dataset', config })).job_id);
  const trained = await jobReady(guest, (await submit(guest, { kind: 'train', tasks: ['intent', 'recommendation', 'demand', 'anomaly'],
    dataset_id: data.dataset_id })).job_id);
  await stop(training);
  for (const model of trained.models) {
    assert.equal(model.passed, true);
    for (const action of ['approve', 'activate']) await guest.request('/api/core/lab/models', {
      model_id: model.id, version: model.version, action,
    });
  }
  result.models = trained.models;
  if (finalDashboard) {
    const before = await guest.request('/api/pal');
    const key = randomUUID();
    const config = { scenario: 'shortage', occupied_rooms: 22, hours: 8, requests_per_hour: 10,
      workers: 3, inventory: 3, demand_multiplier: 1, robots: 3, seed: 42 };
    await guest.request('/api/core/simulations', { key, config: { ...config, occupied_rooms: 25 } }, 422);
    const scenario = await guest.request('/api/core/simulations', { key, config });
    const simulationId = scenario.simulation_id;
    assert.equal(scenario.status, 'succeeded');
    assert.equal(scenario.results.source, 'simulation');
    assert.equal(scenario.results.baseline.requests, scenario.results.assisted.requests);
    assert.deepEqual(await guest.request('/api/core/simulations', { key, config }), scenario);
    await guest.request('/api/core/simulations', { key, config: { ...config, seed: 43 } }, 409);
    const isolated = client();
    await isolated.request('/api/pal');
    await isolated.request('/api/pal', { op: 'local-role', role: 'staff' });
    await isolated.request('/api/core/simulations?id=' + simulationId, undefined, 404);
    const after = await guest.request('/api/pal');
    assert.equal(after.revision, before.revision);
    assert.deepEqual(after.state, before.state);
    const activity = await guest.request('/api/core/activity');
    assert.equal(activity.filter(event => event.type === 'simulation.completed' && event.correlation === simulationId).length, 1);
    const mayaScenario = await turn(guest, { transcript: 'Show the latest shortage scenario.' });
    assert.equal(mayaScenario.result.status, 'reply');
    assert.match(mayaScenario.result.spoken, new RegExp(`Baseline completed ${scenario.results.baseline.completed} requests.*CORE-assisted completed ${scenario.results.assisted.completed}.*simulated outcomes`, 'u'));
    assert.deepEqual(mayaScenario.state, before.state);
    const { rows: evidence } = await db.query(
      'SELECT source,outcome,validation_status FROM mehmaan_core.brain_experiences WHERE simulation_id=$1', [simulationId]);
    assert.equal(evidence.length, 1);
    assert.equal(evidence[0].source, 'simulation');
    assert.equal(evidence[0].validation_status, 'validated');
    assert.equal(evidence[0].outcome.eligible_for_fitting, false);

    browser = await chromium.launch({ executablePath: binary, args: ['--use-angle=swiftshader',
      '--enable-unsafe-swiftshader', '--disable-background-networking', '--renderer-process-limit=1'] });
    const viewport = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    await viewport.addCookies([{ name: 'mehmaan_pal', value: guest.cookie.split('=')[1], url: base }]);
    const page = await viewport.newPage();
    await page.goto(base + '/core/digital-twin');
    await page.getByLabel('Saved runs').selectOption(simulationId);
    await page.getByRole('heading', { name: 'Inventory shortage results' }).waitFor();
    await page.getByRole('slider', { name: /Room event/ }).fill('0');
    await page.getByText('Initial room state', { exact: true }).waitFor();
    await page.getByRole('combobox', { name: /^Hotel view/u }).selectOption('ground');
    await page.getByRole('combobox', { name: /^Inspect room/u }).selectOption('102');
    await page.getByText('Room status list', { exact: true }).click();
    await page.getByText(/^Room 102 · (available|occupied|cleaning|maintenance)$/u).waitFor();
    await page.screenshot({ path: artifacts + '/final-digital-twin.png', fullPage: true });
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await page.getByRole('combobox', { name: /^Scenario/u }).selectOption('robot-unavailable');
    await page.getByRole('button', { name: 'Run comparison' }).click();
    await page.getByRole('heading', { name: 'Robots unavailable results' }).waitFor();
    await page.screenshot({ path: artifacts + '/final-human-fallback.png', fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...options) {
        return type.startsWith('webgl') ? null : original.call(this, type, ...options);
      };
    });
    await page.goto(base + '/core');
    await page.getByText('3D rendering unavailable. Select a subsystem below.').waitFor();
    await page.getByRole('button', { name: 'Digital Twin', exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Reset camera' }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: artifacts + '/final-overview-mobile.png', fullPage: true });
    await browser.close();
    browser = undefined;
    result.digitalTwin = scenario;
    writeFileSync(artifacts + '/final-scenario.json', JSON.stringify(scenario, null, 2));
    console.log('Digital Twin isolation, idempotency, saved runs, MAYA scenario read and browser controls verified.');
  }
  if (phase5) {
    const authScope = digest('core-demo:' + digest(guest.cookie.split('=')[1]));
    const controlledSubject = digest('controlled synthetic recommendation fixture');
    async function sidecarPost(path, body) {
      const response = await fetch(sidecar + path, { method: 'POST', headers: {
        authorization: 'Bearer ' + env.MEHMAAN_CORE_SERVICE_TOKEN, 'x-core-kind': 'demo', 'x-core-scope': authScope,
        'x-core-subject': controlledSubject, 'x-core-audience': 'guest', 'content-type': 'application/json',
      }, body: JSON.stringify(body) });
      const data = await response.json();
      assert.equal(response.status, 200, JSON.stringify(data));
      return data;
    }
    await guest.request('/api/core/governance', { action: 'resume' });
    const automatic = start(python, ['-m', 'brain.learning.worker']);
    const deferred = await poll(async () => {
      const state = await guest.request('/api/core/governance');
      return state.settings.decision.reason?.startsWith('Insufficient') && state;
    });
    assert.equal(deferred.eligibility.ready, false);
    await sidecarPost('/vaani/memory', { op: 'consent', enabled: true });
    for (let index = 0; index < 14; index++) {
      const preferred = index % 2 === 0;
      const features = { item: 'chai', hour: 8, persona: 'business', price: 25, stock: 101 + index, preferred, recent_orders: 0 };
      const prediction = await sidecarPost('/vaani/predict', { task: 'recommendation', features });
      const id = randomUUID();
      await sidecarPost('/vaani/memory', { op: 'exposure', id, shown: ['chai'], options: [
        { id: 'chai', price: 2500, stock: features.stock, prediction: prediction.id, version: prediction.version, score: prediction.prediction },
      ] });
      await sidecarPost('/vaani/memory', { op: 'delivered', id });
      await sidecarPost('/vaani/memory', { op: 'feedback', id, value: 'chai', disposition: preferred ? 'accepted' : 'rejected' });
    }
    const report = await guest.request('/api/core/governance');
    assert.equal(report.eligibility.accepted, 7);
    assert.equal(report.eligibility.rejected, 7);
    await db.query("UPDATE mehmaan_core.learning_controls SET next_check=now() WHERE scope_id=$1", [authScope]);
    const nextJob = await poll(async () => (await db.query(`SELECT job_id FROM mehmaan_core.training_jobs
      WHERE scope_id=$1 AND request->>'trigger'='automatic'`, [authScope])).rows[0]?.job_id, 55000);
    const learnedCandidate = await jobReady(guest, nextJob);
    assert.equal(learnedCandidate.feedback_rows, 14);
    const candidate = learnedCandidate.models[0];
    await guest.request('/api/core/lab/models', { model_id: candidate.id, version: candidate.version, action: 'activate' }, 409);
    let chosen = candidate;
    if (!candidate.passed) {
      await guest.request('/api/core/lab/models', { model_id: candidate.id, version: candidate.version, action: 'approve' }, 409);
      chosen = (await jobReady(guest, (await submit(guest, { kind: 'train', tasks: ['recommendation'], dataset_id: data.dataset_id })).job_id)).models[0];
      assert.equal(chosen.passed, true);
    }
    for (const action of ['approve', 'activate']) await guest.request('/api/core/lab/models',
      { model_id: chosen.id, version: chosen.version, action });
    const input = { task: 'recommendation', features: { item: 'chai', hour: 8, persona: 'business', price: 25, stock: 15, preferred: true, recent_orders: 2 } };
    assert.equal((await guest.request('/api/core/lab/predict', input)).model_id, chosen.id);
    await guest.request('/api/core/lab/models', { model_id: chosen.id, version: chosen.version, action: 'rollback' });
    assert.equal((await guest.request('/api/core/lab/predict', input)).version, 1);
    await guest.request('/api/core/governance', { action: 'pause' });
    await stop(automatic);
    const orphan = await submit(guest, { kind: 'evaluation', model_id: chosen.id, version: chosen.version });
    await db.query(`UPDATE mehmaan_core.training_jobs SET status='running', attempts=1, stage='evaluating',
      worker=$2,lease_until=now()-interval '1 second' WHERE job_id=$1`, [orphan.job_id, randomUUID()]);
    const replacement = start(python, ['-m', 'brain.learning.worker']);
    await jobReady(guest, orphan.job_id);
    assert.equal((await db.query('SELECT attempts FROM mehmaan_core.training_jobs WHERE job_id=$1', [orphan.job_id])).rows[0].attempts, 2);
    await stop(replacement);
    const lab = await guest.request('/api/core/lab');
    const inspection = lab.models.find(model => model.model_id === candidate.id);
    const manifest = lab.datasets.find(dataset => dataset.dataset_id === inspection.dataset_id);
    assert.equal(manifest.parent_dataset_id, data.dataset_id);
    const snapshot = readFileSync('.mehmaan/training-datasets/' + manifest.dataset_id + '/v1.json');
    assert.equal(createHash('sha256').update(snapshot).digest('hex'), manifest.checksum);
    assert.deepEqual(JSON.parse(snapshot).manifest, manifest.splits);
    assert.ok(inspection.evaluation_metrics.details.active_comparison);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM mehmaan_core.training_jobs WHERE scope_id=$1 AND request->>'trigger'='automatic'", [authScope])).rows[0].n, 1);
    if (!process.argv.includes('--api-only') || process.argv.includes('--governance-browser')) {
      browser = await chromium.launch({ executablePath: binary, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
        '--renderer-process-limit=1', '--in-process-gpu'] });
      const context = await browser.newContext({ viewport: { width: 1120, height: 800 }, deviceScaleFactor: 1 });
      await context.addCookies([{ name: 'mehmaan_pal', value: guest.cookie.split('=')[1], url: base }]);
      const page = await context.newPage();
      async function capture(page, file) {
        try {
          await page.screenshot({ path: artifacts + '/' + file, animations: 'disabled' });
        } catch (error) {
          if (!String(error).includes('Unable to capture screenshot')) throw error;
          const connection = await page.context().newCDPSession(page);
          try {
            const frame = await connection.send('Page.captureScreenshot', { format: 'png', fromSurface: false });
            writeFileSync(artifacts + '/' + file, Buffer.from(frame.data, 'base64'));
          } finally { await connection.detach(); }
        }
      }
      await page.goto(base + '/core/evolution');
      const version = page.getByRole('region', { name: 'Model lineage' }).getByRole('button', { name: new RegExp('Guest recommendation v' + candidate.version) });
      await version.click();
      await page.getByRole('region', { name: 'Lineage evidence' }).getByText('Parent snapshot', { exact: false }).waitFor();
      await capture(page, 'brain-evolution.png');
      await page.getByRole('region', { name: 'Lineage evidence' }).scrollIntoViewIfNeeded();
      await capture(page, 'model-comparison.png');
      await page.goto(base + '/core/governance');
      await page.getByText('7 accepted, 7 rejected.', { exact: false }).waitFor();
      await capture(page, 'ai-governance.png');
      await page.goto(base + '/core');
      await page.locator('[data-event="learning.dataset_created"]').waitFor();
      await capture(page, 'continuous-learning-activity.png');
      await context.close();
      const fallback = await browser.newContext({ viewport: { width: 390, height: 820 } });
      await fallback.addCookies([{ name: 'mehmaan_pal', value: guest.cookie.split('=')[1], url: base }]);
      await fallback.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...options) {
          return type.startsWith('webgl') ? null : original.call(this, type, ...options);
        };
      });
      const mobile = await fallback.newPage();
      await mobile.goto(base + '/core/evolution');
      await mobile.getByText('3D is unavailable.', { exact: false }).waitFor();
      const alternate = mobile.getByRole('region', { name: 'Model lineage' }).getByRole('button', { name: new RegExp('Guest recommendation v' + candidate.version) });
      await alternate.focus();
      await alternate.press('Enter');
      await mobile.getByRole('region', { name: 'Lineage evidence' }).waitFor();
      await mobile.getByRole('region', { name: 'Lineage evidence' }).scrollIntoViewIfNeeded();
      await capture(mobile, 'brain-evolution-fallback.png');
      await browser.close();
      browser = undefined;
    }
    result.continuous = { job: nextJob, candidate, activated: chosen, outcome: inspection.evaluation_metrics,
      dataset: manifest.dataset_id, parent: manifest.parent_dataset_id, trainingSamples: manifest.splits.recommendation.splits.train,
      fitSeconds: inspection.hyperparameters.fit_seconds, eligible: report.eligibility, recoveredJobAttempts: 2,
      snapshotChecksumVerified: true,
      audit: (await guest.request('/api/core/governance')).audit.map(row => row.action) };
  }
  const unknown = await teach(guest, 'Moonrise special');
  assert.equal(unknown.canonical, undefined);
  const learned = await guest.request('/api/core/memory', {
    op: 'teach', id: unknown.id, item: 'coffee', quantity: 2, disposition: 'misunderstood',
  });
  assert.equal(learned.status, 'validated');
  const repeated = await teach(guest, 'Moonrise special');
  assert.equal(repeated.canonical, 'coffee:2');
  assert.equal(repeated.influence, true);
  assert.equal(repeated.retrieved.id, learned.memory.id);
  const changed = await guest.request('/api/core/memory', {
    op: 'teach', id: repeated.id, item: 'coffee', quantity: 3, disposition: 'amended',
  });
  assert.equal(changed.status, 'amendment');
  assert.equal((await teach(guest, 'Moonrise special')).canonical, 'coffee:2');
  result.correction = { id: learned.memory.id, experience: learned.memory.evidence.experience, replay: repeated.canonical };
  result.intent = [];
  for (const [input, language] of [
    ['Send me a coffee please', 'en-IN'], ['कृपया दो कॉफी भेज दीजिए', 'hi-IN'],
    ['બે કોફી આપશો', 'gu-IN'], ['coffee le aao please', 'hi-IN-x-hinglish'],
    ['I cannot breathe', 'en-IN'], ['I am allergic to peanuts', 'en-IN'], ['How much is my bill?', 'en-IN'],
  ]) {
    const preview = await teach(guest, input, language);
    result.intent.push({ input, language, model: preview.intent, pal: preview.status });
  }
  assert.ok(result.intent.slice(-3).every(row => row.model.status === 'unsupported'));
  await teach(guest, 'What time is check-in?');
  assert.ok((await guest.request('/api/core/memory')).memories.some(row => row.type === 'semantic'));
  await guest.request('/api/core/memory', preference);
  const activity = await guest.request('/api/core/activity');
  for (const type of ['memory.created', 'memory.retrieved', 'interpretation.corrected', 'experience.validated', 'prediction.completed']) {
    assert.ok(activity.some(entry => entry.type === type), type + ' missing');
  }
  const staffCookie = guest.cookie;
  if (finalDashboard) {
    browser = await chromium.launch({ executablePath: binary, args: ['--use-angle=swiftshader',
      '--enable-unsafe-swiftshader', '--disable-background-networking', '--renderer-process-limit=1'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    await context.addCookies([{ name: 'mehmaan_pal', value: staffCookie.split('=')[1], url: base }]);
    const page = await context.newPage();
    for (const [path, heading, file, ready] of [
      ['', 'Neural Overview', 'overview', () => page.locator('[data-event="interpretation.corrected"]').first()],
      ['/training', 'Training Laboratory', 'training', () => page.getByText('Inspect dataset', { exact: true }).first()],
      ['/memory', 'Memory Explorer', 'memory', () => page.getByRole('button', { name: /order interpretation correction/i }).first()],
      ['/evolution', 'Brain Evolution', 'evolution', () => page.getByRole('heading', { name: 'Guest recommendation', exact: true }).first()],
      ['/governance', 'AI Governance', 'governance', () => page.getByText(/Guest recommendation v2.*rejected/u).first()],
    ]) {
      await page.goto(base + '/core' + path, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { name: heading, exact: true, level: 1 }).waitFor();
      await ready().waitFor();
      if (file === 'memory') await ready().click();
      await page.screenshot({ path: artifacts + '/final-' + file + '.png', fullPage: true });
    }
    await browser.close();
    browser = undefined;
    console.log('Six CORE tabs captured with persisted scenario, model and teaching evidence.');
  }
  if (!process.argv.includes('--api-only')) {
    const launch = args => chromium.launch({ executablePath: binary, args: ['--disable-background-networking',
      '--renderer-process-limit=1', '--enable-unsafe-swiftshader', ...args] });
    browser = await launch(['--use-angle=swiftshader']);
    const context = await browser.newContext({ viewport: { width: 1400, height: 980 } });
    await context.addCookies([{ name: 'mehmaan_pal', value: staffCookie.split('=')[1], url: base }]);
    const page = await context.newPage();
    await page.goto(base + '/core/memory', { waitUntil: 'domcontentloaded' });
    const canvas = page.locator('canvas[data-memory-canvas]');
    await canvas.waitFor();
    await page.getByRole('button', { name: /order interpretation correction/i }).click();
    await page.getByText(learned.memory.id, { exact: true }).waitFor();
    await page.screenshot({ path: artifacts + '/memory-explorer.png', fullPage: true });
    const graph = await canvas.boundingBox();
    await page.mouse.move(graph.x + graph.width * .5, graph.y + graph.height * .5);
    await page.mouse.down();
    await page.mouse.move(graph.x + graph.width * .57, graph.y + graph.height * .45, { steps: 5 });
    await page.mouse.up();
    await page.mouse.wheel(0, -150);
    await page.getByRole('button', { name: 'Reset camera' }).click();
    const measured = await canvas.evaluate(graph => new Promise(resolve => {
      let frames = 0;
      const from = performance.now();
      const before = Number(graph.dataset.drawCount);
      const sample = now => now - from >= 1000 ? resolve({ frames, milliseconds: now - from,
        rendererDraws: Number(graph.dataset.drawCount) - before }) :
        (frames++, requestAnimationFrame(sample));
      requestAnimationFrame(sample);
    }));
    result.browserFrameCallbacks = measured;
    await page.getByRole('textbox', { name: 'Request' }).fill('Moonrise special');
    await page.getByRole('button', { name: 'Inspect interpretation' }).click();
    await page.getByText('Retrieved correction changed this interpretation.').waitFor();
    await poll(async () => Number(await canvas.getAttribute('data-active-paths', { timeout: 1000 })) > 0);
    result.memoryPathAnimated = true;
    await page.getByRole('region', { name: 'Teach the Brain' }).screenshot({ path: artifacts + '/teach-the-brain.png' });
    await page.goto(base + '/core', { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'VAANI memory and feedback' }).waitFor();
    await page.getByText('memory retrieved', { exact: true }).first().waitFor();
    await page.screenshot({ path: artifacts + '/neural-overview.png', fullPage: true });
    await page.goto(base + '/core/memory', { waitUntil: 'domcontentloaded' });
    await page.locator('canvas[data-memory-canvas]').waitFor();
    await page.getByRole('link', { name: 'Neural Overview' }).click();
    await page.locator('canvas[data-memory-canvas]').waitFor({ state: 'detached' });
    result.memoryRendererUnmounted = true;
    await browser.close();
    browser = await launch(['--disable-webgl']);
    const fallback = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await fallback.addCookies([{ name: 'mehmaan_pal', value: staffCookie.split('=')[1], url: base }]);
    const list = await fallback.newPage();
    await list.goto(base + '/core/memory', { waitUntil: 'domcontentloaded' });
    await list.getByText(/3D is unavailable/).waitFor();
    await list.getByRole('button', { name: /order interpretation correction/i }).press('Enter');
    await list.getByText(learned.memory.id, { exact: true }).waitFor();
    assert.equal(await list.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await list.screenshot({ path: artifacts + '/memory-mobile-fallback.png', fullPage: true });
    await browser.close();
    browser = undefined;
  }
  await guest.request('/api/pal', { op: 'local-role', role: 'guest' });
  await guest.request('/api/guest-memory', preference, 409);
  await guest.request('/api/guest-memory', { op: 'consent', enabled: true });
  const saved = await guest.request('/api/guest-memory', preference);
  const replacement = await guest.request('/api/guest-memory', { ...preference, value: 'chai' });
  assert.equal(replacement.id, saved.id);
  assert.equal(replacement.version, saved.version + 1);
  assert.equal((await guest.request('/api/guest-memory', preference)).version, saved.version + 2);
  const original = await guest.request('/api/pal');
  const other = client();
  await other.request('/api/pal');
  assert.deepEqual((await other.request('/api/guest-memory')).memories, []);
  await other.request('/api/guest-memory', { op: 'consent', enabled: true });
  await other.request('/api/guest-memory', { op: 'delete', id: saved.id }, 404);
  const offer = await turn(guest, { transcript: 'Suggest a hot drink' });
  const shown = offer.result.memory.recommendation;
  assert.equal(shown.options[0].id, 'coffee');
  assert.match(shown.reason, /saved preference/i);
  assert.equal(offer.state.orders.length, original.state.orders.length);
  const like = { op: 'feedback', id: shown.id, value: 'coffee', disposition: 'accepted' };
  await guest.request('/api/guest-memory', like, 404);
  await guest.request('/api/guest-memory', { op: 'delivered', id: shown.id });
  await other.request('/api/guest-memory', like, 404);
  const [one, two] = await Promise.all([guest.request('/api/guest-memory', like), guest.request('/api/guest-memory', like)]);
  assert.equal(one.id, two.id);
  const scopedOffer = (await guest.request('/api/guest-memory')).memories.find(row => row.key === 'offer-' + shown.id.replaceAll('-', ''));
  assert.equal(scopedOffer.content.eligible.filter(item => item.prediction).length, 2);
  const { rows: [logged] } = await db.query(`SELECT f.prediction_id,f.disposition,x.validation_status
    FROM mehmaan_core.brain_feedback f JOIN mehmaan_core.brain_experiences x ON x.source_event_id=f.event_id
    WHERE f.feedback_id=$1`, [one.evidence.feedback]);
  assert.equal(logged.disposition, 'accepted');
  assert.ok(logged.prediction_id);
  assert.equal(logged.validation_status, 'validated');
  result.personalization = { preference: saved.id, offer: scopedOffer.id, prediction: logged.prediction_id,
    feedback: one.evidence.feedback, experience: one.evidence.experience, shown: shown.options.map(item => item.id) };
  if (!process.argv.includes('--api-only')) {
    browser = await chromium.launch({ executablePath: binary, args: ['--disable-background-networking', '--disable-webgl'] });
    const context = await browser.newContext({ viewport: { width: 1380, height: 980 } });
    await context.addCookies([{ name: 'mehmaan_pal', value: guest.cookie.split('=')[1], url: base }]);
    const page = await context.newPage();
    await page.goto(base + '/login?tab=voice', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Type instead' }).click();
    await page.getByRole('textbox', { name: 'Type your request' }).fill('Suggest a hot drink');
    const sent = page.waitForResponse(response => response.url().endsWith('/api/pal') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    assert.equal((await sent).ok(), true);
    await page.getByText(/based on your saved preference/i).waitFor();
    await page.getByText(/we currently have/i).first().waitFor();
    await page.getByRole('button', { name: 'Stay preferences', exact: true }).click();
    await page.getByRole('button', { name: 'Delete preference', exact: true }).waitFor();
    await page.screenshot({ path: artifacts + '/vaani-preferences.png', fullPage: true });
    await browser.close();
    browser = undefined;
  }
  await stop(api);
  await stop(next);
  api = await bootPython();
  next = await bootNext();
  assert.ok((await guest.request('/api/guest-memory')).memories.some(row => row.id === saved.id));
  const model = trained.models.find(row => row.task === 'recommendation');
  const file = artifacts + '/models/recommendation/' + model.id + '/v' + model.version + '/artifact.bin';
  renameSync(file, file + '.fixture-away');
  try {
    const fallbackOffer = await turn(guest, { transcript: 'Recommend a hot drink' });
    assert.equal(fallbackOffer.result.memory.recommendation.options[0].id, 'coffee');
    const fallbackId = fallbackOffer.result.memory.recommendation.id.replaceAll('-', '');
    const fallbackEvidence = (await guest.request('/api/guest-memory')).memories.find(row => row.key === 'offer-' + fallbackId);
    assert.equal(fallbackEvidence.content.fallback, 'model unavailable');
    assert.ok(fallbackEvidence.content.eligible.every(row => !row.prediction));
    result.missingArtifactFallback = true;
  } finally { renameSync(file + '.fixture-away', file); }
  await stop(api);
  const baseline = await turn(guest, { transcript: 'Suggest a hot drink' });
  assert.match(baseline.result.spoken, /prefer/i);
  assert.equal(baseline.result.memory, undefined);
  api = await bootPython();
  const runtimeDb = new pg.Client({ connectionString: runtime.href });
  await runtimeDb.connect();
  try {
    const scope = digest('core-demo:' + digest(guest.cookie.split('=')[1]));
    await runtimeDb.query('BEGIN');
    await runtimeDb.query("SELECT set_config('mehmaan.scope_kind','demo',true),set_config('mehmaan.scope_id',$1,true)", [scope]);
    assert.equal((await runtimeDb.query('SELECT memory_id FROM mehmaan_core.brain_memories WHERE memory_id=$1', [saved.id])).rowCount, 0);
    await runtimeDb.query('ROLLBACK');
    await db.query("UPDATE mehmaan_core.brain_memories SET created_at=now()-interval '2 day',expires_at=now()-interval '1 day' WHERE memory_id=$1", [saved.id]);
    await runtimeDb.query('BEGIN');
    await runtimeDb.query("SELECT set_config('mehmaan.scope_kind','demo',true),set_config('mehmaan.scope_id',$1,true)", [scope]);
    assert.equal((await runtimeDb.query('SELECT mehmaan_core.expire_memories() AS count')).rows[0].count, 1);
    await runtimeDb.query('COMMIT');
    assert.equal((await db.query('SELECT memory_id FROM mehmaan_core.brain_memories WHERE memory_id=$1', [saved.id])).rowCount, 0);
  } finally { await runtimeDb.end(); }
  const selectable = (await turn(guest, { transcript: 'Recommend a hot drink' })).result.memory.recommendation;
  await guest.request('/api/guest-memory', { op: 'delivered', id: selectable.id });
  const selected = selectable.options.find(option => option.id === 'tea');
  assert.ok(selected);
  const quote = await turn(guest, { transcript: 'One tea' });
  assert.equal(quote.result.status, 'pending');
  await turn(guest, { confirm: quote.result.pending.id });
  const selection = await poll(async () => (await guest.request('/api/guest-memory')).memories
    .find(row => row.content.disposition === 'selected' && row.content.item === 'tea'));
  assert.ok(selection.evidence.feedback);
  result.confirmedSelection = { evidence: selection.id, feedback: selection.evidence.feedback };
  const collector = start(python, ['-m', 'brain.worker']);
  const operational = await poll(async () => (await db.query(`
    SELECT memory_id FROM mehmaan_core.brain_memories WHERE memory_type='operational' AND guest_ref IS NULL LIMIT 1
  `)).rows[0]);
  result.operationalMemory = operational.memory_id;
  await stop(collector);
  await guest.request('/api/guest-memory', { op: 'consent', enabled: false });
  assert.deepEqual((await guest.request('/api/guest-memory')).memories, []);
  await guest.request('/api/pal', { op: 'local-role', role: 'staff' });
  assert.equal((await guest.request('/api/core/lab')).feedback.ready, phase5);
  if (!phase5) await guest.request('/api/core/lab/jobs', { key: randomUUID(), kind: 'train', tasks: ['recommendation'],
    dataset_id: data.dataset_id, include_feedback: true }, 409);
  await stop(next);
  next = await bootNext('hotel');
  const reception = client(), workerSession = client(), first = client(), second = client();
  await reception.request('/api/pal', { op: 'reception-login', password });
  await workerSession.request('/api/pal', { op: 'worker-login', username: 'fixture', password: workerPassword });
  const roomCommand = (session, command, status) => session.request('/api/pal', { op: 'room-operation', command }, status);
  async function prepareRoom(room) {
    const cleaning = (await reception.request('/api/pal')).roomOperations.tasks.filter(task => task.room === room && task.status === 'pending');
    assert.equal(cleaning.length, 1);
    const [{ id }] = cleaning;
    await roomCommand(reception, { op: 'approve-readiness', id, inspected: true }, 409);
    await roomCommand(workerSession, { op: 'claim-cleaning', id });
    await roomCommand(workerSession, { op: 'complete-cleaning', id, inspected: true });
    await roomCommand(reception, { op: 'approve-readiness', id, inspected: true });
  }
  await workerSession.request('/api/core/memory', undefined, 403);
  await workerSession.request('/api/guest-memory', undefined, 403);
  await reception.request('/api/pal', { op: 'check-in', room: '1002', email: 'fixture@example.invalid' }, 422);
  const now = Date.now();
  const booking = { op: 'reserve', room: '302', id: randomUUID(), arrival: now - 60000, departure: now + 3600000 };
  await roomCommand(reception, booking);
  await roomCommand(reception, { ...booking, id: randomUUID() }, 409);
  await reception.request('/api/pal', { op: 'check-in', room: '302', email: 'fixture@example.invalid' }, 409);
  const booked = await reception.request('/api/pal', { op: 'check-in', room: '302', email: 'fixture@example.invalid', reservation: booking.id });
  assert.ok(booked.code);
  await roomCommand(reception, { op: 'maintenance', room: '302' }, 409);
  await roomCommand(reception, { op: 'maintenance', room: '303' });
  await reception.request('/api/pal', { op: 'check-in', room: '303', email: 'fixture@example.invalid' }, 409);
  await roomCommand(reception, { op: 'release-maintenance', room: '303', inspected: true });
  assert.equal((await reception.request('/api/pal')).roomOperations.rooms.find(room => room.room === '303').status, 'available');
  const stay = await reception.request('/api/pal', { op: 'check-in', room: '102', email: 'fixture@example.invalid' });
  await reception.request('/api/pal', { op: 'check-in', room: '102', email: 'fixture@example.invalid' }, 409);
  await first.request('/api/pal', { op: 'guest-login', code: stay.code });
  assert.equal((await first.request('/api/pal')).actor.room, '102');
  const transferFrom = await first.request('/api/pal');
  const coffeeStock = await reception.request('/api/pal', { op: 'manual', requestId: randomUUID(),
    action: { type: 'INVENTORY', action: { kind: 'adjust', id: 'coffee', revision: 0,
      movement: { kind: 'receive', quantity: 10 }, at: new Date().toISOString(), source: 'Staff dashboard' } } });
  assert.equal(coffeeStock.applied, true);
  await first.request('/api/guest-memory', { op: 'consent', enabled: true });
  const stayPreference = await first.request('/api/guest-memory', preference);
  await reception.request('/api/pal', { op: 'transfer-stay', room: '102', destination: '208', stayId: transferFrom.actor.stayId });
  assert.equal((await first.request('/api/pal')).actor.room, '208');
  assert.ok((await first.request('/api/guest-memory')).memories.some(row => row.id === stayPreference.id));
  await reception.request('/api/pal', { op: 'transfer-stay', room: '208', destination: '102', stayId: transferFrom.actor.stayId }, 409);
  await prepareRoom('102');
  await reception.request('/api/pal', { op: 'transfer-stay', room: '208', destination: '102', stayId: transferFrom.actor.stayId });
  assert.equal((await first.request('/api/pal')).actor.stayId, transferFrom.actor.stayId);
  const originalQuote = await turn(first, { transcript: 'Bring one coffee' });
  const initialTiming = first.serverTiming;
  const review = originalQuote.result.memory.review;
  const corrected = await first.request('/api/guest-memory', { op: 'teach', id: review,
    disposition: 'misunderstood', item: 'coffee', quantity: 2 });
  assert.equal(corrected.status, 'validated');
  assert.equal(corrected.eligible, false);
  const { rows: [correction] } = await db.query(`SELECT labels,outcome FROM mehmaan_core.brain_experiences
    WHERE experience_id=$1`, [corrected.memory.evidence.experience]);
  assert.deepEqual(correction.labels, { schema_version: 1, reason: 'misinterpretation', intent: 'order', item: 'coffee', quantity: 2 });
  assert.equal(correction.outcome.eligible_for_fitting, false);
  await turn(first, { cancel: true });
  const revised = await turn(first, { transcript: 'Bring one coffee' });
  assert.equal(revised.result.memory.correction, true);
  result.correctionTiming = { mode: 'local PostgreSQL and CORE sidecar, server stages, one turn per case',
    beforeCorrection: initialTiming, retrievedCorrection: first.serverTiming };
  assert.match(result.correctionTiming.retrievedCorrection, /interpretation;dur=\d+\.\d, memory;dur=(?!0\.0)\d+\.\d/u);
  await turn(first, { cancel: true });
  const need = await turn(first, { transcript: 'The air conditioner is not working' });
  const filed = need.result.pending ? await turn(first, { confirm: need.result.pending.id }) : need;
  assert.ok(filed.state.escalations.some(request => request.room === '102'));
  assert.ok((await workerSession.request('/api/pal')).workerRequests.some(request => request.room === '102'));
  assert.match((await turn(reception, { transcript: 'What is hotel occupancy?' })).result.spoken, /2 of 24 guest rooms/);
  if (!process.argv.includes('--api-only')) {
    browser = await chromium.launch({ executablePath: binary, args: ['--use-angle=swiftshader',
      '--enable-unsafe-swiftshader', '--disable-background-networking', '--renderer-process-limit=1'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: 'mehmaan_pal', value: reception.cookie.split('=')[1], url: base }]);
    const page = await context.newPage();
    await page.goto(base + '/login?tab=rooms', { waitUntil: 'domcontentloaded' });
    const directory = page.getByRole('region', { name: 'Room directory', exact: true });
    await directory.getByRole('cell', { name: '308', exact: true }).waitFor();
    assert.equal(await directory.getByRole('row').count(), 25);
    for (const floor of ['ground', 'first', 'second']) {
      await page.getByLabel('Floor', { exact: true }).selectOption(floor);
      assert.equal(await directory.getByRole('row').count(), 9);
    }
    await page.getByLabel('Floor', { exact: true }).selectOption('all');
    await page.getByRole('button', { name: 'Open hotel view' }).click();
    await page.getByLabel('Hotel view').selectOption('ground');
    const room102 = page.getByRole('button', { name: 'Inspect room 102' });
    await room102.click();
    await page.getByText('Room 102 · Ground floor · Occupied', { exact: true }).waitFor();
    await page.screenshot({ path: artifacts + '/canonical-reception.png' });
    await page.goto(base + '/core/training', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Hotel view').selectOption('first');
    await page.getByRole('combobox', { name: 'Inspect room', exact: true }).selectOption('203');
    await page.getByText(/Room 203 · First floor · Synthetic/).waitFor();
    await page.locator('canvas[data-view="first"]').waitFor();
    await page.screenshot({ path: artifacts + '/canonical-training.png' });
    await page.getByRole('combobox', { name: 'Hotel mode', exact: true }).selectOption('experimental');
    await page.getByRole('spinbutton', { name: 'Room count' }).fill('40');
    assert.match((await turn(reception, { transcript: 'What is hotel occupancy?' })).result.spoken, /2 of 24 guest rooms/);
    await browser.close();
    browser = undefined;
  }
  await first.request('/api/guest-memory', { op: 'consent', enabled: true });
  const real = await first.request('/api/guest-memory', { op: 'preference', key: 'language', value: 'gu-IN' });
  assert.equal(real.source, 'real');
  assert.ok(!(await reception.request('/api/core/memory')).memories.some(row => row.id === real.id));
  const current = await first.request('/api/pal');
  const subject = digest(JSON.stringify(['vaani-stay-v1', current.actor.stayId, '']));
  const memoryCount = async () => (await db.query('SELECT count(*)::int AS count FROM mehmaan_core.brain_memories WHERE guest_ref=$1', [subject])).rows[0].count;
  const beforeCleanup = await memoryCount();
  assert.ok(beforeCleanup >= 3);
  const activeSummary = (await reception.request('/api/core/summary')).activeStayMemory;
  assert.ok(activeSummary.records >= beforeCleanup);
  assert.ok(activeSummary.consented >= 1);
  assert.ok(Date.parse(activeSummary.next_expiry) > Date.now());
  await db.query('BEGIN');
  await db.query("SELECT mehmaan_core.record_stay_lifecycle($1,'guest.checked_out',$2)", [subject, randomUUID()]);
  await db.query('ROLLBACK');
  assert.equal((await db.query('SELECT 1 FROM mehmaan_core.closed_memory_stays WHERE subject=$1', [subject])).rowCount, 0);
  assert.equal(await memoryCount(), beforeCleanup);
  let release;
  const captured = new Promise(resolve => {
    pendingRead = { captured: resolve, release: new Promise(resolve => { release = resolve; }) };
  });
  const stale = first.request('/api/guest-memory', undefined, 401);
  await Promise.race([captured, wait(5000).then(() => { throw new Error('Delayed read was never captured'); })]);
  await reception.request('/api/pal', { op: 'close-stay', room: '102', stayId: current.actor.stayId });
  release();
  await stale;
  await first.request('/api/guest-memory', undefined, 401);
  await first.request('/api/guest-memory', { op: 'teach', id: review, disposition: 'amended', item: 'coffee', quantity: 3 }, 401);
  await first.request('/api/guest-memory', { op: 'feedback', id: randomUUID(), disposition: 'accepted', value: 'coffee' }, 401);
  await reception.request('/api/pal', { op: 'close-stay', room: '102', stayId: current.actor.stayId }, 409);
  const delayed = await fetch(sidecar + '/vaani/memory', { method: 'POST', headers: {
    authorization: 'Bearer ' + env.MEHMAAN_CORE_SERVICE_TOKEN, 'x-core-kind': 'hotel', 'x-core-scope': 'hotel',
    'x-core-subject': subject, 'x-core-audience': 'guest', 'content-type': 'application/json',
  }, body: JSON.stringify({ op: 'consent', enabled: true }) });
  assert.equal(delayed.status, 401);
  const writer = new pg.Client({ connectionString: runtime.href });
  await writer.connect();
  try {
    await writer.query('BEGIN');
    await writer.query("SELECT set_config('mehmaan.scope_kind','hotel',true),set_config('mehmaan.scope_id','hotel',true),set_config('mehmaan.stay_memory_summary','on',true)");
    assert.equal((await writer.query('SELECT 1 FROM mehmaan_core.brain_memories WHERE guest_ref=$1', [subject])).rowCount, 0);
    await writer.query("SELECT set_config('mehmaan.scope_kind','hotel',true),set_config('mehmaan.scope_id','hotel',true),set_config('mehmaan.subject',$1,true)", [subject]);
    await assert.rejects(writer.query(`INSERT INTO mehmaan_core.brain_memories
      (memory_id,scope_kind,scope_id,guest_ref,memory_type,source,structured_content,evidence,confidence,consent_basis,expires_at)
      VALUES(gen_random_uuid(),'hotel','hotel',$1,'preference','real','{}','{}',1,'fixture',now()+interval '1 hour')`, [subject]),
    { code: '42501' });
    await writer.query('ROLLBACK');
  } finally { await writer.end(); }
  await stop(api);
  await reception.request('/api/pal', { op: 'check-in', room: '102', email: 'fixture@example.invalid' }, 409);
  await prepareRoom('102');
  const nextStay = await reception.request('/api/pal', { op: 'check-in', room: '102', email: 'fixture@example.invalid' });
  await second.request('/api/pal', { op: 'guest-login', code: nextStay.code });
  const secondView = await second.request('/api/pal');
  assert.equal(secondView.last, undefined);
  const secondSubject = digest(JSON.stringify(['vaani-stay-v1', secondView.actor.stayId, '']));
  assert.notEqual(secondSubject, subject);
  await reception.request('/api/pal', { op: 'close-stay', room: '102', stayId: secondView.actor.stayId });
  await second.request('/api/pal', undefined, 401);
  const status = async key => (await db.query(`SELECT q.status FROM mehmaan_core.closed_memory_stays s
    JOIN mehmaan_core.brain_outbox q ON q.event_id=s.cleanup_event WHERE s.subject=$1`, [key])).rows[0]?.status;
  assert.equal(await status(subject), 'pending');
  assert.equal(await status(secondSubject), 'pending');
  assert.equal(await memoryCount(), beforeCleanup);
  api = await bootPython();
  const failureSubject = digest(randomUUID());
  await db.query("SELECT mehmaan_core.record_stay_lifecycle($1,'guest.checked_out',$2)", [failureSubject, randomUUID()]);
  const failedEvent = (await db.query('SELECT cleanup_event FROM mehmaan_core.closed_memory_stays WHERE subject=$1',
    [failureSubject])).rows[0].cleanup_event;
  const retryProbe = start(python, ['-m', 'brain.tests.lifecycle_retry_integration'], { CORE_FIXTURE_EVENT: failedEvent });
  assert.equal((await retryProbe.ready)[0], 0);
  running.delete(retryProbe);
  const pendingSummary = await reception.request('/api/core/summary');
  assert.ok(activeSummary.records - pendingSummary.activeStayMemory.records >= beforeCleanup);
  assert.ok(pendingSummary.activeStayMemory.consented < activeSummary.consented);
  assert.equal(pendingSummary.lifecycle.find(row => row.status === 'requested').count, 2);
  assert.equal(pendingSummary.lifecycle.find(row => row.status === 'failed').count, 1);
  const snapshotGeneral = async () => (await db.query(`SELECT
    (SELECT count(*) FROM mehmaan_core.brain_models) AS models,
    (SELECT count(*) FROM mehmaan_core.brain_datasets) AS datasets,
    (SELECT count(*) FROM mehmaan_core.brain_training_runs) AS runs,
    (SELECT count(*) FROM mehmaan_core.brain_evaluations) AS evaluations,
    (SELECT count(*) FROM mehmaan_core.brain_governance_audit) AS approvals,
    (SELECT count(*) FROM mehmaan_core.brain_experiences WHERE learning_task='inventory_demand') AS demand`)).rows[0];
  const hashes = () => Object.fromEntries(trained.models.map(row => [row.task,
    createHash('sha256').update(readFileSync(artifacts + '/models/' + row.task + '/' + row.id + '/v' + row.version + '/artifact.bin')).digest('hex')]));
  const generalBefore = await snapshotGeneral();
  const artifactsBefore = hashes();
  const readHotel = async () => JSON.parse((await db.query('SELECT payload FROM public.mehmaan_pal_state WHERE id=2')).rows[0].payload).state;
  const hotelBefore = await readHotel();
  const cleanupWorker = start(python, ['-m', 'brain.worker']);
  await poll(async () => await status(subject) === 'delivered' && await status(secondSubject) === 'delivered');
  const afterCleanup = await memoryCount();
  assert.equal(afterCleanup, 0);
  await stop(cleanupWorker);
  assert.deepEqual(await snapshotGeneral(), generalBefore);
  assert.deepEqual(hashes(), artifactsBefore);
  const hotelAfter = await readHotel();
  assert.deepEqual(hotelAfter.orders, hotelBefore.orders);
  assert.deepEqual(hotelAfter.billing, hotelBefore.billing);
  assert.deepEqual(hotelAfter.escalations, hotelBefore.escalations);
  assert.equal((await db.query(`SELECT count(*)::int AS count FROM mehmaan_core.brain_events completed
    JOIN mehmaan_core.brain_events requested USING(correlation_id)
    JOIN mehmaan_core.closed_memory_stays s ON s.cleanup_event=requested.event_id
    WHERE completed.event_type='memory.cleanup_completed' AND s.subject=$1`, [subject])).rows[0].count, 1);
  const third = client();
  await prepareRoom('102');
  const newInvite = await reception.request('/api/pal', { op: 'check-in', room: '102', email: 'fixture@example.invalid' });
  await third.request('/api/pal', { op: 'guest-login', code: newInvite.code });
  assert.deepEqual((await third.request('/api/guest-memory')).memories, []);
  if (!process.argv.includes('--api-only')) {
    browser = await chromium.launch({ executablePath: binary, args: ['--disable-background-networking', '--disable-webgl'] });
    const guestBrowser = await browser.newContext();
    await guestBrowser.addCookies([{ name: 'mehmaan_pal', value: third.cookie.split('=')[1], url: base }]);
    const pages = await Promise.all([guestBrowser.newPage(), guestBrowser.newPage()]);
    for (const page of pages) {
      await page.goto(base + '/login', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Stay preferences', exact: true }).waitFor();
    }
    await reception.request('/api/pal', { op: 'close-stay', room: '102', stayId: (await third.request('/api/pal')).actor.stayId });
    for (const page of pages) {
      await page.getByText(/Your guest session has ended/).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Stay preferences', exact: true }).count(), 0);
    }
    await pages[0].screenshot({ path: artifacts + '/guest-session-ended.png' });
    await guestBrowser.close();
    const staffBrowser = await browser.newContext();
    await staffBrowser.addCookies([{ name: 'mehmaan_pal', value: reception.cookie.split('=')[1], url: base }]);
    const page = await staffBrowser.newPage();
    await page.goto(base + '/core/memory', { waitUntil: 'domcontentloaded' });
    await page.getByText('completed · 2', { exact: true }).waitFor();
    await page.screenshot({ path: artifacts + '/stay-memory-lifecycle.png', fullPage: true });
    await browser.close();
    browser = undefined;
    result.browserSessionCleanup = true;
  }
  if (process.argv.includes('--phase4') || phase5) {
    const captureOperations = !process.argv.includes('--api-only') || process.argv.includes('--operations-browser');
    if (captureOperations && process.argv.includes('--api-only')) {
      await reception.request('/api/pal', { op: 'close-stay', room: '102', stayId: (await third.request('/api/pal')).actor.stayId });
    }
    const hotelTraining = start(python, ['-m', 'brain.learning.worker']);
    const hotelData = await jobReady(reception, (await submit(reception, { kind: 'dataset', config })).job_id);
    const hotelModels = await jobReady(reception, (await submit(reception, { kind: 'train', tasks: ['demand', 'anomaly'],
      dataset_id: hotelData.dataset_id })).job_id);
    await stop(hotelTraining);
    for (const model of hotelModels.models) {
      assert.equal(model.passed, true);
      for (const action of ['approve', 'activate']) await reception.request('/api/core/lab/models', {
        model_id: model.id, version: model.version, action,
      });
    }
    // Controlled historical transactions are inserted only in the disposable fixture.
    const saved = (await db.query('SELECT payload FROM mehmaan_pal_state WHERE id=2')).rows[0];
    const document = JSON.parse(saved.payload);
    const inventory = document.state.inventory;
    const day = 86400000, offset = 19800000;
    const dayStart = Math.floor((Date.now() + offset) / day) * day - offset;
    const itemId = 'water-bottle';
    inventory.items[itemId].quantity = 1;
    const movements = [{ id: 'opening-water', itemId, kind: 'opening', before: 0, after: 80, change: 80,
      at: new Date(dayStart - 8 * day).toISOString(), source: 'Opening stock' }];
    let quantity = 80;
    for (let index = 0; index < 7; index++) {
      const units = index === 6 ? 18 : 7 + index % 2;
      movements.push({ id: `water-history-${index}`, itemId, kind: 'order', before: quantity, after: quantity - units,
        change: -units, at: new Date(dayStart - (7 - index) * day + 12 * 3600000).toISOString(), source: 'Guest order' });
      quantity -= units;
    }
    const currentTime = new Date().toISOString();
    movements.push({ id: 'water-current-allocation', itemId, kind: 'order', before: quantity, after: quantity - 2,
      change: -2, at: currentTime, source: 'Guest order' });
    quantity -= 2;
    movements.push({ id: 'water-current-wastage', itemId, kind: 'wastage', before: quantity, after: 1, change: 1 - quantity,
      at: new Date().toISOString(), source: 'Staff dashboard' });
    inventory.activity.push(...movements);
    const historicStay = document.state.billing.stays['302'];
    document.state.orders.push({ id: 'completed-financial-fixture', room: '302', stayId: historicStay.id, stayRoom: '302',
      items: ['coffee'], total: 90, phase: 'DONE', eta: '—', createdAt: new Date().toISOString(), collected: true });
    document.state.billing.charges['charge-completed-financial-fixture'] = { id: 'charge-completed-financial-fixture',
      orderId: 'completed-financial-fixture', stayId: historicStay.id, lines: [], amountPaise: 9000, status: 'paid',
      createdAt: new Date().toISOString(), paymentId: 'paid-transfer-fixture' };
    document.state.billing.attempts['paid-transfer-fixture'] = { id: 'paid-transfer-fixture', room: '302',
      stayId: historicStay.id, method: 'cash', status: 'paid', amountPaise: 9000, purpose: 'folio',
      chargeIds: ['charge-completed-financial-fixture'], createdAt: new Date().toISOString() };
    await db.query('UPDATE mehmaan_pal_state SET payload=$1 WHERE id=2', [JSON.stringify(document)]);
    const report = await reception.request('/api/pal?operations=1');
    assert.equal(report.rooms.length, 24);
    assert.ok(report.workload.some(floor => floor.floor === 'first' && floor.cleaning > 0));
    const forecast = report.forecast.find(row => row.id === itemId);
    assert.equal(forecast.usable, 1);
    assert.equal(forecast.coverage, 7);
    assert.ok(forecast.restock > 0);
    const maya = await turn(reception, { transcript: 'Which items might run out tomorrow?' });
    assert.match(maya.result.spoken, /usable units.*suggest.*restock/u);
    await workerSession.request('/api/pal?operations=1', undefined, 403);
    const anomaly = report.alerts.find(alert => alert.category === 'inventory');
    assert.ok(anomaly);
    await reception.request('/api/pal', { op: 'review-operation', id: anomaly.id, status: 'confirmed' });
    await reception.request('/api/pal', { op: 'review-operation', id: anomaly.id, status: 'confirmed' });
    const shadow = { op: 'shadow-demand', item: itemId, occupancy: 12, scenario: 'normal' };
    const prediction = await reception.request('/api/pal', shadow);
    assert.ok(Number.isFinite(prediction.prediction), JSON.stringify(prediction));
    assert.ok(Math.abs(prediction.remaining_allocations - (prediction.prediction - 2)) < 0.001);
    assert.equal((await reception.request('/api/pal', shadow)).id, prediction.id);
    assert.equal((await db.query('SELECT 1 FROM mehmaan_core.brain_predictions WHERE prediction_id=$1', [prediction.id])).rowCount, 1);
    if (phase5) {
      const day = forecast.history.at(-1).date;
      // Move the genuine forecast into the prior test day to simulate the passage of time.
      await db.query(`UPDATE mehmaan_core.brain_predictions SET created_at=now()-interval '1 day',
        predicted_output=jsonb_set(predicted_output,'{target_date}',to_jsonb($2::text)) WHERE prediction_id=$1`, [prediction.id, day]);
      const observation = { op: 'observe-allocation-day', item: itemId, day, reconciled: true };
      await workerSession.request('/api/pal', observation, 403);
      await reception.request('/api/pal', { ...observation, day: '2000-01-01' }, 409);
      const actual = await reception.request('/api/pal', observation);
      assert.equal(actual.allocated, 18);
      assert.equal((await reception.request('/api/pal', observation)).revision, actual.revision);
      const outcomes = start(python, ['-m', 'brain.learning.worker']);
      const metrics = await poll(async () => {
        const report = await reception.request('/api/core/governance');
        return report.monitoring.labeled === 1 && report.monitoring;
      });
      assert.ok(Math.abs(metrics.mae - (18 - prediction.prediction)) < .001);
      await stop(outcomes);
      await reception.request('/api/core/governance', { action: 'recover_cleanup', event_id: failedEvent });
      await reception.request('/api/core/governance', { action: 'recover_cleanup', event_id: failedEvent }, 409);
      assert.equal(await status(failureSubject), 'pending');
      const recovery = start(python, ['-m', 'brain.worker']);
      await poll(async () => await status(failureSubject) === 'delivered');
      await stop(recovery);
      result.governance = { metrics, recovered: failedEvent, duplicateOutcomeIgnored: true };
    }
    assert.equal((await reception.request('/api/pal?operations=1')).forecast.find(row => row.id === itemId).usable, 1);
    await reception.request('/api/pal', { op: 'transfer-stay', room: '302', destination: '304', stayId: historicStay.id });
    const after = (await reception.request('/api/pal')).state;
    assert.equal(after.billing.stays['304'].id, historicStay.id);
    assert.equal(after.orders.find(order => order.id === 'completed-financial-fixture').room, '302');
    assert.deepEqual(after.billing.charges, document.state.billing.charges);
    assert.deepEqual(after.billing.attempts, document.state.billing.attempts);
    const missionState = JSON.parse((await db.query('SELECT payload FROM mehmaan_pal_state WHERE id=2')).rows[0].payload);
    missionState.state.orders.push({ id: 'active-mission-fixture', room: '304', stayId: historicStay.id, stayRoom: '304',
      items: ['coffee'], total: 90, phase: 'EN_ROUTE', eta: '—', createdAt: new Date().toISOString(), assignment: {
        id: randomUUID(), robotId: 'robot_3', phase: 'EN_ROUTE', progress: 0.4,
      } });
    await db.query('UPDATE mehmaan_pal_state SET payload=$1 WHERE id=2', [JSON.stringify(missionState)]);
    const unsafe = await reception.request('/api/pal', { op: 'transfer-stay', room: '304', destination: '305', stayId: historicStay.id }, 409);
    assert.match(unsafe.error, /robot assignments/u);
    assert.equal((await reception.request('/api/pal')).state.billing.stays['304'].id, historicStay.id);
    await stop(api);
    assert.match((await reception.request('/api/pal', shadow)).fallback, /service is unavailable/u);
    await stop(next);
    next = await bootNext('hotel');
    assert.equal((await reception.request('/api/pal?operations=1')).alerts.find(alert => alert.id === anomaly.id).review.status, 'confirmed');
    api = await bootPython();
    if (captureOperations) {
      browser = await chromium.launch({ executablePath: binary, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
        '--disable-background-networking', '--renderer-process-limit=1'] });
      const context = await browser.newContext({ viewport: { width: 1240, height: 900 }, deviceScaleFactor: 1 });
      await context.addCookies([{ name: 'mehmaan_pal', value: reception.cookie.split('=')[1], url: base }]);
      const page = await context.newPage();
      await page.goto(base + '/core/digital-twin/operations', { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { name: 'Predictive Operations' }).waitFor();
      const capture = async (name, file) => {
        await page.getByRole('region', { name }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: artifacts + '/' + file, animations: 'disabled' });
      };
      await page.getByText('water-bottle ·', { exact: false }).first().waitFor();
      await capture('Predictive inventory', 'predictive-inventory.png');
      await capture('Operational alerts', 'anomaly-review.png');
      await capture('Floor workload', 'housekeeping.png');
      await page.getByLabel('Hotel view').selectOption('ground');
      await page.getByRole('button', { name: 'Inspect room 102' }).click();
      await page.getByText('Room 102 · Ground floor · Cleaning', { exact: true }).waitFor();
      await capture('Canonical hotel operations', 'room-status-3d.png');
      await page.screenshot({ path: artifacts + '/operations-dashboard.png', fullPage: true });
      await context.close();
      const fallback = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await fallback.addCookies([{ name: 'mehmaan_pal', value: reception.cookie.split('=')[1], url: base }]);
      await fallback.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...options) {
          return type.startsWith('webgl') ? null : original.call(this, type, ...options);
        };
      });
      const mobile = await fallback.newPage();
      await mobile.goto(base + '/core/digital-twin/operations', { waitUntil: 'domcontentloaded' });
      await mobile.getByText('3D rendering is unavailable in this browser.').waitFor();
      await mobile.getByRole('button', { name: '102 · cleaning' }).click();
      await mobile.getByText('Room 102 · Ground floor · Cleaning', { exact: true }).waitFor();
      await mobile.screenshot({ path: artifacts + '/room-status-fallback.png', fullPage: true });
      await browser.close();
      browser = undefined;
    }
    const oldStayInvite = await reception.request('/api/pal', { op: 'check-in', room: '301', email: 'fixture@example.invalid' });
    const oldStayGuest = client();
    await oldStayGuest.request('/api/pal', { op: 'guest-login', code: oldStayInvite.code });
    const oldStay = (await oldStayGuest.request('/api/pal')).actor.stayId;
    await oldStayGuest.request('/api/guest-memory', { op: 'consent', enabled: true });
    await stop(next);
    const palTarget = new URL(target);
    if (phase5) {
      palTarget.username = 'mehmaan_pal_' + randomBytes(6).toString('hex');
      palTarget.password = randomBytes(24).toString('hex');
      await db.query(`CREATE ROLE ${palTarget.username} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD '${palTarget.password}'`);
      await grantPalRuntime(db, palTarget.username);
      const limited = new pg.Client({ connectionString: palTarget.href });
      await limited.connect();
      try {
        await assert.rejects(limited.query('SELECT guest_ref FROM mehmaan_core.brain_memories LIMIT 1'), { code: '42501' });
        await assert.rejects(limited.query('UPDATE mehmaan_core.brain_governance_audit SET reason=reason'), { code: '42501' });
      } finally { await limited.end(); }
    }
    next = await bootNext('hotel', { MEHMAAN_CORE_ENABLED: 'false',
      ...(phase5 && { PAL_DATABASE_URL: palTarget.href, PAL_PREINITIALIZED: '1' }) });
    await reception.request('/api/pal', { op: 'close-stay', room: '301', stayId: oldStay });
    await oldStayGuest.request('/api/pal', undefined, 401);
    const oldSubject = digest(JSON.stringify(['vaani-stay-v1', oldStay, '']));
    assert.equal(await status(oldSubject), 'pending');
    if (phase5) {
      await stop(next);
      next = await bootNext('hotel', { PAL_DATABASE_URL: palTarget.href, PAL_PREINITIALIZED: '1' });
      await roomCommand(reception, { op: 'maintenance', room: '305' });
      assert.equal((await reception.request('/api/pal')).roomOperations.rooms.find(row => row.room === '305').status, 'maintenance');
      result.governance.restrictedPalCheckout = true;
    }
    result.operations = { prediction, forecast, reviewed: anomaly.id, workload: report.workload, paidHistoryPreserved: true,
      unsafeTransferDenied: true, checkoutCleanupWithCoreDisabled: true };
  }
  result.lifecycle = { beforeCleanup, afterCleanup, staleRead: '401', delayedWrite: delayed.status,
    outageCleanup: await status(secondSubject), sameEmailFreshStay: true, retryAndFailure: true, preservedGeneral: generalBefore };
  result.canonicalHotel = { rooms: 24, floors: 3, duplicateOccupancyDenied: true, obsoleteRoomDenied: true,
    stayTransfer: '102 → 208 → 102', workerDestination: '102', canonicalBrowser: !process.argv.includes('--api-only') };
  result.security = { workerDenied: true, previousStayDenied: true, nextOccupantIsolated: true,
    receptionistPrivateMemoryExcluded: true, withdrawal: true, dbExpiry: true, restart: true, coreOutageFallback: true };
  writeFileSync(artifacts + '/results.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ evidence: artifacts, ...result }, null, 2));
} finally {
  relay.closeAllConnections();
  relay.close();
  await browser?.close();
  await Promise.allSettled([...running].map(stop));
  await db?.end();
  // Preserve only this isolated fixture for inspection. The cluster is disposable.
  await admin.end().catch(() => {});
}
