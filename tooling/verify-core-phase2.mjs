import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import nextEnv from '@next/env';
import { chromium } from 'playwright-core';
import { verifyDevelopmentTarget } from '../lib/database-config.ts';
import { localArtifactStore } from '../brain/artifact-store.mts';

nextEnv.loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
verifyDevelopmentTarget(process.env, process.argv[2]);
const base = 'http://127.0.0.1:3000';
const output = process.argv.includes('--isolated') ? '.mehmaan/phase2-browser-fixture' : '.mehmaan/phase2-evidence';
const record = output + '/results.json';
const reload = process.argv.includes('--reload');
const apiOnly = process.argv.includes('--api-only');
const resume = process.argv.includes('--resume');
const binary = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync);
const browser = apiOnly ? undefined : await chromium.launch({ executablePath: binary,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--renderer-process-limit=1',
    '--disable-background-networking', '--js-flags=--max-old-space-size=128',
    ...(process.argv.includes('--low-memory') ? ['--single-process', '--in-process-gpu'] : [])] });
const context = await browser?.newContext({ viewport: { width: 1440, height: 1050 } });
const page = await context?.newPage();
page?.setDefaultTimeout(18000);
const crashes = [];
page?.on('pageerror', error => crashes.push(error.name));
const inputs = {
  intent: { text: 'Please bring two water bottles' },
  recommendation: { hour: 8, item: 'chai', persona: 'business', price: 25, stock: 15, preferred: true, recent_orders: 2 },
  demand: { item: 'water-bottle', weekday: 5, occupancy: .82, scenario: 'normal', recent_mean: 18, last_week: 20 },
  anomaly: { units: 16, wastage: 8, delay: 19, count_gap: 3, staff: 3, robot: true },
};
let cookie = '';
async function request(path, data, origin = base) {
  if (context) return data ? context.request.post(base + path, { data, headers: { origin }, timeout: 20000 })
    : context.request.get(base + path, { timeout: 20000 });
  const response = await fetch(base + path, { headers: { origin, cookie, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(20000),
    ...(data && { method: 'POST', body: JSON.stringify(data) }) });
  cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  return { ok: () => response.ok, status: () => response.status, json: () => response.json() };
}
const index = () => request('/api/core/lab');
const submit = (route, data, origin = base) => request('/api/core/lab/' + route, data, origin);
const json = async response => {
  const body = await response.json();
  assert.ok(response.ok(), String(response.status()) + ': ' + (body.error ?? 'unexpected response'));
  return body;
};
const snapshot = async () => json(await index());
const button = name => page.getByRole('button', { name, exact: true });
const datasetPicker = () => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Datasets and splits' }) })
  .getByRole('combobox');
const floorPicker = () => page.getByRole('combobox', { name: /^Floor/ });
const roomPicker = () => page.getByRole('combobox', { name: /^Room/ });
const clickJob = async name => {
  const pending = page.waitForResponse(response => response.url().endsWith('/api/core/lab/jobs') && response.request().method() === 'POST');
  await button(name).click();
  return (await json(await pending)).job_id;
};
async function jobResult(id) {
  let observedRunning = false;
  const stop = Date.now() + 110000;
  while (Date.now() < stop) {
    const current = (await snapshot()).jobs.find(row => row.job_id === id);
    if (current?.status === 'running') observedRunning = true;
    if (current?.status === 'completed') return { ...current, observedRunning };
    if (current?.status === 'failed') throw new Error('Worker reported ' + current.result.reason);
    await wait(300);
  }
  throw new Error('No completed job ' + id);
}
async function predictAll(models) {
  const result = [];
  for (const row of models.filter(item => item.evaluation_metrics.passed)) {
    const store = localArtifactStore(process.env.MEHMAAN_ARTIFACT_ROOT || 'brain/artifacts');
    const bytes = await store.read({ task: row.model_task, modelId: row.model_id, version: row.version }, row.artifact_checksum);
    assert.equal(bytes.length, row.dependency_metadata.bytes);
    const prediction = await json(await submit('predict', { task: row.model_task, features: inputs[row.model_task] }));
    assert.equal(prediction.model_id, row.model_id);
    assert.equal(prediction.version, row.version);
    assert.equal(prediction.source, 'synthetic');
    assert.ok(prediction.id && prediction.latency_ms >= 0);
    result.push(prediction);
  }
  return result;
}

try {
  mkdirSync(output, { recursive: true });
  assert.equal((await index()).status(), 401);
  const hotel = process.env.PAL_ACCESS_MODE !== 'demo' && process.env.PAL_ACCESS_MODE === 'hotel';
  if (!hotel) {
    await request('/api/pal');
    assert.equal((await index()).status(), 403);
  }
  const login = await request('/api/pal', hotel
    ? { op: 'reception-login', password: process.env.PAL_RECEPTION_PASSWORD }
    : { op: 'local-role', role: 'staff' });
  assert.equal(login.status(), 200);
  await snapshot();
  console.log('Verified staff access to the scoped training registry.');
  if (reload) {
    const previous = JSON.parse(readFileSync(record, 'utf8'));
    const current = await snapshot();
    assert.ok(current.datasets.some(row => row.checksum === previous.dataset.checksum));
    for (const row of previous.models.filter(model => model.evaluation_metrics.passed)) {
      assert.ok(Number(current.models.find(model => model.model_id === row.model_id)?.average_latency) > 0);
    }
    const predictions = await predictAll(previous.models);
    assert.deepEqual(predictions.map(row => row.prediction), previous.predictions.map(row => row.prediction));
    writeFileSync(record, JSON.stringify({ ...previous, afterRestart: predictions }, null, 2));
    console.log('Verified all approved artifacts and identical predictions after restart.');
  } else if (process.argv.includes('--evaluate')) {
    const previous = JSON.parse(readFileSync(record, 'utf8'));
    const model = previous.models.find(row => row.model_task === 'intent');
    const response = await json(await submit('jobs', { key: randomUUID(), kind: 'evaluation', model_id: model.model_id, version: model.version }));
    const result = await jobResult(response.job_id);
    assert.equal(result.result.split, 'validation');
    const after = (await snapshot()).models.find(row => row.model_id === model.model_id);
    assert.equal(after.evaluation_metrics.candidate, model.evaluation_metrics.candidate);
    assert.ok(after.history.some(row => row.split === 'validation' && row.results.candidate === result.result.candidate));
    console.log('Verified manual validation and preservation of the original test gate.');
  } else if (process.argv.includes('--screenshots')) {
    const persisted = JSON.parse(readFileSync(record, 'utf8'));
    await page.goto(base + '/core/training', { waitUntil: 'domcontentloaded', timeout: 25000 });
    console.log('Training Laboratory document opened.');
    await datasetPicker().selectOption(persisted.dataset.dataset_id);
    console.log('Persisted dataset shown in the browser.');
    await page.locator('canvas').or(page.getByText(/3D is unavailable/)).first().waitFor();
    const hasCanvas = await page.locator('canvas').count() === 1;
    console.log(hasCanvas ? 'Hotel canvas rendered.' : 'Hotel fallback rendered.');
    await floorPicker().selectOption('0');
    await roomPicker().selectOption('2');
    await page.getByText(/Room 1003 · (Occupied|Available)/).waitFor();
    if (hasCanvas) await button('Reset camera').click();
    await page.getByText(/^connected$/i).waitFor();
    await button('Run prediction').click();
    await page.getByLabel('Prediction result').waitFor();
    await page.screenshot({ path: output + '/training.png', fullPage: true });
    console.log('Captured Training Laboratory.');
    await page.getByRole('link', { name: 'Brain Evolution' }).click();
    await page.getByText('Active v' + persisted.models.find(row => row.evaluation_metrics.passed).version).first().waitFor();
    await page.locator('canvas').waitFor({ state: 'detached' });
    await page.screenshot({ path: output + '/evolution.png', fullPage: true });
    if (!process.argv.includes('--capture-only')) {
      await page.getByRole('link', { name: 'Neural Overview' }).click();
      await page.getByRole('heading', { name: 'Neural Overview' }).waitFor();
      await page.locator('[data-event="prediction.completed"]').first().waitFor();
      await page.getByRole('button', { name: /^Learning/ }).first().waitFor();
      await page.getByText(/^(Live|Polling)$/).first().waitFor();
      const intent = persisted.models.find(model => model.model_task === 'intent' && model.evaluation_metrics.passed);
      const prediction = await json(await submit('predict', { task: 'intent', features: inputs.intent }));
      assert.equal(prediction.model_id, intent.model_id);
      await page.locator('canvas[data-signaled-modules~="prediction"]').waitFor();
      const validation = await json(await submit('jobs', { key: randomUUID(), kind: 'evaluation',
        model_id: intent.model_id, version: intent.version }));
      await page.locator('canvas[data-signaled-modules~="learning"]').waitFor();
      const evaluated = await jobResult(validation.job_id);
      assert.equal(evaluated.result.split, 'validation');
      const current = (await snapshot()).models.find(row => row.model_id === intent.model_id);
      assert.equal(current.evaluation_metrics.candidate, intent.evaluation_metrics.candidate);
      assert.ok(current.history.some(row => row.split === 'validation' && row.results.candidate === evaluated.result.candidate));
      await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (name, ...options) {
          return name.startsWith('webgl') ? null : getContext.call(this, name, ...options);
        };
      });
      await page.setViewportSize({ width: 430, height: 930 });
      await page.goto(base + '/core/training', { waitUntil: 'domcontentloaded' });
      await page.getByText(/3D is unavailable/).waitFor();
      await floorPicker().selectOption('0');
      await roomPicker().selectOption('2');
      await page.getByText(/Room 1003 · (Occupied|Available)/).waitFor();
      console.log('Verified live neural activity, manual evaluation, 3D cleanup and mobile fallback.');
    }
    assert.deepEqual(crashes, []);
    console.log('Verified browser controls and captured both screenshots.');
  } else if (apiOnly) {
    const config = { rooms: 24, days: 90, occupancy: .72, orders: 1.6, seed: 42, scenario: 'mixed',
      profile: 'smoke', languages: { en: 25, hi: 25, gu: 25, hinglish: 25 } };
    assert.equal((await submit('jobs', {}, 'https://example.invalid')).status(), 403);
    const enqueue = async body => jobResult((await json(await submit('jobs', { key: randomUUID(), ...body }))).job_id);
    const current = await snapshot();
    const generation = resume ? current.jobs.find(row => row.kind === 'dataset' && row.status === 'completed')
      : await enqueue({ kind: 'dataset', config });
    const dataset = (await snapshot()).datasets.find(row => row.dataset_id === generation.result.dataset_id);
    assert.equal(dataset.synthetic_samples, 12732);
    console.log('Persisted dataset ' + dataset.dataset_id);
    const training = resume ? current.jobs.find(row => row.kind === 'train' && row.status === 'completed')
      : await enqueue({ kind: 'train', dataset_id: dataset.dataset_id, tasks: Object.keys(inputs) });
    assert.equal(training.units, 4);
    const models = (await snapshot()).models.filter(row => row.dataset_id === dataset.dataset_id);
    assert.equal(models.length, 4);
    for (const row of models) {
      const model = { model_id: row.model_id, version: row.version };
      console.log('Evaluated ' + row.model_task + ' v' + row.version + ' (' + row.status + ')');
      if (!row.evaluation_metrics.passed) {
        assert.equal(row.status, 'rejected');
        assert.equal((await submit('models', { ...model, action: 'approve' })).status(), 409);
        continue;
      }
      if (row.status === 'candidate') {
        assert.equal((await submit('models', { ...model, action: 'activate' })).status(), 409);
        await json(await submit('models', { ...model, action: 'approve' }));
      }
      if (row.status !== 'active') await json(await submit('models', { ...model, action: 'activate' }));
    }
    const predictions = await predictAll(models);
    const events = await json(await request('/api/core/activity'));
    assert.match(JSON.stringify(events), /training.completed/);
    assert.match(JSON.stringify(events), /prediction.completed/);
    writeFileSync(record, JSON.stringify({ dataset, models, generation, training, predictions }, null, 2));
    console.log('Verified dataset, training, authorization, activation, inference and synthetic neural events.');
  } else {
    assert.equal((await submit('jobs', {}, 'https://example.invalid')).status(), 403);
    await page.goto(base + '/core/training');
    await page.getByRole('heading', { name: 'Training Laboratory' }).waitFor();
    await page.locator('canvas').waitFor();
    await floorPicker().selectOption('0');
    await roomPicker().selectOption('2');
    await page.getByText(/Room 1003 · (Occupied|Available)/).waitFor();
    await button('Reset camera').click();
    await button('Validation').click();
    await page.getByText(/Validation · Waiting|Validation · dataset/).waitFor();
    await page.getByLabel('Room count').fill('24');
    await page.getByLabel('Random seed').fill('42');
    const generation = await jobResult(await clickJob('Generate dataset'));
    const data = (await snapshot()).datasets.find(row => row.dataset_id === generation.result.dataset_id);
    assert.equal(data.synthetic_samples, 12732);
    assert.equal(data.lineage.validation_failures, 0);
    const option = datasetPicker();
    await option.selectOption(data.dataset_id, { timeout: 18000 });
    const training = await jobResult(await clickJob('Train selected models'));
    assert.equal(training.units, 4);
    const models = (await snapshot()).models.filter(row => row.dataset_id === data.dataset_id);
    assert.equal(models.length, 4);
    assert.ok(training.observedRunning || generation.observedRunning);
    for (const row of models) {
      assert.equal(row.evaluation_metrics.split, 'test');
      if (!row.evaluation_metrics.passed) {
        assert.equal(row.status, 'rejected');
        assert.equal((await submit('models', { model_id: row.model_id, version: row.version, action: 'approve' })).status(), 409);
        continue;
      }
      assert.equal((await submit('models', { model_id: row.model_id, version: row.version, action: 'activate' })).status(), 409);
      await page.getByLabel('Model version').selectOption(row.model_id);
      await button('Approve candidate').click();
      await button('Activate approved model').click({ timeout: 15000 });
      await button('Activate approved model').waitFor({ state: 'hidden', timeout: 15000 });
    }
    await page.getByLabel('Model family').selectOption('intent');
    await button('Run prediction').click();
    await page.getByLabel('Prediction result').waitFor();
    const predictions = await predictAll(models);
    await page.screenshot({ path: output + '/training.png', fullPage: true });
    await page.getByRole('link', { name: 'Brain Evolution' }).click();
    await page.getByText('Active v' + models.find(row => row.evaluation_metrics.passed).version).first().waitFor();
    await page.screenshot({ path: output + '/evolution.png', fullPage: true });
    await page.getByRole('link', { name: 'Neural Overview' }).click();
    await page.getByRole('heading', { name: 'Neural Overview' }).waitFor();
    await page.locator('[data-event="prediction.completed"]').first().waitFor({ timeout: 20000 });
    await page.locator('[data-event="training.completed"]').first().waitFor({ timeout: 20000 });
    const events = await json(await context.request.get(base + '/api/core/activity'));
    assert.ok(JSON.stringify(events).includes('synthetic'));
    assert.deepEqual(crashes, []);
    writeFileSync(record, JSON.stringify({ dataset: data, models, generation, training, predictions }, null, 2));
    console.log('Verified dataset, training, browser approval, inference, and synthetic neural events.');
  }
} finally {
  await browser?.close();
}
