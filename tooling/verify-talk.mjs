import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const port = process.env.MEHMAAN_TALK_TEST_PORT || '3022';
const base = `http://127.0.0.1:${port}`;
const sqlitePath = join(mkdtempSync(join(tmpdir(), 'mehmaan-talk-')), 'demo.sqlite');
const startServer = () => spawn(process.execPath, ['--require', resolve('tooling/block-pal-network.cjs'),
  'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port], {
  env: { ...process.env, PAL_MODE: 'demo', PAL_ACCESS_MODE: 'demo', PAL_DATABASE_URL: '',
    PAL_DB_PATH: sqlitePath,
    TAVUS_GUEST_API_KEY: 'guest-sentinel', TAVUS_STAFF_API_KEY: 'staff-sentinel',
    TAVUS_GUEST_PAL_ID: 'guest-sentinel', TAVUS_STAFF_PAL_ID: 'staff-sentinel',
    SARVAM_API_KEY: 'speech-sentinel', GROQ_API_KEY: '', MEHMAAN_BLOCK_SPEECH_NETWORK: '1', NEXT_TELEMETRY_DISABLED: '1' },
});
let output = '';
function launchServer() {
  const process = startServer();
  process.stdout.on('data', (chunk) => { output += chunk; });
  process.stderr.on('data', (chunk) => { output += chunk; });
  return process;
}
let server = launchServer();
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
const blocked = [];
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
let browser;

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error('Talk test server exited');
    if ((await fetch(base + '/api/status').catch(() => null))?.ok) return;
    await pause(200);
  }
  throw new Error('Talk test server did not start. Build first.');
}

async function context(options) {
  const ctx = await browser.newContext({ ...options, serviceWorkers: 'block' });
  await ctx.route('**/*', (route) => {
    if (/(?:tavus(?:api)?\.com|tavus\.io|daily\.co|daily\.video|sarvam\.ai|groq\.com)$/iu.test(new URL(route.request().url()).hostname)) {
      blocked.push('provider');
      return route.abort();
    }
    return route.continue();
  });
  await ctx.addInitScript(() => {
    window.talkAudio = { denied: true, volume: 0.12, captures: 0, stopped: 0, played: 0, paused: 0 };
    const audio = window.talkAudio;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      if (audio.denied) throw new DOMException('Denied', 'NotAllowedError');
      audio.captures++;
      const track = { kind: 'audio', readyState: 'live', stop: () => { audio.stopped++; } };
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    } });
    window.SpeechRecognition = class {
      start(track) { audio.captionTrack = track?.kind; audio.captionEngine = this; this.onstart?.(); }
      stop() { this.abort(); this.onend?.(); }
      abort() { if (audio.captionEngine === this) audio.captionEngine = undefined; }
    };
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      state = 'inactive';
      mimeType = 'audio/webm';
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(['recording fixture'], { type: this.mimeType }) });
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
    window.Audio = class extends EventTarget {
      async play() {
        audio.played++;
        if (audio.captionEngine) audio.captureDuringPlayback = true;
        if (audio.autoFinish) setTimeout(() => this.dispatchEvent(new Event('ended')), audio.played === 1 ? audio.greetingDuration ?? 220 : 220);
      }
      pause() { audio.paused++; }
    };
    Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [], cancel() {} } });
  });
  return ctx;
}

async function verifyGuestTransactionContinuity() {
  const ctx = await context();
  try {
    const transcriptions = ['Send two coffees.', 'Add it to my room bill.'];
    const receipts = [];
    const confirmationTurns = [];
    let droppedResponse = false;
    await ctx.route('**/api/stt', (route) => route.fulfill({ json: { transcript: transcriptions.shift() } }));
    await ctx.route('**/api/tts', (route) => route.fulfill({ contentType: 'audio/mpeg', body: Buffer.from('audio fixture') }));
    await ctx.route('**/api/pal', async (route) => {
      const command = route.request().method() === 'POST' && route.request().postDataJSON();
      if (command) {
        assert.notEqual(command.op, 'live-start');
        assert.equal(command.video, undefined);
      }
      if (command?.turn?.transcript === 'Confirm.') {
        confirmationTurns.push(command.turn);
        if (!droppedResponse) {
          const response = await route.fetch();
          assert.equal(response.ok(), true);
          const { result } = await response.json();
          assert.equal(result.status, 'completed');
          receipts.push(result.receipts[0].reference);
          droppedResponse = true;
          return route.abort('internetdisconnected');
        }
      }
      return route.continue();
    });
    const page = await ctx.newPage();
    await page.goto(base + '/login');
    await page.getByText('Room 102', { exact: true }).first().waitFor();
    await page.evaluate(() => { window.talkAudio.denied = false; window.talkAudio.autoFinish = true; });
    const panel = page.getByRole('region', { name: 'PAL actions' });
    const snapshot = async () => (await (await ctx.request.get(base + '/api/pal')).json()).state;
    const before = await snapshot();
    const speak = async () => {
      await button(page, 'Tap to speak').click();
      await button(page, 'Done speaking').click();
    };
    await button(page, 'Use manual mode').click();
    await speak();
    await panel.getByText(/two coffees for ₹180/u).waitFor();
    await button(page, 'Use Wispr Flow').click();
    await page.getByRole('textbox').fill('Actually, make it three.');
    await button(page, 'Send').click();
    await panel.getByText(/three coffees for ₹270/u).waitFor();
    await button(page, 'Type instead').click();
    await page.getByRole('textbox', { name: 'Type your request' }).fill('Confirm.');
    await button(page, 'Send').click();
    await panel.getByText('Your order has already been placed successfully.', { exact: true }).waitFor();
    assert.equal(confirmationTurns.length, 2);
    assert.deepEqual(confirmationTurns[1], confirmationTurns[0]);
    assert.equal(typeof confirmationTurns[0].confirmationTarget, 'string');
    await speak();
    await panel.getByText(/Added ₹270 to your room bill/u).waitFor();
    const after = await snapshot();
    const newOrders = after.orders.filter(({ id }) => !before.orders.some((order) => id === order.id));
    assert.equal(newOrders.length, 1);
    assert.equal(newOrders[0].id, receipts[0]);
    assert.deepEqual(newOrders[0].items, ['coffee', 'coffee', 'coffee']);
    const charges = Object.values(after.billing.charges).filter(({ orderId }) => orderId === newOrders[0].id);
    assert.equal(charges.length, 1);
    assert.equal(charges[0].status, 'room');
    assert.equal(charges[0].amountPaise, 27000);
    assert.deepEqual(after.billing.attempts, before.billing?.attempts ?? {});
    console.log('Guest transaction continuity passed with a post-commit disconnect, microphone fixtures, and the Wispr and typed inputs.');
  } finally {
    await ctx.close();
  }
}

async function verifyVoiceFailureRecovery() {
  const ctx = await context();
  try {
    let finalTranscript;
    let failAudio = true;
    let businessTurns = 0;
    await ctx.route('**/api/pal', (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        assert.notEqual(body.op, 'live-start');
        assert.equal(body.video, undefined);
        if (body.op === 'turn') businessTurns++;
      }
      return route.continue();
    });
    await ctx.route('**/api/stt', (route) => route.fulfill({ json: finalTranscript ? { transcript: finalTranscript } : { transcript: '' } }));
    await ctx.route('**/api/tts', (route) => route.fulfill(failAudio ? { status: 502, json: { error: 'unavailable' } } :
      { contentType: 'audio/mpeg', body: Buffer.from('audio fixture') }));
    const page = await ctx.newPage();
    await page.goto(base + '/login');
    await page.getByText('Room 102', { exact: true }).first().waitFor();
    const panel = page.getByRole('region', { name: 'PAL actions' });
    const type = async (text) => {
      await button(page, 'Type instead').click();
      await page.getByRole('textbox', { name: 'Type your request' }).fill(text);
      await button(page, 'Send').click();
    };
    await button(page, 'Use manual mode').click();
    await type('Send two coffees.');
    await panel.getByText('That’s two coffees for ₹180. Would you like me to place the order?', { exact: true }).waitFor();
    await panel.getByText(/Audio playback is unavailable/).waitFor();
    await button(page, 'Tap to speak').click();
    await page.getByText(/Microphone access was denied.*Wispr Flow/).waitFor();
    assert.equal(businessTurns, 1);
    await page.evaluate(() => { window.talkAudio.denied = false; });
    await button(page, 'Continue speaking').click();
    await button(page, 'Done speaking').waitFor();
    await page.evaluate(() => {
      window.talkAudio.captionEngine.onresult({ results: [Object.assign([{ transcript: 'Yes' }], { isFinal: true })] });
    });
    await button(page, 'Done speaking').click();
    await page.getByText(/could not finish transcription/).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Type or edit your instruction' }).inputValue(), 'Yes');
    assert.equal(businessTurns, 1);
    failAudio = false;
    await type('Actually, make it three.');
    const spoken = 'Updated to three coffees for ₹270. Shall I confirm?';
    await panel.getByText(spoken, { exact: true }).waitFor();
    await button(page, 'Stop speaking').waitFor();
    const previousPauses = await page.evaluate(() => window.talkAudio.paused);
    finalTranscript = spoken;
    await button(page, 'Tap to speak').click();
    await button(page, 'Done speaking').click();
    await button(page, 'Tap to speak').waitFor();
    assert((await page.evaluate(() => window.talkAudio.paused)) > previousPauses);
    assert.equal(businessTurns, 2);
    failAudio = true;
    await type('Confirm.');
    await panel.getByText(/How would you like to pay the ₹270/).waitFor();
    await panel.getByText(/Audio playback is unavailable/).waitFor();
    const replayed = page.waitForResponse((response) => response.url().endsWith('/api/tts'));
    await button(page, 'Replay reply').click();
    await replayed;
    assert.equal(businessTurns, 3);
    console.log('Voice failure checks passed for denied permission, unsubmitted STT fallback, interrupted playback, echo suppression, and replay after TTS failure.');
  } finally { await ctx.close(); }
}

async function verifyServerRestart() {
  const ctx = await context();
  try {
    await ctx.route('**/api/tts', (route) => route.fulfill({ contentType: 'audio/mpeg', body: Buffer.from('audio fixture') }));
    const page = await ctx.newPage();
    await page.goto(base + '/login');
    await page.getByText('Room 102', { exact: true }).first().waitFor();
    const snapshot = async () => (await (await ctx.request.get(base + '/api/pal')).json());
    const initial = await snapshot();
    async function type(text) {
      await button(page, 'Type instead').click();
      await page.getByRole('textbox', { name: 'Type your request' }).fill(text);
      const pending = page.waitForResponse((res) => res.url().endsWith('/api/pal') && res.request().method() === 'POST' &&
        res.request().postDataJSON().turn?.transcript === text);
      await button(page, 'Send').click();
      return (await (await pending).json()).result;
    }
    assert.ok((await type('Send coffee.')).pending);
    const placement = await type('Confirm.');
    assert.equal(placement.status, 'completed');
    const draft = await type('Send two teas.');
    assert.ok(draft.pending);
    const before = await snapshot();
    const old = server;
    const exited = new Promise((resolve) => old.once('exit', resolve));
    old.kill();
    await exited;
    server = launchServer();
    await waitForServer();
    await page.reload();
    await page.getByText(draft.spoken, { exact: true }).waitFor();
    const after = await snapshot();
    assert.equal(after.actor.id, initial.actor.id);
    assert.equal(after.last.pending.id, draft.pending.id);
    assert.deepEqual(after.state.orders, before.state.orders);
    assert.deepEqual(after.state.billing, before.state.billing);
    assert.equal(after.state.billing.charges['charge-' + placement.receipts[0].reference].status, 'choice');
    console.log('Server restart preserved the earlier order and payment choice, and restored the same unconfirmed quote.');
  } finally { await ctx.close(); }
}

try {
  await waitForServer();
  browser = await chromium.launch({ executablePath, headless: true });
  await verifyVoiceFailureRecovery();
  await verifyGuestTransactionContinuity();
  const ctx = await context({ viewport: { width: 390, height: 840 }, isMobile: true, hasTouch: true });
  const transcriptions = ['મારે બે પાણીની બોટલ જોઈએ છે.', 'હા.', null];
  let uploaded = 0;
  let liveStarts = 0;
  let businessTurns = 0;
  let failReply = true;
  const spoken = [];
  const payPromptGujarati = '૪૦ રૂપિયા કેવી રીતે ચૂકવશો? ઓનલાઇન કે રૂમના બિલમાં?';
  await ctx.route('**/api/pal', (route) => {
    if (route.request().method() === 'POST') {
      const command = route.request().postDataJSON();
      if (command.op === 'turn') { businessTurns++; assert.equal(command.video, undefined); }
      if (command.op === 'live-start') { liveStarts++; return route.abort(); }
    }
    return route.continue();
  });
  await ctx.route('**/api/stt', (route) => {
    uploaded++;
    const transcript = transcriptions.shift();
    return route.fulfill(transcript ? { json: { transcript } } : { status: 502, json: { error: 'sarvam_unavailable' } });
  });
  await ctx.route('**/api/tts', (route) => {
    const data = route.request().postDataJSON();
    spoken.push(data);
    if (data.text === payPromptGujarati && failReply) {
      failReply = false;
      return route.fulfill({ status: 502, json: { error: 'sarvam_unavailable' } });
    }
    return route.fulfill({ contentType: 'audio/mpeg', body: Buffer.from('audio fixture') });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base + '/login');
  const actions = page.getByRole('region', { name: 'PAL actions' });
  await button(page, 'Tap to speak').waitFor();
  assert.equal(await button(page, 'Start video call').isDisabled(), true);
  await button(page, 'Start video call').evaluate((node) => node.click());
  await page.locator('.talk-top').getByText('Room 102', { exact: true }).waitFor();
  await button(page, 'Order room service').waitFor();
  assert.equal(await page.locator('.talk-draft').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  const phoneStage = await page.locator('.talk-stage').boundingBox();
  const phoneActions = await actions.boundingBox();
  assert(phoneActions.y >= phoneStage.y + phoneStage.height - 2);
  await page.getByLabel('Language', { exact: true }).selectOption('gu-IN');
  await button(page, 'Use manual mode').click();
  await button(page, 'Tap to speak').click();
  await page.getByText(/Microphone access was denied/).waitFor();
  assert.equal(uploaded, 0);
  await page.evaluate(() => { window.talkAudio.denied = false; });
  await button(page, 'Continue speaking').click();
  await button(page, 'Done speaking').waitFor();
  await page.waitForFunction(() => Number(document.querySelector('.talk-mic').style.getPropertyValue('--mic-volume')) > 0.3);
  await page.evaluate(() => {
    const words = Object.assign([{ transcript: 'મારે બે પાણીની' }], { isFinal: false });
    window.talkAudio.captionEngine.onresult({ results: [words] });
  });
  await actions.getByText('મારે બે પાણીની', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.talkAudio.captionTrack), 'audio');
  await page.waitForTimeout(4100);
  assert.equal(uploaded, 0);
  assert.equal(businessTurns, 0);
  await button(page, 'Done speaking').click();
  const quote = 'બે પાણીની બોટલના કુલ ૪૦ રૂપિયા થશે. ઓર્ડર કરું?';
  await actions.getByText(quote, { exact: true }).waitFor();
  await actions.getByText('મારે બે પાણીની બોટલ જોઈએ છે.', { exact: true }).waitFor();
  await actions.getByText('VAANI', { exact: true }).waitFor();
  await button(page, 'Stop speaking').waitFor();
  assert(spoken.some(({ text, locale }) => text === quote && locale === 'gu-IN'));
  const beforeInterrupt = await page.evaluate(() => window.talkAudio.paused);
  await button(page, 'Tap to speak').click();
  await button(page, 'Done speaking').waitFor();
  assert((await page.evaluate(() => window.talkAudio.paused)) > beforeInterrupt);
  await button(page, 'Done speaking').click();
  await actions.getByText('Order confirmed ✓', { exact: true }).waitFor();
  await actions.getByText(/Gujarati audio is unavailable/).waitFor();
  const receipt = actions.locator('.folio-receipt');
  await receipt.getByText(/^2 × Water bottle(?: 500 ml)?(?: ·|,) ₹40$/u).waitFor();
  await button(page, 'Payment options').waitFor();
  const reference = await receipt.locator('.folio-reference').textContent();
  assert.equal(uploaded, 2);
  assert.equal(businessTurns, 2);
  await button(page, 'Replay reply').click();
  await button(page, 'Stop speaking').waitFor();
  assert.equal(businessTurns, 2);
  assert.equal(spoken.filter(({ text }) => text === payPromptGujarati).length, 2);
  await actions.getByText('Earlier captions', { exact: true }).click();
  await actions.locator('details').getByText(quote, { exact: true }).waitFor();
  await actions.getByText('Earlier captions', { exact: true }).click();
  await button(page, 'Type instead').click();
  await page.getByLabel('Type your request', { exact: true }).fill('આ રકમ રૂમના બિલમાં ઉમેરો.');
  await button(page, 'Send').click();
  await actions.getByText(/રૂમના બિલમાં ₹40 ઉમેર્યા છે\. બાકી ₹40 છે\./u).waitFor();
  await button(page, 'Stop speaking').waitFor();
  const beforeSwitch = await page.evaluate(() => window.talkAudio.paused);
  await button(page, 'Staff').click();
  await button(page, 'Check low stock').waitFor();
  assert((await page.evaluate(() => window.talkAudio.paused)) > beforeSwitch);
  await page.setViewportSize({ width: 1440, height: 900 });
  const wideStage = await page.locator('.talk-stage').boundingBox();
  const wideActions = await actions.boundingBox();
  assert(wideActions.x >= wideStage.x + wideStage.width - 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  const staffView = await (await ctx.request.get(base + '/api/pal')).json();
  assert.equal(staffView.state.orders.filter(({ id }) => id === reference).length, 1);
  await button(page, 'View order queue').click();
  await page.getByText(reference, { exact: true }).waitFor();
  await page.getByRole('link', { name: 'MAYA', exact: true }).click();
  await button(page, 'Use Wispr Flow').click();
  const draft = page.getByRole('textbox');
  assert.equal(await draft.evaluate((field) => field === document.activeElement), true);
  const captures = await page.evaluate(() => window.talkAudio.captures);
  await draft.fill('Create Burger price 50 quantity 15');
  await button(page, 'Send').click();
  await actions.getByText('Create Burger, ₹50 each, 15 units. Confirm?', { exact: true }).waitFor();
  await draft.fill('Actually quantity 50');
  await button(page, 'Send').click();
  await actions.getByText('Create Burger, ₹50 each, 50 units. Confirm?', { exact: true }).waitFor();
  await draft.fill('Yes');
  await button(page, 'Send').click();
  await actions.getByText('Burger added ✓', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.talkAudio.captures), captures);
  await button(page, 'View in Stock').click();
  await page.getByRole('button', { name: 'Manage Burger', exact: true }).waitFor();
  await page.locator('.inventory-list li').filter({ hasText: 'Burger' }).getByText('50 pieces', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close inventory drawer', exact: true }).click();
  await page.getByRole('link', { name: 'MAYA', exact: true }).click();
  await button(page, 'Use manual mode').click();
  await button(page, 'Tap to speak').click();
  await button(page, 'Done speaking').click();
  await page.getByText(/could not finish transcription/).waitFor();
  await button(page, 'Retry transcription').waitFor();
  assert.equal(businessTurns, 6);
  await ctx.close();

  const offline = await context({ viewport: { width: 390, height: 840 } });
  await offline.route('**/api/status', (route) => route.fulfill({ status: 503, json: { sarvam: false } }));
  let offlineAudioPosts = 0;
  await offline.route('**/api/tts', (route) => { offlineAudioPosts++; return route.abort(); });
  const offlinePage = await offline.newPage();
  await offlinePage.goto(base + '/login');
  await offlinePage.getByLabel('Language', { exact: true }).selectOption('gu-IN');
  await button(offlinePage, 'Type instead').click();
  await offlinePage.getByRole('textbox').fill('મારે બે પાણીની બોટલ જોઈએ છે.');
  await button(offlinePage, 'Send').click();
  await offlinePage.getByText(quote, { exact: true }).waitFor();
  await offlinePage.getByText(/Gujarati audio is unavailable/).waitFor();
  assert.equal(offlineAudioPosts, 0);
  await offline.close();

  const handsFree = await context({ viewport: { width: 1440, height: 900 } });
  const automatic = await handsFree.newPage();
  automatic.on('pageerror', (error) => errors.push(error.message));
  async function savedState(context) {
    const cookie = (await context.cookies(base)).find(({ name }) => name === 'mehmaan_pal');
    const key = createHash('sha256').update(cookie.value).digest('hex');
    const db = new DatabaseSync(sqlitePath, { readOnly: true });
    try { return JSON.parse(db.prepare('SELECT payload FROM mehmaan_demo WHERE id=?').get(key).payload).state; }
    finally { db.close(); }
  }
  const finalWords = ['I want two 500 ml water bottles', null, 'Yes, confirm.', 'What did I just order?'];
  let autoUploads = 0;
  const autoSpoken = [];
  const serverTiming = [];
  automatic.on('response', (response) => {
    if (response.url().endsWith('/api/pal') && response.request().method() === 'POST' &&
        response.request().postDataJSON().op === 'turn') serverTiming.push(response.headers()['server-timing']);
  });
  await handsFree.route('**/api/stt', (route) => {
    autoUploads++;
    const transcript = finalWords.shift();
    return route.fulfill(transcript ? { json: { transcript, language: 'en-IN', confidence: .95 } } :
      { status: 502, json: { stage: 'provider response', upstream: 422 } });
  });
  await handsFree.route('**/api/tts', (route) => {
    autoSpoken.push(route.request().postDataJSON().text);
    return route.fulfill({ contentType: 'audio/mpeg', body: Buffer.from('audio fixture') });
  });
  await automatic.goto(base + '/login');
  await button(automatic, 'Tap to speak').waitFor();
  const before = (await savedState(handsFree)).inventory.items['water-bottle'].quantity;
  await automatic.evaluate(() => Object.assign(window.talkAudio, { denied: false, volume: 0, autoFinish: true }));
  const autoActions = automatic.getByRole('region', { name: 'PAL actions' });
  await button(automatic, 'Tap to speak').click();
  await automatic.waitForFunction(() => Boolean(window.talkAudio.captionEngine));
  await automatic.waitForTimeout(800);
  assert.equal(autoUploads, 0);
  async function utterance(words, final = true) {
    await automatic.waitForFunction(() => Boolean(window.talkAudio.captionEngine));
    await automatic.evaluate(({ words, final }) => {
      const audio = window.talkAudio;
      audio.captionEngine.onresult({ results: [Object.assign([{ transcript: words }], { isFinal: final })] });
      audio.volume = 0;
    }, { words, final });
  }
  await utterance('I want', false);
  await automatic.waitForTimeout(4100);
  assert.equal(autoUploads, 0);
  await utterance('I want two 500 ml water bottles');
  await automatic.evaluate(() => { window.talkAudio.staleCaptionEngine = window.talkAudio.captionEngine; });
  await autoActions.getByText('2 × Water bottle, ₹40. Confirm?', { exact: true }).waitFor();
  await automatic.waitForFunction(() => window.talkAudio.captures >= 2);
  await automatic.evaluate(() => {
    window.talkAudio.staleCaptionEngine?.onresult({ results: [Object.assign([{ transcript: 'Yes' }], { isFinal: true })] });
  });
  await utterance('Yes, but make it three');
  const recoveredDraft = automatic.getByRole('textbox', { name: 'Type or edit your instruction' });
  await recoveredDraft.waitFor();
  assert.equal(await recoveredDraft.inputValue(), 'Yes, but make it three');
  await automatic.getByRole('button', { name: 'Send', exact: true }).click();
  await autoActions.getByText('Updated to three 500 ml water bottles for ₹60. Shall I confirm?', { exact: true }).waitFor();
  await button(automatic, 'Tap to speak').click();
  await automatic.waitForFunction(() => window.talkAudio.captures >= 3);
  await utterance('Yes confirm', false);
  const ordered = autoActions.locator('.folio-receipt').filter({ hasText: 'Order confirmed' });
  await ordered.waitFor();
  const orderId = await ordered.locator('.folio-reference').textContent();
  await automatic.waitForFunction(() => window.talkAudio.captures >= 4);
  await utterance('What did I just order?');
  await autoActions.getByText('Your order was 3 × Water bottle, ₹60.', { exact: true }).waitFor();
  await automatic.waitForFunction(() => window.talkAudio.captures >= 5);
  assert.equal(autoUploads, 4);
  assert.equal(autoSpoken.filter((text) => text === 'Hey, I’m VAANI. How can I help you?').length, 1);
  const timings = await automatic.evaluate(() => Object.fromEntries(
    [...new Set(performance.getEntriesByType('measure').map(({ name }) => name))]
      .filter((name) => name.startsWith('mehmaan:'))
      .map((name) => [name, performance.getEntriesByName(name).map(({ duration }) => Math.round(duration))]),
  ));
  function stats(values) {
    const sorted = values.toSorted((a, b) => a - b);
    return { n: sorted.length, median: Math.round((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2),
      p95: sorted[Math.ceil(sorted.length * 0.95) - 1] };
  }
  const stages = Object.entries(timings).map(([stage, values]) => [stage, {
    ambiguous: stats(values.slice(stage === 'mehmaan:tts-ready' ? 1 : 0, stage === 'mehmaan:tts-ready' ? 3 : 2)), ordinary: stats(values.slice(-2)),
  }]);
  console.log('Mocked Chrome timing (ms)', JSON.stringify(Object.fromEntries(stages)), 'Server-Timing', serverTiming.join(' | '));
  const count = Number(process.env.MEHMAAN_TALK_TIMING_SAMPLES || 0);
  assert(Number.isInteger(count) && count >= 0 && count <= 60);
  if (count) {
    const rows = [];
    const ordinary = 'What is my current room bill balance?';
    const ambiguous = 'Bring two coffees or two teas';
    for (let index = 0; index < count * 2; index++) {
      const kind = index % 2 ? 'ambiguous' : 'ordinary';
      const words = kind === 'ordinary' ? ordinary : ambiguous;
      const captures = await automatic.evaluate(() => window.talkAudio.captures);
      await automatic.evaluate(() => performance.clearMeasures());
      finalWords.push(words);
      await utterance(words);
      await automatic.waitForFunction(previous => window.talkAudio.captures > previous && Boolean(window.talkAudio.captionEngine), captures);
      const stageTimes = await automatic.evaluate(() => Object.fromEntries(performance.getEntriesByType('measure')
        .filter(entry => entry.name.startsWith('mehmaan:')).map(entry => [entry.name, Number(entry.duration.toFixed(1))])));
      assert(stageTimes['mehmaan:end-of-speech-to-playback'] > 0);
      await automatic.getByLabel('VAANI captions').getByText(kind === 'ordinary' ? /room balance/i : /which of those options/i).waitFor();
      const server = Object.fromEntries([...serverTiming.at(-1).matchAll(/(\w+);dur=([\d.]+)/gu)]
        .map(([, stage, duration]) => [`server:${stage}`, Number(duration)]));
      rows.push({ kind, stages: { ...stageTimes, ...server } });
    }
    const summary = Object.fromEntries(['ordinary', 'ambiguous'].map(kind => [kind,
      Object.fromEntries(Object.keys(rows[0].stages).map(stage => [stage, stats(rows.filter(row => row.kind === kind).map(row => row.stages[stage]))]))]));
    if (process.env.MEHMAAN_TALK_TIMING_REPORT) writeFileSync(process.env.MEHMAAN_TALK_TIMING_REPORT,
      JSON.stringify({ chrome: browser.version(), platform: process.platform, mode: 'Mocked Chrome media and speech', rows, summary }, null, 2));
    console.log('Expanded mocked timing (ms)', JSON.stringify(summary));
  }
  await button(automatic, 'End conversation').click();
  await button(automatic, 'Tap to speak').waitFor();
  await automatic.waitForTimeout(400);
  assert.equal(await automatic.evaluate(() => window.talkAudio.captures), 5 + count * 2);
  const after = await savedState(handsFree);
  const matches = after.orders.filter(({ id }) => id === orderId);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].lines[0].quantity, 3);
  assert.equal(after.inventory.items['water-bottle'].quantity, before - 3);
  assert.equal(Object.values(after.billing.charges).find(({ orderId: id }) => id === orderId).status, 'choice');
  let fallbackLocale;
  await handsFree.route('**/api/tts', (route) => {
    fallbackLocale = route.request().postDataJSON().locale;
    return route.fulfill({ contentType: 'audio/mpeg', body: Buffer.from('audio fixture') });
  });
  await handsFree.route('**/api/pal', (route) => {
    const command = route.request().method() === 'POST' && route.request().postDataJSON();
    if (command?.op === 'turn' && command.turn.locale === 'as-IN') {
      return route.fulfill({ json: { result: { spoken: 'আপোনাৰ বিল শূন্য।', speechLocale: 'as-IN',
        englishSpeech: 'Your room balance is zero.', status: 'reply', receipts: [] } } });
    }
    return route.continue();
  });
  await automatic.getByLabel('Language', { exact: true }).selectOption('as-IN');
  await button(automatic, 'Type instead').click();
  await automatic.getByRole('textbox').fill('মোৰ বিল কিমান?');
  await button(automatic, 'Send').click();
  await autoActions.getByText('আপোনাৰ বিল শূন্য।', { exact: true }).waitFor();
  assert.equal(fallbackLocale, undefined);
  await automatic.getByLabel('Use English audio').check();
  const fallbackAudio = automatic.waitForResponse(response => response.url().endsWith('/api/tts'));
  await button(automatic, 'Replay reply').click();
  await fallbackAudio;
  await button(automatic, 'Stop speaking').waitFor();
  assert.equal(fallbackLocale, 'en-IN');
  await handsFree.close();

  const offer = 'Is there anything else I can help you with?';
  for (const method of ['room bill', 'UPI']) {
    const online = method === 'UPI';
    const flow = await context({ viewport: { width: 1100, height: 850 } });
    const requests = [];
    const replies = [];
    const approval = online ? 'Yes, confirm.' : 'Confirm it.';
    const interim = online ? 'yes confirm' : 'confirm it';
    const finals = ['I want two 500 ml water bottles', approval, method,
      ...(!online ? ['Repeat that.', 'Yes, send two towels.', 'Confirm it.', 'Uh, no, thank you.'] : [])];
    await flow.route('**/api/stt', (route) => route.fulfill({ json: { transcript: finals.shift() } }));
    await flow.route('**/api/tts', (route) => {
      replies.push(route.request().postDataJSON().text);
      return route.fulfill({ contentType: 'audio/mpeg', body: Buffer.from('audio fixture') });
    });
    await flow.route('**/api/pal', (route) => {
      const command = route.request().method() === 'POST' && route.request().postDataJSON();
      if (command?.op === 'turn') requests.push(command.turn);
      return route.continue();
    });
    const guest = await flow.newPage();
    guest.on('pageerror', (error) => errors.push(error.message));
    await guest.goto(base + '/login');
    await button(guest, 'Tap to speak').waitFor();
    if (!online) {
      const request = async (fields) => (await (await flow.request.post(base + '/api/pal', { data: {
        op: 'turn', turn: { turnId: crypto.randomUUID(), locale: 'en-IN', ...fields },
      } })).json()).result;
      const seed = await request({ transcript: 'Send five 500 ml water bottles' });
      const orderedSeed = await request({ confirm: seed.pending.id });
      await request({ payment: { orderId: orderedSeed.paymentChoice.orderId, method: 'room' } });
      await guest.reload();
      await button(guest, 'Tap to speak').waitFor();
    }
    const snapshot = () => savedState(flow);
    const startState = await snapshot();
    await guest.evaluate((interrupt) => Object.assign(window.talkAudio, {
      denied: false, volume: 0, autoFinish: true, greetingDuration: interrupt ? 3000 : 220,
    }), online);
    const panel = guest.getByRole('region', { name: 'PAL actions' });
    await button(guest, 'Tap to speak').click();
    const speak = async (words, capture, final = true) => {
      await guest.waitForFunction((count) => window.talkAudio.captures >= count && window.talkAudio.captionEngine, capture);
      await guest.evaluate(({ words, final }) => {
        window.talkAudio.captionEngine.onresult({ results: [Object.assign([{ transcript: words }], { isFinal: final })] });
      }, { words, final });
    };
    const greeting = 'Hey, I’m VAANI. How can I help you?';
    await panel.getByText(greeting, { exact: true }).waitFor();
    await guest.waitForFunction(() => window.talkAudio.played === 1);
    const stopped = await guest.evaluate(() => window.talkAudio.paused);
    if (!online) await button(guest, 'Stop speaking').waitFor({ state: 'hidden' });
    await speak('I want two 500 ml water bottles', 1);
    if (online) await guest.waitForFunction((before) => window.talkAudio.paused > before, stopped);
    await panel.getByText('2 × Water bottle, ₹40. Confirm?', { exact: true }).waitFor();
    await speak(interim, 2, false);
    await panel.getByLabel('Your captions').getByText(interim, { exact: true }).waitFor();
    assert.equal((await snapshot()).orders.length, startState.orders.length);
    const prompt = 'How would you like to pay the ₹40: online or on your room bill?';
    await panel.getByText(prompt, { exact: true }).waitFor();
    await button(guest, 'Pay ₹40 online').waitFor();
    await button(guest, 'Add to room bill').waitFor();
    await speak(method, 3);
    const expected = online ? 'Your ₹40 payment QR is ready.' :
      `Added ₹40 to your room bill. Your outstanding balance is ₹140. ${offer}`;
    await panel.getByText(expected, { exact: true }).waitFor();
    const finishState = await snapshot();
    const created = finishState.orders.filter(({ id }) => !startState.orders.some((order) => order.id === id));
    assert.equal(created.length, 1);
    assert.equal(finishState.inventory.items['water-bottle'].quantity, startState.inventory.items['water-bottle'].quantity - 2);
    const charges = Object.values(finishState.billing.charges).filter(({ orderId }) => orderId === created[0].id);
    assert.equal(charges.length, 1);
    assert.equal(charges[0].amountPaise, 4000);
    assert.equal(charges[0].status, online ? 'choice' : 'room');
    await guest.waitForFunction(() => window.talkAudio.played >= 4);
    assert.deepEqual(replies.slice(0, 4), [greeting, '2 × Water bottle, ₹40. Confirm?', prompt, expected]);
    assert.equal(requests.filter(({ transcript }) => transcript === approval).length, 1);
    if (online) {
      const qr = guest.getByRole('dialog', { name: 'Order payment' });
      await qr.locator('.folio-qr').waitFor();
      await qr.getByText('₹40', { exact: true }).waitFor();
      const pending = Object.values(finishState.billing.attempts).filter(({ chargeIds }) => chargeIds.includes(charges[0].id));
      assert.equal(pending.length, 1);
      assert.equal(pending[0].status, 'pending');
      await guest.reload();
      await qr.locator('.folio-qr').waitFor();
      await qr.getByText('₹40', { exact: true }).waitFor();
      await button(guest, 'Simulate successful payment').click();
      await qr.getByRole('heading', { name: 'Payment recorded' }).waitFor();
      assert.equal((await snapshot()).billing.attempts[pending[0].id].status, 'paid');
      await panel.getByText(`Your ₹40 payment was recorded in the demo. ${offer}`, { exact: true }).waitFor();
    } else {
      await button(guest, 'View room bill').waitFor();
      const replay = await flow.request.post(base + '/api/pal', { data: { op: 'turn', turn: requests.find(({ transcript }) => transcript === approval) } });
      assert.equal((await replay.json()).result.paymentChoice.orderId, created[0].id);
      const finalState = await snapshot();
      assert.deepEqual(finalState.orders, finishState.orders);
      assert.deepEqual(finalState.billing.charges, finishState.billing.charges);
      assert.deepEqual(finalState.inventory, finishState.inventory);
      await speak('Repeat that.', 4);
      await panel.getByLabel('Your captions').getByText('Repeat that.', { exact: true }).waitFor();
      await panel.getByText(expected, { exact: true }).waitFor();
      assert.deepEqual((await snapshot()).billing, finishState.billing);
      await speak('Yes, send two towels.', 5);
      await panel.getByText('The two towels are complimentary. Shall I place the request?', { exact: true }).waitFor();
      await panel.getByRole('region', { name: 'Order preview' }).locator('dl > div')
        .filter({ has: guest.getByText('Total', { exact: true }) }).getByText('₹0', { exact: true }).waitFor();
      await speak('Confirm it.', 6);
      await panel.getByText(new RegExp(`Order .* received\\. ${offer.replace('?', '\\?')}`, 'u')).waitFor();
      await speak('Uh, no, thank you.', 7);
      const farewell = 'Thank you for reaching out. Have a good day!';
      await panel.getByText(farewell, { exact: true }).waitFor();
      await button(guest, 'End conversation').waitFor({ state: 'hidden' });
      await guest.waitForTimeout(600);
      assert.equal(await guest.evaluate(() => window.talkAudio.captures), 7);
      assert.equal(await guest.evaluate(() => Boolean(window.talkAudio.captionEngine)), false);
      assert.equal(replies.at(-1), farewell);
    }
    await flow.close();
  }
  await verifyServerRestart();
  assert.deepEqual(blocked, []);
  assert.deepEqual(errors, []);
  assert.equal(liveStarts, 0);
  assert.equal(/MEHMAAN_BLOCKED_(?:VIDEO|SPEECH)_NETWORK/u.test(output), false);
  console.log('Talk to Mehmaan passed in Chrome with hands-free conversation, mocked mic/STT/TTS and Wispr draft. Mobile and desktop layouts passed. Zero video starts or Tavus/Daily outbound attempts.');
} catch (error) {
  console.error(output);
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
