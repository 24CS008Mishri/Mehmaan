import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const port = process.env.PAL_TEST_PORT || '3021';
const development = process.argv.includes('--dev');
const realAudio = process.argv.includes('--real-audio');
if (realAudio && !process.env.SARVAM_API_KEY?.trim()) throw new Error('Load the configured Sarvam key before running --real-audio.');
const screenshots = process.argv.includes('--calendar-screenshots');
const base = 'http://127.0.0.1:' + port;
const password = randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(password).digest('hex');
const database = join(mkdtempSync(join(tmpdir(), 'mehmaan-workforce-browser-')), 'hotel.sqlite');
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(existsSync);
const environment = {
  ...process.env, PAL_ACCESS_MODE: 'hotel', PAL_SERVICE_ORCHESTRATION: '1', PAL_MODE: 'demo', PAL_DATABASE_URL: '',
  PAL_DB_PATH: database, PAL_HOTEL_TIMEZONE: 'Asia/Kolkata', PAL_GUEST_APP_URL: base,
  PAL_WORKER_ACCOUNTS: JSON.stringify({ worker: hash, 'worker-2': hash }),
  PAL_WORKER_DEPARTMENTS: 'worker=FNB,worker-2=HOUSEKEEPING', PAL_RECEPTION_PASSWORD: password,
  MEHMAAN_SIMULATION: '', SARVAM_API_KEY: realAudio ? process.env.SARVAM_API_KEY : '', GROQ_API_KEY: '', RESEND_API_KEY: '',
  OPENROUTER_API_KEY: '', NEXT_TELEMETRY_DISABLED: '1',
  ...(development && { MEHMAAN_MOCK_VIDEO_BUILD: '1' }),
};
let processLog = '';
function start() {
  const command = development ? ['dev', '--webpack'] : ['start'];
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', ...command, '-H', '127.0.0.1', '-p', port],
    { env: environment, windowsHide: true });
  child.stdout.on('data', chunk => { processLog += chunk; });
  child.stderr.on('data', chunk => { processLog += chunk; });
  return child;
}
async function ready(child) {
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error('Server exited during startup.');
    try { if ((await fetch(base + '/api/status', { signal: AbortSignal.timeout(15_000) })).ok) return; } catch { /* Wait for the server. */ }
    await pause(200);
  }
  throw new Error('Timed out waiting for the isolated hotel.');
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const workforce = page => page.evaluate(async () => (await fetch('/api/workforce')).json());
const pal = (page, action) => page.evaluate(async body => (await fetch('/api/pal', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})).json(), action);
const turn = (page, action) => pal(page, { op: 'turn', turn: { turnId: crypto.randomUUID(), locale: 'en-IN', ...action } });
const signIn = async (page, username) => {
  await page.goto(base + '/login');
  await button(page, 'Worker sign-in').click();
  await page.getByLabel('Worker username').fill(username);
  await page.getByLabel('Worker password').fill(password);
  await button(page, 'Sign in').click();
  await heading(page, 'My Day').waitFor();
};
const mockSpeech = (key) => {
  const engine = window.speechSynthesis;
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  window.workforceSpeech = { active: 0, overlap: false };
  Object.defineProperty(engine, 'getVoices', { value: () => ['en-IN', 'hi-IN', 'gu-IN'].map(lang => ({ lang, name: lang, voiceURI: lang })) });
  Object.defineProperty(engine, 'speak', { value: utterance => {
    const state = window.workforceSpeech;
    state.overlap ||= state.active > 0;
    state.active++;
    const channel = new BroadcastChannel(key);
    channel.postMessage(utterance.text);
    channel.close();
    setTimeout(() => { state.active = Math.max(0, state.active - 1); utterance.onend?.(); }, 250);
  } });
};
let server = start();
let browser;
try {
  await ready(server);
  browser = await chromium.launch({ executablePath, headless: true });
  const [foodContext, linenContext, receptionContext, guestContext] = await Promise.all(
    Array.from({ length: 4 }, () => browser.newContext()));
  for (const context of [foodContext, linenContext]) {
    if (!realAudio) await context.addInitScript(mockSpeech, 'worker-speech');
    else await context.addInitScript(() => {
      const state = window.workforceSpeech = { active: 0, overlap: false, ended: 0 };
      window.Audio = new Proxy(window.Audio, { construct(target, args) {
        const audio = Reflect.construct(target, args);
        let playing = false;
        audio.addEventListener('playing', () => { if (!playing) { state.overlap ||= state.active > 0; state.active++; playing = true; } });
        const done = () => { if (playing) { state.active--; playing = false; } };
        audio.addEventListener('ended', () => { done(); state.ended++; });
        audio.addEventListener('pause', done);
        return audio;
      } });
    });
  }
  const [food, linen, reception, guest] = await Promise.all([foodContext.newPage(), linenContext.newPage(),
    receptionContext.newPage(), guestContext.newPage()]);
  await Promise.all([signIn(food, 'worker'), signIn(linen, 'worker-2'), reception.goto(base + '/login'), guest.goto(base + '/login')]);
  await button(food, 'Start shift').click();
  await button(linen, 'Start shift').click();
  await heading(food, 'Check beverage stock').waitFor();
  await heading(linen, 'Check towel inventory').waitFor();
  assert.equal(await heading(food, 'Check towel inventory').count(), 0);
  assert.equal(await heading(linen, 'Check beverage stock').count(), 0);
  console.log('Both worker dashboards show their own generated checklists and active shifts.');
  const calendar = food.getByRole('region', { name: 'Work calendar' });
  const today = calendar.locator('[aria-current="date"]');
  await today.waitFor();
  assert.equal(await today.getAttribute('aria-pressed'), 'true');
  const gradient = await calendar.evaluate(node => getComputedStyle(node).backgroundImage);
  assert.match(gradient, /gradient\(/u);
  await calendar.getByRole('button', { name: 'Previous month' }).click();
  await heading(food, 'Historical work').waitFor();
  assert.equal(await button(food, 'End shift').count(), 0);
  await button(food, 'Return to Today').click();
  await calendar.getByRole('button', { name: 'Next month' }).click();
  await heading(food, 'Scheduled work').waitFor();
  await food.getByRole('region', { name: 'Scheduled work' }).getByText('Check beverage stock', { exact: true }).waitFor();
  await button(food, 'Return to Today').click();
  await button(food, 'End shift').waitFor();
  await food.setViewportSize({ width: 390, height: 844 });
  assert.equal(await food.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await food.setViewportSize({ width: 1440, height: 1100 });
  await linen.setViewportSize({ width: 1440, height: 1100 });
  if (screenshots) {
    await food.screenshot({ path: '.mehmaan/worker-1-calendar.png' });
    await linen.screenshot({ path: '.mehmaan/worker-2-calendar.png' });
  }
  console.log('Gradient calendar defaults to today, supports past and future dates, and fits a mobile viewport.');
  const receptionLogin = await pal(reception, { op: 'reception-login', password });
  assert.ok(!receptionLogin.error, receptionLogin.error);
  await reception.goto(base + '/login?tab=workforce');
  await heading(reception, 'Assign work or send an instruction').waitFor();
  await reception.getByLabel('Recipient').selectOption('worker:worker-2');
  await reception.getByLabel('Task title').fill('Restock the amenities counter');
  await reception.getByLabel('Due in hotel time').fill('2028-03-28T16:00');
  await button(reception, 'Assign duty').click();
  await heading(linen, 'Restock the amenities counter').waitFor();
  assert.equal(await heading(food, 'Restock the amenities counter').count(), 0);
  const instruction = (await workforce(linen)).notices.find(row => row.text.includes('Restock the amenities counter'));
  assert.ok(instruction);
  await linen.getByRole('button', { name: /^Notifications, \d+ unread$/u }).click();
  await linen.getByRole('article').filter({ hasText: 'Reception assigned a duty. Restock the amenities counter' })
    .getByRole('button', { name: 'Acknowledge', exact: true }).click();
  assert.ok((await workforce(reception)).notices.find(row => row.id === instruction.id).acknowledgedAt);
  console.log('Reception assigned a private duty with a deadline, and received its acknowledgement.');
  for (const [page, locale] of [[food, 'hi-IN'], [linen, 'gu-IN']]) {
    if (page === food) await button(page, 'Language & Notifications').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel('Preferred notification language').selectOption(locale);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 1440, height: 1100 });
    const stream = realAudio && page.waitForResponse(response => response.url().endsWith('/api/tts') &&
      response.request().postDataJSON().locale === locale);
    await button(page, 'Preview voice notification').click();
    if (stream) {
      const response = await stream;
      assert.match(response.headers()['content-type'] ?? '', /^audio\//u, 'Sarvam did not return audio for ' + locale);
      await page.waitForFunction(() => window.workforceSpeech.ended > 0);
      console.log(locale + ' preview played to completion with configured Sarvam audio.');
    }
    await page.getByLabel('Automatic voice notifications').check();
    await button(page, 'Save preferences').click();
    await page.getByText('Notification preferences saved.', { exact: true }).waitFor();
    assert.equal((await workforce(page)).preferences.language, locale);
  }
  const otherFoodTab = await foodContext.newPage();
  await otherFoodTab.goto(base + '/login');
  await heading(otherFoodTab, 'My Day').waitFor();
  assert.equal((await workforce(otherFoodTab)).preferences.language, 'hi-IN');
  await otherFoodTab.close();

  const checkIn = await pal(reception, { op: 'check-in', room: '104', guestName: 'Workforce Browser Test',
    name: 'Workforce Browser Test', email: 'workforce@example.test' });
  const inviteSource = checkIn.invite?.code ?? checkIn.code ?? checkIn.invite?.link ?? checkIn.link;
  assert.ok(inviteSource, checkIn.error ?? 'Check-in did not return an invitation');
  const code = inviteSource.includes('#') ? new URLSearchParams(inviteSource.split('#')[1]).get('guest') : inviteSource;
  const guestLogin = await pal(guest, { op: 'guest-login', code });
  assert.ok(!guestLogin.error, guestLogin.error);
  const quote = await turn(guest, { locale: 'mr-IN', transcript: 'दोन कॉफी आणि एक टॉवेल पाठवा.' });
  assert.ok(quote.result?.pending, quote.result?.spoken);
  const confirmation = await turn(guest, { locale: 'mr-IN', confirm: quote.result.pending.id });
  assert.equal(confirmation.state.orders.length, 1);
  assert.equal(confirmation.guestLocale, 'mr-IN');
  const parent = confirmation.state.orders[0];
  const payment = await pal(guest, { op: 'manual', requestId: crypto.randomUUID(), action: {
    type: 'BILLING', action: { kind: 'room-charge', orderId: parent.id, stayId: parent.stayId },
  } });
  assert.equal(payment.applied, true, payment.error);
  const foodNotice = (await workforce(food)).notices.find(row => row.category === 'Guest');
  const linenNotice = (await workforce(linen)).notices.find(row => row.category === 'Guest');
  assert.match(foodNotice.text, /2 × Coffee/iu);
  assert.doesNotMatch(foodNotice.text, /towel/iu);
  assert.match(linenNotice.text, /1 × .*Towel/iu);
  assert.doesNotMatch(linenNotice.text, /coffee/iu);
  for (const [page, notice, locale] of [[food, foodNotice, 'hi-IN'], [linen, linenNotice, 'gu-IN']]) {
    await page.bringToFront();
    const pending = async () => (await workforce(page)).notices.find(row => row.id === notice.id);
    for (let attempt = 0; attempt < (realAudio ? 120 : 48) && !(await pending())?.announcedAt; attempt++) await pause(250);
    const entry = await pending();
    const diagnostic = await page.evaluate(() => ({ hidden: document.hidden, speech: window.workforceSpeech,
      status: [...document.querySelectorAll('[role=status]')].map(node => node.textContent).filter(text => /audio|voice playback/iu.test(text)) }));
    assert.ok(entry?.announcedAt, locale + ' automatic playback did not finish. ' + JSON.stringify(diagnostic));
    assert.equal(diagnostic.speech.overlap, false);
    const translated = await page.evaluate(async id => (await fetch('/api/workforce?speech=' + encodeURIComponent(id))).json(), notice.id);
    assert.equal(translated.locale, locale);
    assert.match(translated.text, /104/u);
    if (realAudio) assert.ok(diagnostic.speech.ended >= 2, locale + ' should complete both preview and automatic playback');
  }
  console.log('Mixed order created one billed parent and independent department notifications. ' +
    (realAudio ? 'Both workers completed preview and automatic audio playback.' : 'Browser speech was mocked.'));
  if (realAudio) {
    const accepted = await turn(food, { locale: 'gu-IN', transcript: 'રૂમ નંબર 104 નો ઓર્ડર સ્વીકારો.' });
    assert.equal(accepted.result.status, 'completed', accepted.result.spoken);
    assert.equal(accepted.result.speechLocale, 'gu-IN');
    assert.equal((await workforce(food)).preferences.language, 'hi-IN');
  } else assert.match((await turn(food, { transcript: 'Accept the order for Room 104.' })).result.spoken, /accepted/u);
  const summary = await turn(reception, { transcript: 'Show the department queues for Room 104.' });
  assert.match(summary.result.spoken, /Food & Beverage has 1 active.*Housekeeping.*has 1 active/u);
  assert.match((await turn(food, { transcript: 'Add a task to check beverage inventory.' })).result.spoken, /Saved duty/u);
  assert.match((await turn(food, { transcript: 'Mark beverage inventory check as completed.' })).result.spoken, /Updated duty/u);
  await linen.getByRole('navigation', { name: 'Worker dashboard' }).getByRole('button', { name: /^Request Queue\b/u }).click();
  await button(linen, 'Claim request').click();
  await heading(linen, 'Prepare & Load').waitFor();
  await button(linen, 'Start preparation').click();
  await button(linen, 'Mark preparation complete').click();
  await button(linen, 'Confirm items at pickup station').click();
  await linen.getByText(/Waiting for robot/u).first().waitFor();
  console.log('Worker Assistant and dashboard both use authenticated task transitions.');

  const noticeCount = (await workforce(food)).notices.length;
  await food.close();
  const beforeStop = new Promise(resolve => server.once('exit', resolve));
  server.kill();
  await beforeStop;
  server = start();
  await ready(server);
  const restoredFood = await foodContext.newPage();
  await restoredFood.goto(base + '/login');
  await heading(restoredFood, 'My Day').waitFor();
  const restored = await workforce(restoredFood);
  assert.ok(restored.shift);
  assert.equal(restored.preferences.language, 'hi-IN');
  assert.equal(restored.duties.filter(row => row.source === 'Routine').length, 13);
  assert.ok(restored.duties.some(row => row.title === 'check beverage inventory' && row.status === 'Completed'));
  assert.ok(restored.notices.length >= noticeCount);
  await button(restoredFood, 'Work History').click();
  await heading(restoredFood, 'Work History').waitFor();
  await restoredFood.getByText('check beverage inventory · Completed', { exact: true }).waitFor();
  await button(restoredFood, 'Performance').click();
  await heading(restoredFood, 'Collections by business date').waitFor();
  assert.doesNotMatch(processLog, /Module not found: Can't resolve '(?:fs|pg-native)'/u);
  console.log('Process restart preserved shifts, tasks and notification history. History and Performance rendered.');
} catch (error) {
  console.error(processLog.split('\n').filter(line => !line.includes('GET /api/workforce')).slice(-35).join('\n'));
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
