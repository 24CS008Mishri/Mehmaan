import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, afterEach, test, expect, vi } from 'vitest';
import { POST as pal } from '../../app/api/pal/route';
import { GET, POST } from '../../app/api/workforce/route';
import { nextAnnouncement } from '../../front-desk/useWorkforce';
import { businessDate, localDeadline, recommend } from '../workforce';
import { digest } from './access';
import { withDatabase, type RecordState } from './database';
import { applyWorkforce, history, reconcileWorkforce, workerSnapshot } from './workforce';
import { reconcileService } from './service-orchestration';
import type { WorkforceCommand } from './workforce-validation';
import { renderWorkerNotice } from './worker-notifications';
import type { Notice } from '../workforce';
import type { Actor } from './contracts';

const password = 'workforce-isolated-test-credential-long';
const actor = { id: 'food-session', role: 'worker', workerId: 'food' } as const;
const other = { id: 'linen-session', role: 'worker', workerId: 'linen' } as const;
const staff = { id: 'staff-session', role: 'staff' } as const;
const endpoint = 'http://localhost:3000/api/workforce';
const at = Date.parse('2026-04-03T18:25:00Z');
const fresh = (): RecordState => ({ state: { orders: [], escalations: [], stock: {}, serviceEnabled: true },
  revision: 0, sessions: {}, rates: {} });
const request = (command?: object, cookie?: string, url = endpoint) => new Request(url, {
  method: command ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
  body: command ? JSON.stringify(command) : undefined,
});
const write = (cookie: string, action: WorkforceCommand, requestId = crypto.randomUUID()) => POST(request({ requestId, action }, cookie));
const read = async (cookie: string) => (await GET(request(undefined, cookie))).json();
async function login(who: Actor) {
  const input = who.role === 'worker' ? { op: 'worker-login', username: who.workerId, password } : { op: 'reception-login', password };
  const response = await pal(request(input, undefined, 'http://localhost:3000/api/pal'));
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie')!.split(';')[0];
}
const apply = (doc: RecordState, who: Actor, cmd: WorkforceCommand, when = at) => applyWorkforce(doc, who, cmd, crypto.randomUUID(), when);

beforeEach(() => {
  for (const [name, value] of Object.entries({
    PAL_ACCESS_MODE: 'hotel', PAL_SERVICE_ORCHESTRATION: '1', PAL_DATABASE_URL: '', PAL_MODE: 'demo', VERCEL: '',
    MEHMAAN_SIMULATION: '', SARVAM_API_KEY: '', PAL_HOTEL_TIMEZONE: 'Asia/Kolkata', PAL_WORKFORCE_REMINDER_MINUTES: '15',
    PAL_DB_PATH: join(mkdtempSync(join(tmpdir(), 'mehmaan-workforce-')), 'hotel.sqlite'),
    PAL_WORKER_DEPARTMENTS: 'food=FNB,food-backup=FNB,linen=HOUSEKEEPING',
    PAL_WORKER_ACCOUNTS: JSON.stringify({ food: digest(password), linen: digest(password), 'food-backup': digest(password) }),
    PAL_RECEPTION_PASSWORD: password,
  })) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

test('authenticated APIs persist private tasks and preferences and deduplicate retries', async () => {
  const food = await login(actor);
  const linen = await login(other);
  const id = crypto.randomUUID();
  expect((await write(food, { kind: 'create', title: 'Count cups', priority: 'Normal', subtasks: ['Count shelf'] }, id)).status).toBe(200);
  expect(await (await write(food, { kind: 'create', title: 'Count cups', priority: 'Normal' }, id)).json()).toMatchObject({ replayed: true });
  const task = (await read(food)).duties[0];
  expect((await read(linen)).duties).toEqual([]);
  expect((await write(linen, { kind: 'status', id: task.id, version: task.updatedAt, status: 'Completed' })).status).toBe(409);
  expect((await write(food, { kind: 'status', id: task.id, version: task.updatedAt, status: 'Completed' })).status).toBe(409);
  expect((await write(food, { kind: 'subtask', id: task.id, version: task.updatedAt, index: 0, done: true })).status).toBe(200);
  const current = (await read(food)).duties[0];
  expect((await write(food, { kind: 'status', id: current.id, version: current.updatedAt, status: 'Completed' })).status).toBe(200);
  await write(food, { kind: 'preferences', enabled: true, muted: true, volume: 0.4 });
  const renewed = await login(actor);
  expect(await read(renewed)).toMatchObject({ preferences: { enabled: true, muted: true, volume: 0.4 },
    duties: [{ title: 'Count cups', status: 'Completed' }] });
  expect((await GET(request())).status).toBe(403);
  expect((await GET(request(undefined, food, endpoint + '?from=2026-02-31&to=2026-03-01'))).status).toBe(400);
});

test('Reception private assignment, urgent messages and acknowledgement persist', async () => {
  const [reception, food, linen] = await Promise.all([login(staff), login(actor), login(other)]);
  await write(reception, { kind: 'create', worker: 'linen', title: 'Restock amenities counter', priority: 'High' });
  await write(reception, { kind: 'message', worker: 'linen', text: 'Check the carts', priority: 'Critical', acknowledgement: true });
  const view = await read(linen);
  expect(view.duties[0].title).toBe('Restock amenities counter');
  expect(view.notices).toHaveLength(2);
  expect((await read(food)).notices).toEqual([]);
  const message = view.notices.find((row: { priority: string }) => row.priority === 'Critical');
  expect((await write(food, { kind: 'review', target: 'issue', id: 'nope' })).status).toBe(409);
  await write(linen, { kind: 'notice', ids: [message.id], action: 'ack' });
  expect((await read(reception)).notices.find((row: { id: string }) => row.id === message.id)).toHaveProperty('acknowledgedAt');
  expect((await read(linen)).duties[0].status).toBe('Assigned');
  await write(linen, { kind: 'notice', ids: [message.id], action: 'archive' });
  expect((await read(linen)).notices.find((row: { id: string }) => row.id === message.id)).toHaveProperty('archivedAt');
});

test('department duties have one transactional claim winner', async () => {
  const [reception, first, second] = await Promise.all([login(staff), login(actor), login({ ...actor, workerId: 'food-backup' })]);
  await write(reception, { kind: 'create', department: 'FNB', title: 'Inspect service counter', priority: 'Normal' });
  const task = (await read(first)).duties[0];
  const claim = { kind: 'status', id: task.id, version: task.updatedAt, status: 'Assigned' } as const;
  const results = await Promise.all([write(first, claim), write(second, claim)]);
  expect(results.map(result => result.status).sort()).toEqual([200, 409]);
  expect((await read(reception)).duties[0].worker).toMatch(/^food(?:-backup)?$/u);
});

test('speech priority and a durable lease prevent duplicate automatic announcements', async () => {
  const [reception, food] = await Promise.all([login(staff), login(actor)]);
  await write(reception, { kind: 'message', worker: 'food', text: 'Routine update', priority: 'Low', acknowledgement: false });
  await write(reception, { kind: 'message', worker: 'food', text: 'Urgent update', priority: 'Critical', acknowledgement: true });
  await write(food, { kind: 'preferences', enabled: true });
  const view = await read(food);
  const next = nextAnnouncement(view.notices, true, new Set())!;
  expect(next.text).toBe('Urgent update');
  const lease = (client: string) => write(food, { kind: 'notice', action: 'lease', ids: [next.id], client });
  expect((await lease('tab-one')).status).toBe(200);
  expect((await lease('tab-two')).status).toBe(409);
  await write(food, { kind: 'notice', action: 'announced', ids: [next.id], client: 'tab-two' });
  expect((await read(food)).notices.find((row: { id: string }) => row.id === next.id).announcedAt).toBeUndefined();
  await write(food, { kind: 'notice', action: 'announced', ids: [next.id], client: 'tab-one' });
  expect((await lease('tab-two')).status).toBe(409);
  expect(nextAnnouncement((await read(food)).notices, true, new Set())?.text).toBe('Routine update');
});

test('one recurring occurrence per worker and business date, including overnight rollover', () => {
  const doc = fresh();
  expect(apply(doc, actor, { kind: 'shift', action: 'start' }).message).toMatch(/13 open routine duties/u);
  expect(apply(doc, actor, { kind: 'shift', action: 'start' }).error).toMatch(/already active/u);
  apply(doc, other, { kind: 'shift', action: 'start' });
  reconcileWorkforce(doc, at);
  const food = workerSnapshot(doc, 'food', at);
  const linen = workerSnapshot(doc, 'linen', at);
  expect(food.duties).toHaveLength(13);
  expect(linen.duties).toHaveLength(13);
  expect(food.duties.some(row => row.title === 'Check towel inventory')).toBe(false);
  const afterMidnight = at + 10 * 60_000;
  reconcileWorkforce(doc, afterMidnight);
  reconcileWorkforce(doc, afterMidnight);
  const next = workerSnapshot(doc, 'food', afterMidnight);
  expect(next.date).toBe('2026-04-04');
  expect(next.shift?.date).toBe('2026-04-03');
  expect(next.duties).toHaveLength(26);
  expect(new Set(next.duties.map(row => row.id)).size).toBe(26);
  expect(history(doc, 'food', '2026-04-03', '2026-04-03', 0).metrics.routineAssigned).toBe(13);
  expect(businessDate(localDeadline('2026-04-04', '00:00', 'Asia/Kolkata'), 'Asia/Kolkata')).toBe('2026-04-04');
});

test('break state and unresolved handover are enforced with actual stored references', () => {
  const doc = fresh();
  apply(doc, actor, { kind: 'shift', action: 'start' });
  apply(doc, actor, { kind: 'shift', action: 'break' }, at + 1000);
  expect(doc.state.workerAvailability?.food).toBe('BUSY');
  expect(apply(doc, actor, { kind: 'shift', action: 'end' }, at + 2000).error).toMatch(/handover/u);
  apply(doc, actor, { kind: 'shift', action: 'resume' }, at + 4000);
  expect(doc.state.workerAvailability?.food).toBe('AVAILABLE');
  apply(doc, actor, { kind: 'shift', action: 'end', note: 'Review inventory checklist' }, at + 5000);
  const shift = Object.values(doc.workforce!.shifts)[0];
  expect(shift.handover?.references).toHaveLength(13);
  expect(shift.breaks[0].end).toBe(new Date(at + 4000).toISOString());
  expect(doc.state.workerAvailability?.food).toBe('OFFLINE');
  apply(doc, staff, { kind: 'review', target: 'handover', id: shift.id }, at + 6000);
  expect(shift.handover?.acknowledgedBy).toBe(staff.id);
});

test('mixed-order workforce notifications use original department records and deadline lifecycle', async () => {
  const doc = fresh();
  for (const who of [actor, other]) doc.sessions[who.id] = {
    actor: who, workerCredential: digest(password), expiresAt: at + 20_000_000, conversation: { receipts: [], turns: {} }, writes: {},
  };
  const createdAt = new Date(at).toISOString();
  doc.state.billing = { stays: { '104': { id: 'stay', room: '104' } }, attempts: {}, charges: {} };
  doc.state.orders.push({ id: 'parent', room: '104', stayId: 'stay', items: ['coffee', 'towel'], total: 0, phase: 'QUEUED',
    eta: '', createdAt, serviceParent: true, lines: [
      { itemId: 'coffee', quantity: 1, unitPaise: 0, name: 'Coffee' }, { itemId: 'towel', quantity: 2, unitPaise: 0, name: 'Towel' },
    ] });
  reconcileService(doc, at);
  reconcileWorkforce(doc, at);
  expect(workerSnapshot(doc, 'food', at).notices[0].text).toMatch(/1 × Coffee/u);
  expect(workerSnapshot(doc, 'food', at).notices[0].text).not.toMatch(/Towel/u);
  expect(workerSnapshot(doc, 'linen', at).notices[0].text).toMatch(/2 × Towel/u);
  const render = (row: Notice, language: 'hi-IN' | 'gu-IN') => renderWorkerNotice(row, language, AbortSignal.timeout(2000));
  const foodNotice = workerSnapshot(doc, 'food', at).notices[0];
  const linenNotice = workerSnapshot(doc, 'linen', at).notices[0];
  expect(await render(foodNotice, 'hi-IN')).toMatchObject({ locale: 'hi-IN', text: expect.stringMatching(/104.*1 × कॉफ़ी/u) });
  expect(await render(linenNotice, 'gu-IN')).toMatchObject({ locale: 'gu-IN', text: expect.stringMatching(/104.*2 × ટુવાલ/u) });
  expect(foodNotice.content?.items?.map(item => item.itemId)).toEqual(['coffee']);
  expect(linenNotice.content?.items?.map(item => item.itemId)).toEqual(['towel']);
  const food = doc.state.orders.find(order => order.serviceTask?.department === 'FNB')!;
  const due = Date.parse(food.serviceTask!.dueAt);
  const warn = at + (due - at) * 0.8;
  reconcileService(doc, warn);
  reconcileWorkforce(doc, warn);
  expect(workerSnapshot(doc, 'food', warn).notices.some(row => row.text.includes('approaching'))).toBe(true);
  reconcileService(doc, due);
  reconcileWorkforce(doc, due);
  reconcileWorkforce(doc, due);
  expect(workerSnapshot(doc, 'food', due).notices.filter(row => row.text.includes('overdue'))).toHaveLength(1);
  expect(doc.state.escalations.filter(row => row.serviceAlert?.taskId === food.id)).toHaveLength(2);
  const overdue = workerSnapshot(doc, 'food', due).notices.find(row => row.content?.event === 'overdue')!;
  expect(await render(overdue, 'hi-IN')).toMatchObject({ locale: 'hi-IN', text: expect.stringContaining('104') });
  const foodAtDeadline = doc.state.orders.find(order => order.id === food.id)!;
  foodAtDeadline.collected = true;
  reconcileService(doc, due + 1000);
  reconcileWorkforce(doc, due + 1000);
  expect(workerSnapshot(doc, 'food', due + 1000).notices.filter(row => row.text.includes('overdue'))[0].resolvedAt).toBeDefined();
  expect(doc.state.orders[0].collected).toBe(false);
  expect(history(doc, 'food', '2026-04-04', '2026-04-04', 0).metrics.onTime).toBe(0);
});

test('Assistant shares the duty service and safely clarifies ambiguous mutations', async () => {
  const food = await login(actor);
  const turn = async (transcript: string, turnId = crypto.randomUUID(), locale = 'en-IN') => {
    const response = await pal(request({ op: 'turn', turn: { turnId, locale, transcript } }, food, 'http://localhost:3000/api/pal'));
    expect(response.status).toBe(200);
    return (await response.json()).result;
  };
  const id = crypto.randomUUID();
  await turn('Add a task to check beverage inventory.', id);
  await turn('Add a task to check beverage inventory.', id);
  await turn('Add a task to check towel inventory.');
  expect((await read(food)).duties).toHaveLength(2);
  expect((await turn('Mark inventory as completed.')).status).toBe('missing');
  expect((await read(food)).duties.every((row: { status: string }) => row.status === 'Assigned')).toBe(true);
  expect((await turn('Option 1.')).status).toBe('completed');
  expect((await turn('आज के tasks', crypto.randomUUID(), 'hi-IN')).spoken).toMatch(/1 open tasks/u);
  expect((await turn('આજે મારે શું કરવું છે', crypto.randomUUID(), 'gu-IN')).spoken).toMatch(/1 open tasks/u);
  expect((await turn('आज मला काय करायचे आहे', crypto.randomUUID(), 'mr-IN')).spoken).toMatch(/1 open tasks/u);
  expect((await turn('Remind me at 5 PM to clean the counter.')).status).toBe('completed');
  expect((await read(food)).duties.find((row: { title: string }) => row.title === 'clean the counter').remindAt).toBeTruthy();
});

test('recommendation excludes a blocked request and does not fabricate history metrics', () => {
  const doc = fresh();
  apply(doc, actor, { kind: 'create', title: 'Inspect pickup station', priority: 'Normal' });
  const view = workerSnapshot(doc, 'food', at);
  const next = recommend([{ id: 'order', type: 'order', room: '104', createdAt: new Date(at).toISOString(),
    status: 'Claimed', claimedBy: 'food', items: [], hasRoute: true, paymentPending: false, issue: 'missing-items' }],
  view.duties, 'food', 'AVAILABLE', at);
  expect(next?.title).toBe('Inspect pickup station');
  expect(history(doc, 'linen', '2026-04-03', '2026-04-03', 0).metrics).toMatchObject({ assigned: 0, onTime: null, preparation: null });
});

test('records can be reopened from the same SQLite database after another connection', async () => {
  const path = process.env.PAL_DB_PATH!;
  const food = await login(actor);
  await write(food, { kind: 'shift', action: 'start' });
  await write(food, { kind: 'create', title: 'Check working thermometers', priority: 'High' });
  vi.stubEnv('PAL_DB_PATH', join(mkdtempSync(join(tmpdir(), 'mehmaan-reopen-')), 'hotel.sqlite'));
  await withDatabase(() => undefined);
  vi.stubEnv('PAL_DB_PATH', path);
  expect(await read(food)).toMatchObject({ shift: { worker: 'food' }, duties: expect.arrayContaining([
    expect.objectContaining({ title: 'Check working thermometers' }),
  ]), notices: expect.arrayContaining([expect.objectContaining({ category: 'Shift' })]) });
});

test('timed routine reminders deduplicate, respect cooldown and resolve on completion', () => {
  const doc = fresh();
  const dueAt = new Date(at + 10_000).toISOString();
  const action = { kind: 'create', title: 'Clean preparation counter', priority: 'Normal', dueAt, remindAt: dueAt } as const;
  apply(doc, actor, action);
  reconcileWorkforce(doc, at + 5_000);
  expect(workerSnapshot(doc, 'food', at + 5_000).notices.filter(row => !row.resolvedAt).map(row => row.text))
    .toEqual(['Clean preparation counter is due shortly.']);
  reconcileWorkforce(doc, at + 10_000);
  reconcileWorkforce(doc, at + 20_000);
  expect(workerSnapshot(doc, 'food', at + 20_000).notices.filter(row => !row.resolvedAt)).toHaveLength(2);
  reconcileWorkforce(doc, at + 910_000);
  const view = workerSnapshot(doc, 'food', at + 910_000);
  expect(view.notices.filter(row => row.text.includes('overdue'))).toHaveLength(2);
  expect(view.notices.filter(row => row.text.includes('overdue') && !row.resolvedAt)).toHaveLength(1);
  const duty = view.duties[0];
  expect(duty.status).toBe('Assigned');
  apply(doc, actor, { kind: 'status', id: duty.id, version: duty.updatedAt, status: 'Completed' }, at + 911_000);
  reconcileWorkforce(doc, at + 912_000);
  expect(workerSnapshot(doc, 'food', at + 912_000).notices.every(row => row.resolvedAt)).toBe(true);
});

test('template updates change future occurrences without rewriting finished duties', () => {
  const doc = fresh();
  apply(doc, actor, { kind: 'shift', action: 'start' });
  const view = workerSnapshot(doc, 'food', at);
  const original = view.duties.find(row => row.title === 'Check food inventory')!;
  apply(doc, actor, { kind: 'status', id: original.id, version: original.updatedAt, status: 'Completed' }, at + 1000);
  const template = doc.workforce!.templates[original.template!];
  apply(doc, staff, { kind: 'template', ...template, title: 'Check kitchen inventory', dueTime: '16:00' }, at + 2000);
  const tomorrow = at + 20 * 60_000;
  reconcileWorkforce(doc, tomorrow);
  expect(doc.workforce!.duties[original.id]).toMatchObject({ title: 'Check food inventory', status: 'Completed' });
  expect(workerSnapshot(doc, 'food', tomorrow).duties.find(row => row.title === 'Check kitchen inventory')?.dueAt)
    .toBe('2026-04-04T10:30:00.000Z');
});

test('calendar reads are worker-scoped, real, ordered, and future previews do not write duties', async () => {
  const [food, linen, reception] = await Promise.all([login(actor), login(other), login(staff)]);
  await write(food, { kind: 'shift', action: 'start' });
  await write(food, { kind: 'create', title: 'Food-only audit', priority: 'Normal' });
  const today = businessDate(Date.now(), 'Asia/Kolkata');
  const readCalendar = async (session: string, date = today, who = 'food') =>
    (await GET(request(undefined, session, endpoint + '?calendar=1&date=' + date + '&worker=' + who))).json();
  const current = await readCalendar(food);
  expect(current.calendar.date).toBe(today);
  expect(current.calendar.days[today]).toMatchObject({ pending: 14, shifts: 1 });
  expect(current.calendar.activity.map((event: { at: string }) => event.at)).toEqual(
    current.calendar.activity.map((event: { at: string }) => event.at).sort().reverse());
  const preview = await readCalendar(food, '2040-12-01');
  expect(preview.calendar.summary.scheduled).toBe(13);
  expect(preview.calendar.work.map((row: { title: string }) => row.title)).toContain('Check beverage stock');
  expect((await readCalendar(linen)).calendar.work).toEqual([]);
  expect((await readCalendar(linen, '2040-12-01')).calendar.work.map((row: { title: string }) => row.title)).toContain('Check towel inventory');
  expect((await read(food)).duties).toHaveLength(14);
  expect((await GET(request(undefined, reception, endpoint + '?calendar=1'))).status).toBe(403);
});

test('notification preferences are explicit, account-scoped and read at playback', async () => {
  const [food, linen, reception] = await Promise.all([login(actor), login(other), login(staff)]);
  expect((await read(food)).preferences).toMatchObject({ language: 'en-IN', languageConfigured: false, translatedText: true });
  await write(food, { kind: 'preferences', enabled: true });
  expect((await read(food)).preferences.languageConfigured).toBe(false);
  expect((await write(reception, { kind: 'preferences', language: 'hi-IN' })).status).toBe(409);
  expect((await POST(request({ requestId: crypto.randomUUID(), action: { kind: 'preferences', language: 'zz-ZZ' } }, food))).status).toBe(400);
  await write(food, { kind: 'preferences', language: 'hi-IN', enabled: true, translatedText: false });
  await write(linen, { kind: 'preferences', language: 'gu-IN', enabled: false });
  const anotherSession = await login(actor);
  expect((await read(anotherSession)).preferences).toMatchObject({ language: 'hi-IN', languageConfigured: true,
    translatedText: false, updatedAt: expect.any(String) });
  expect((await read(linen)).preferences).toMatchObject({ language: 'gu-IN', enabled: false });
  const notice = await withDatabase(doc => {
    doc.state.orders.push({ id: 'retired-food-task', room: '104', items: [], total: 0, phase: 'CANCELLED', eta: '',
      createdAt: new Date(at).toISOString(), serviceTask: { department: 'FNB', parentId: 'parent',
        dueAt: new Date(at).toISOString(), acceptanceDueAt: new Date(at).toISOString() } });
    const row: Notice = { id: 'food:robot-ready', source: 'retired-food-task', worker: actor.workerId, category: 'Robot', priority: 'High',
      text: 'Robot is ready for Room 104.', createdAt: new Date().toISOString(),
      content: { event: 'ready', room: '104', robot: 'robot_2' } };
    doc.workforce!.notices[row.id] = row;
    return row;
  });
  const query = async (cookie: string, params: Record<string, string>) =>
    GET(request(undefined, cookie, endpoint + '?' + new URLSearchParams(params)));
  expect((await query(linen, { speech: notice.id })).status).toBe(404);
  expect(await (await query(food, { localize: notice.id })).json()).toMatchObject({
    entries: [{ id: notice.id, presentation: { locale: 'en-IN', text: notice.text } }],
  });
  expect((await write(food, { kind: 'notice', action: 'lease', ids: [notice.id], client: 'tab' })).status).toBe(200);
  expect(await (await query(food, { speech: notice.id, client: 'tab' })).json()).toMatchObject({ locale: 'hi-IN' });
  await write(anotherSession, { kind: 'preferences', language: 'gu-IN', translatedText: true });
  expect(await (await query(food, { speech: notice.id, client: 'tab' })).json()).toMatchObject({
    locale: 'gu-IN', text: expect.stringMatching(/104.*robot_2/u),
  });
  expect(await (await query(food, { localize: notice.id })).json()).toMatchObject({
    entries: [{ id: notice.id, presentation: { locale: 'gu-IN' } }],
  });
  await write(food, { kind: 'preferences', enabled: false });
  expect((await query(food, { speech: notice.id, client: 'tab' })).status).toBe(409);
  expect((await read(food)).notices).toHaveLength(1);
  vi.stubEnv('PAL_WORKER_DEPARTMENTS', 'food=HOUSEKEEPING,linen=HOUSEKEEPING');
  expect((await read(food)).notices).toEqual([]);
  expect((await query(food, { speech: notice.id })).status).toBe(404);
});

test('legacy preferences and notices remain readable without translation or schema changes', async () => {
  const food = await login(actor);
  await withDatabase(doc => {
    const worker = doc.workforce!.preferences.food = { ...workerSnapshot(doc, 'food').preferences, language: 'mr-IN', enabled: true };
    Reflect.deleteProperty(worker, 'languageConfigured');
    Reflect.deleteProperty(worker, 'translatedText');
  });
  expect((await read(food)).preferences).toMatchObject({ language: 'mr-IN', enabled: true,
    languageConfigured: true, translatedText: true });
  const original: Notice = { id: 'legacy', worker: actor.workerId, category: 'Reception', priority: 'High',
    text: 'Collect 3 trays from room 104.', createdAt: new Date().toISOString() };
  expect(await renderWorkerNotice(original, 'gu-IN', AbortSignal.timeout(2000))).toMatchObject({ locale: 'en-IN', text: original.text });
});

test.each([
  ['cancelled', 'रद्द', 'રદ'],
  ['arrived', 'पहुँच', 'પહોંચી'],
  ['ready', 'इंतज़ार', 'રાહ'],
  ['overdue', 'समय सीमा', 'સમયમર્યાદા'],
])('%s renders locally with canonical room and robot identifiers', async (event, hindi, gujarati) => {
  const row: Notice = { id: 'status', worker: actor.workerId, category: 'Robot', priority: 'High',
    text: 'Status for Room 104 and robot_2.', createdAt: new Date(at).toISOString(),
    content: { event, room: '104', robot: 'robot_2' } };
  for (const [locale, phrase] of [['hi-IN', hindi], ['gu-IN', gujarati]] as const) {
    const presentation = await renderWorkerNotice(row, locale, AbortSignal.timeout(2000));
    expect(presentation.locale).toBe(locale);
    expect(presentation.text).toContain(phrase);
    expect(presentation.text).toMatch(/104.*robot_2/u);
  }
});

test('free-form translation restores anchored values and rejects added numbers', async () => {
  vi.stubEnv('SARVAM_API_KEY', 'isolated-mock-key');
  const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const input = JSON.parse(String(init?.body)).input as string;
    const anchors = input.match(/ZXQ\d+QXZ/gu) ?? [];
    return Response.json({ translated_text: 'कमरे में ट्रे भेजें ' + anchors.join(' ') });
  });
  const row: Notice = { id: 'instruction', worker: actor.workerId, category: 'Reception', priority: 'Normal',
    text: 'Send 2 trays to room 104.', createdAt: new Date(at).toISOString(),
    content: { event: 'reception', detail: 'Send 2 trays to room 104.' } };
  try {
    expect(await renderWorkerNotice(row, 'hi-IN', AbortSignal.timeout(2000))).toMatchObject({
      locale: 'hi-IN', text: expect.stringContaining('2 104'),
    });
    provider.mockResolvedValueOnce(Response.json({ translated_text: 'कमरे में ZXQ0QXZ ZXQ1QXZ 107' }));
    expect(await renderWorkerNotice(row, 'hi-IN', AbortSignal.timeout(2000))).toMatchObject({ locale: 'en-IN', text: row.text });
  } finally { provider.mockRestore(); }
});
