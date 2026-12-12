import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const port = 3024;
const base = `http://127.0.0.1:${port}`;
const fixtureDir = mkdtempSync(join(tmpdir(), 'mehmaan-live-'));
const echoLog = join(fixtureDir, 'echo.jsonl');
const screenshots = resolve(process.env.MEHMAAN_SCREENSHOT_DIR || '.mehmaan/live-review');
mkdirSync(screenshots, { recursive: true });
const server = spawn(process.execPath, [
  '--require', resolve('tooling/block-pal-network.cjs'), '--require', resolve('tooling/mock-tavus.cjs'),
  'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port),
], {
  env: { ...process.env, MEHMAAN_MOCK_VIDEO_BUILD: '1', MEHMAAN_MOCK_ECHO_LOG: echoLog, MEHMAAN_BLOCK_SPEECH_NETWORK: '1',
    PAL_MODE: 'live', PAL_DB_PATH: join(fixtureDir, 'pal.sqlite'), PAL_DATABASE_URL: '',
    TAVUS_GUEST_API_KEY: 'mock-guest', TAVUS_GUEST_PAL_ID: 'mock-guest', TAVUS_STAFF_API_KEY: 'mock-staff',
    TAVUS_STAFF_PAL_ID: 'mock-staff', GROQ_API_KEY: '', SARVAM_API_KEY: 'mock-speech', NEXT_TELEMETRY_DISABLED: '1' },
});
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
const blocked = [];
const errors = [];
const timings = [];
let log = '';
let browser;
for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => { log += chunk; });

async function open(role, mobile, transcripts) {
  const ctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  await ctx.addInitScript(() => {
    const audio = window.callAudio = { captures: 0, volume: 0 };
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      audio.captures++;
      const track = { kind: 'audio', readyState: 'live', stop() {} };
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    } });
    window.SpeechRecognition = class {
      start() { audio.engine = this; this.onstart?.(); }
      stop() { this.abort(); this.onend?.(); }
      abort() { if (audio.engine === this) audio.engine = undefined; }
    };
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      state = 'inactive';
      mimeType = 'audio/webm';
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(['recording'], { type: this.mimeType }) });
          this.onstop?.();
        });
      }
    };
    window.AudioContext = class {
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      createAnalyser() { return { fftSize: 256, getFloatTimeDomainData: (frames) => frames.fill(audio.volume) }; }
      async resume() {}
      async close() {}
    };
  });
  const page = await ctx.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await ctx.route('**/*', (route) => {
    if (/(?:tavus(?:api)?\.com|tavus\.io|daily\.co|daily\.video|sarvam\.ai|groq\.com)$/iu.test(new URL(route.request().url()).hostname)) {
      blocked.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  await ctx.route('**/mock-face/*', (route) => {
    const face = join(process.env.MEHMAAN_MOCK_FACE_DIR || '', role + '.jpg');
    if (process.env.MEHMAAN_MOCK_FACE_DIR && existsSync(face)) return route.fulfill({ path: face, contentType: 'image/jpeg' });
    return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#324956"/><circle cx="640" cy="290" r="170" fill="#b18f83"/><path d="M340 720c30-250 570-250 600 0" fill="#19312b"/></svg>` });
  });
  await ctx.route('**/api/stt', (route) => {
    assert(transcripts.length, 'Unexpected speech submission');
    return route.fulfill({ json: { transcript: transcripts.shift(), language: 'en-IN', confidence: .99 } });
  });
  await ctx.route('**/api/pal', async (route) => {
    const command = route.request().method() === 'POST' && route.request().postDataJSON();
    if (command?.op !== 'turn' || !command.video) return route.continue();
    const upstream = await route.fetch();
    const reply = await upstream.json();
    await route.fulfill({ response: upstream });
    if (!reply.result?.spoken || page.isClosed()) return;
    await delay(45);
    const emit = (type) => page.evaluate((event_type) => {
      window.dispatchEvent(new CustomEvent('mock-tavus-event', {
        detail: { message_type: 'conversation', event_type, properties: { role: 'pal' } },
      }));
    }, type);
    if (!page.isClosed()) await emit('conversation.started_speaking');
    await delay(260);
    if (!page.isClosed()) await emit('conversation.stopped_speaking');
  });
  await page.goto(base + '/login');
  if (role === 'staff') await page.getByRole('button', { name: 'Staff', exact: true }).click();
  const assistant = role === 'staff' ? 'MAYA' : 'VAANI';
  await page.getByRole('region', { name: assistant + ' video panel' }).getByRole('button', { name: 'Start video call' }).click();
  const stage = page.getByRole('region', { name: assistant + ' live call' });
  const liveCaptions = stage.getByLabel('Live captions');
  const welcome = assistant === 'MAYA' ? 'Hi, I’m MAYA. What can I help you with?' : 'Hey, I’m VAANI. How can I help you?';
  await liveCaptions.getByText(welcome, { exact: false }).waitFor();
  const video = stage.locator('video');
  await page.waitForFunction(() => document.querySelector('.live-call video')?.videoWidth > 0);
  const region = await stage.boundingBox(), videoBox = await video.boundingBox();
  assert.equal(region.height, mobile ? 844 : 900);
  assert.deepEqual(videoBox, region);
  assert.equal(await stage.getByRole('button', { name: 'Captions' }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.talk-conversation').count(), 0);
  assert(await stage.getByRole('button', { name: 'End call' }).isVisible());
  if (mobile) {
    await page.getByRole('button', { name: 'Show menu' }).click();
    await page.locator('#ops-navigation').waitFor();
    await page.getByRole('button', { name: 'Hide menu' }).click();
  }
  const card = stage.getByLabel('Current action');
  async function speak(words, capture, isFinal = true) {
    await page.waitForFunction((count) => window.callAudio.captures >= count && window.callAudio.engine, capture);
    await page.evaluate(({ words, isFinal }) => {
      window.callAudio.engine.onresult({ results: [Object.assign([{ transcript: words }], { isFinal })] });
    }, { words, isFinal });
  }
  async function finish() {
    timings.push({ role, mobile, measures: await page.evaluate(() => Object.fromEntries(
      [...new Set(performance.getEntriesByType('measure').filter(({ name }) => name.startsWith('mehmaan:')).map(({ name }) => name))]
        .map((name) => [name, performance.getEntriesByName(name).map(({ duration }) => Math.round(duration))]))) });
    await stage.getByRole('button', { name: 'End call' }).click();
    await stage.waitFor({ state: 'hidden' });
    await ctx.unrouteAll({ behavior: 'wait' });
    await ctx.close();
  }
  return { page, ctx, stage, card, liveCaptions, speak, finish };
}

try {
  for (let attempt = 0; attempt < 60; attempt++) {
    if ((await fetch(base + '/api/status').catch(() => null))?.ok) break;
    if (attempt === 59 || server.exitCode !== null) throw new Error('Build the separate mock-video bundle and start again.');
    await delay(250);
  }
  const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
    ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium'].find(existsSync);
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  for (const mobile of [false, true]) {
    const screen = mobile ? 'mobile' : 'desktop';
    const guest = await open('guest', mobile, ['Two 500 ml water bottles.', 'Yes, confirm.',
      ...(!mobile ? ['Add it to my room bill.', 'Two 500 ml water bottles.', 'Yes, confirm.'] : []), 'Pay online.']);
    const count = async () => (await (await guest.ctx.request.get(base + '/api/pal')).json()).state.orders.length;
    const initial = await count();
    if (!mobile) {
      await guest.speak('I’d like', 1, false);
      await delay(2400);
      assert.equal(await count(), initial);
      assert.equal(await guest.card.count(), 0);
    }
    await guest.speak('Two 500 ml water bottles.', 1);
    await guest.card.getByRole('heading', { name: 'Review your order' }).waitFor();
    const waterLine = guest.card.locator('dl > div').filter({ has: guest.page.getByText(/^2 × Water bottle(?: 500 ml)?$/u) });
    await waterLine.getByText('₹40', { exact: true }).waitFor();
    await guest.speak('Yes, confirm', 2, false);
    await guest.liveCaptions.getByText('You · live', { exact: true }).waitFor();
    await guest.card.getByRole('heading', { name: 'Choose how to pay' }).waitFor();
    assert.equal(await count(), initial + 1);
    await guest.page.screenshot({ path: join(screenshots, `vaani-${screen}-payment-choice.png`) });
    if (!mobile) {
      await guest.speak('Add it to my room bill.', 3);
      await guest.card.getByRole('heading', { name: 'Added to room bill' }).waitFor();
      const { state } = await (await guest.ctx.request.get(base + '/api/pal')).json();
      assert.equal(Object.values(state.billing.charges).filter(({ status, amountPaise }) => status === 'room' && amountPaise === 4000).length, 1);
      await guest.card.getByText('Outstanding balance', { exact: true }).waitFor();
      await guest.speak('Two 500 ml water bottles.', 4);
      await guest.card.getByRole('heading', { name: 'Review your order' }).waitFor();
      await guest.speak('Yes, confirm.', 5);
      await guest.card.getByRole('heading', { name: 'Choose how to pay' }).waitFor();
      assert.equal(await count(), initial + 2);
    }
    await guest.speak('Pay online.', mobile ? 3 : 6);
    await guest.card.getByRole('heading', { name: 'Mehmaan online payment' }).waitFor();
    await guest.card.locator('.folio-qr').waitFor();
    const qr = await guest.card.locator('.folio-qr').boundingBox();
    assert(qr.width >= 116);
    const pending = (await (await guest.ctx.request.get(base + '/api/pal')).json()).state.billing.attempts;
    assert(Object.values(pending).some(({ status, amountPaise }) => status === 'pending' && amountPaise === 4000));
    await guest.page.screenshot({ path: join(screenshots, `vaani-${screen}-qr.png`) });
    await guest.card.getByRole('button', { name: 'Simulate successful payment' }).click();
    await guest.card.getByRole('heading', { name: 'Payment recorded' }).waitFor();
    await guest.finish();

    const staff = await open('staff', mobile, ['Add 50 burgers at ₹50 each']);
    await staff.speak('Add 50 burgers at ₹50 each', 1);
    await staff.card.getByRole('heading', { name: 'Create Burger' }).waitFor();
    await staff.card.getByText('Opening quantity', { exact: true }).waitFor();
    await staff.card.getByText('50', { exact: true }).waitFor();
    await staff.card.getByText('Unit price', { exact: true }).waitFor();
    await staff.card.getByText('₹50', { exact: true }).waitFor();
    await staff.page.screenshot({ path: join(screenshots, `maya-${screen}-stock.png`) });
    if (mobile) {
      const confirm = staff.card.getByRole('button', { name: 'Confirm' }).and(staff.page.locator(':enabled'));
      await confirm.evaluate((node) => { node.click(); node.click(); }, undefined, { timeout: 10_000 });
      await staff.card.getByRole('heading', { name: 'Burger added' }).waitFor();
      const { state } = await (await staff.ctx.request.get(base + '/api/pal')).json();
      const burgers = Object.values(state.inventory.items).filter(({ englishName }) => englishName === 'Burger');
      assert.deepEqual(burgers.map(({ quantity, pricePaise }) => [quantity, pricePaise]), [[50, 5000]]);
    }
    await staff.finish();
  }
  const echoes = readFileSync(echoLog, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(echoes.filter(({ role, text }) => role === 'guest' && text === 'Hey, I’m Vaani. How can I help you?').length, 2);
  assert.equal(echoes.filter(({ role, text }) => role === 'staff' && text === 'Hi, I’m Maya. What can I help you with?').length, 2);
  assert.deepEqual(blocked, []);
  assert.deepEqual(errors, []);
  assert(!log.includes('MEHMAAN_BLOCKED_'));
  console.log('Mocked live-call measurements (ms)', JSON.stringify(timings));
  console.log('Mocked Chrome live-call screenshots:', screenshots);
} catch (error) {
  console.error(log);
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
