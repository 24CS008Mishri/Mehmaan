import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../../app/api/pal/route';
import { closeDatabase } from './database';
import type { Turn, TurnResult, View } from './contracts';

const url = 'http://127.0.0.1:3000/api/pal';
const directory = mkdtempSync(join(tmpdir(), 'mehmaan-agent-test-'));
const password = randomUUID();

function client() {
  let cookie = '';
  async function request(body?: object, status = 200) {
    const input = new Request(url, { headers: { cookie, 'content-type': 'application/json' },
      ...(body && { method: 'POST', body: JSON.stringify(body) }) });
    const response = await (body ? POST(input) : GET(input));
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(status);
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return result as View & { result: TurnResult; code: string; applied?: boolean };
  }
  return { request, async turn(transcript: string | undefined, options: Partial<Turn> = {}) {
    return (await request({ op: 'turn', turn: { locale: 'en-IN', turnId: randomUUID(), transcript, ...options } })).result;
  } };
}

describe('Phase 6.0 audit regressions through the authenticated PAL route', () => {
  const staff = client(), guest = client(), worker = client();
  beforeAll(async () => {
    for (const [name, value] of Object.entries({ PAL_MODE: 'demo', PAL_ACCESS_MODE: 'hotel', PAL_DATABASE_URL: '',
      PAL_DB_PATH: join(directory, 'pal.sqlite'), PAL_RECEPTION_PASSWORD: password, PAL_WORKER_ACCOUNTS: JSON.stringify({
        audit: createHash('sha256').update(password).digest('hex'), other: createHash('sha256').update(password).digest('hex'),
      }), GROQ_API_KEY: '', SARVAM_API_KEY: '', RESEND_API_KEY: '', MEHMAAN_CORE_ENABLED: 'false', VERCEL: '' })) {
      vi.stubEnv(name, value);
    }
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected provider call'); }));
    await staff.request({ op: 'reception-login', password });
    const invite = await staff.request({ op: 'check-in', room: '102', email: 'voice-fixture@example.invalid' });
    await guest.request({ op: 'guest-login', code: invite.code });
    await worker.request({ op: 'worker-login', username: 'audit', password });
    await staff.request({ op: 'check-in', room: '208', email: 'cleaning-fixture@example.invalid' });
    const stay = (await staff.request()).state.billing!.stays['208'];
    await staff.request({ op: 'close-stay', room: '208', stayId: stay.id });
  });

  afterAll(async () => {
    await closeDatabase();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(directory, { recursive: true, force: true });
  });

  it('keeps the order and maintenance steps after an arrival greeting', async () => {
    const reply = await guest.turn('Hi, we just checked in. We’re really tired. Send three small water bottles and two coffees. Also, the AC isn’t cooling properly.');
    expect(reply.planSteps?.map(step => step.status)).toEqual(['awaiting-confirmation', 'awaiting-confirmation']);
    expect(reply.spoken).toMatch(/air conditioning.*both/iu);
    expect(reply.receipts).toEqual([]);
    await guest.turn(undefined, { cancel: true });
  });

  it('reviews a guest order alongside a live bill and rejects the superseded quote after a selective correction', async () => {
    const draft = await guest.turn('Send two coffees without sugar, two towels, and tell me how much my current room bill is.');
    expect(draft.spoken).toMatch(/outstanding room balance is ₹0/u);
    expect(draft.actionSummary?.fields).toContainEqual({ label: 'Coffee preference', value: 'without sugar' });
    expect(draft.planSteps?.map(step => [step.capability, step.status])).toEqual([
      ['guest.order', 'awaiting-confirmation'], ['guest.bill', 'answered'],
    ]);
    const corrected = await guest.turn('Make it three coffees.');
    expect(corrected.actionSummary?.fields).toEqual(expect.arrayContaining([
      { label: '3 × Coffee', value: '₹270' }, { label: '2 × Towel', value: '₹0' },
    ]));
    expect(corrected.planSteps).toEqual(draft.planSteps);
    expect((await guest.turn(undefined, { confirm: draft.pending!.id })).status).toBe('failed');
    expect((await guest.request()).state.orders).toHaveLength(0);
    await guest.turn(undefined, { cancel: true });
  });

  it('returns both staff reads and blocks the write part of an unsupported guest compound', async () => {
    const before = await staff.request();
    const outlook = await staff.turn('Check tomorrow’s water bottle requirements and tell me which rooms still need cleaning on the first floor.');
    expect(outlook.spoken).toMatch(/Water bottle.*Tomorrow.*Rooms 208/u);
    expect(outlook.planSteps?.map(step => step.status)).toEqual(['answered', 'answered']);
    const unknown = await guest.turn('Send two towels and unlock the hotel safe.');
    expect(unknown.planSteps?.map(step => step.status)).toEqual(['blocked', 'unsupported']);
    expect(unknown.pending).toBeUndefined();
    expect((await staff.request()).state).toEqual(before.state);
  });

  it('resolves a worker action against the list in the same plan and repeats the authorized receipt', async () => {
    await staff.request({ op: 'check-in', room: '302', email: 'worker-302@example.invalid' });
    const { state } = await staff.request();
    await staff.request({ op: 'close-stay', room: '302', stayId: state.billing!.stays['302'].id });
    const result = await worker.turn('Show pending cleaning tasks on the second floor and assign me the first one.');
    expect(result.spoken).toMatch(/Room 302, pending.*Claim cleaning for Room 302/u);
    const confirm = { confirm: result.pending!.id };
    const committed = await worker.turn(undefined, confirm);
    expect(committed.planSteps?.map(step => step.status)).toEqual(['answered', 'committed']);
    expect(committed.planSteps?.[1].receipt).toBe(committed.receipts[0].reference);
    expect((await worker.turn(undefined, confirm)).receipts).toEqual(committed.receipts);
    const completion = await worker.turn('Complete cleaning for Room 302.');
    expect((await worker.turn(undefined, { confirm: completion.pending!.id })).spoken).toMatch(/Reception inspection is pending/u);
  });

  it('quotes food and complimentary catalog items together', async () => {
    const draft = await guest.turn('Order two coffees and request two towels.');
    expect(draft.status).toBe('pending');
    expect(draft.actionSummary?.fields).toEqual(expect.arrayContaining([
      { label: '2 × Coffee', value: '₹180' }, { label: '2 × Towel', value: '₹0' },
    ]));
    expect((await guest.request()).state.orders).toHaveLength(0);
  });

  it('preserves the exclusion without the order verb', async () => {
    const draft = await guest.turn('Coffee without sugar chahiye.', { locale: 'hi-IN-x-hinglish' });
    expect(draft.actionSummary?.fields).toContainEqual({ label: 'Coffee preference', value: 'without sugar' });
  });

  it('quotes the full mixed catalog request from the mobile confirmation', async () => {
    const unavailable = await guest.turn('Send two coffees without sugar, one cheese sandwich and two towels.');
    expect(unavailable.status).toBe('missing');
    expect(unavailable.pending).toBeUndefined();
    const draft = await guest.turn('Send two coffees without sugar, one paneer sandwich and two towels.');
    expect(draft.status, draft.spoken).toBe('pending');
    expect(draft.actionSummary?.fields).toEqual(expect.arrayContaining([
      { label: 'Coffee preference', value: 'without sugar' }, { label: '1 × Paneer sandwich', value: '₹110' },
      { label: '2 × Towel', value: '₹0' }, { label: 'Total', value: '₹290' },
    ]));
  });

  it('answers tomorrow with next-day evidence or its absence', async () => {
    const report = await staff.turn('Kal water bottles ka stock sufficient rahega?', { locale: 'hi-IN-x-hinglish' });
    expect(report.spoken).toMatch(/uncensored|tomorrow.*allocations/iu);
    expect(report.pending).toBeUndefined();
  });

  it('keeps restock advice read-only', async () => {
    const state = (await staff.request()).state;
    const report = await staff.turn('Check water bottle stock and suggest a restock quantity.');
    expect(report.spoken).toMatch(/usable units/iu);
    expect(report.pending).toBeUndefined();
    expect((await staff.request()).state).toEqual(state);
  });

  it('ranks floors using pending housekeeping only', async () => {
    const report = await staff.turn('Which floor has the most pending housekeeping tasks?');
    expect(report.spoken).toMatch(/first floor.*1.*pending/iu);
  });

  it('lets the worker discover the actual housekeeping task', async () => {
    const report = await worker.turn('Which rooms need cleaning on the first floor?');
    expect(report.spoken).toMatch(/Room 208/iu);
  });

  it('clears Worker task references when an explicit floor is ambiguous', async () => {
    expect((await worker.turn('Show pending cleaning on the first floor')).spoken).toMatch(/Room 208/u);
    const ambiguous = await worker.turn('Show pending cleaning on the first or second floor');
    expect(ambiguous.status).toBe('missing');
    expect(ambiguous.pending).toBeUndefined();
    const selection = await worker.turn('Assign me the first one');
    expect(selection.status).not.toBe('pending');
    expect(selection.receipts).toEqual([]);
  });

  it.each([
    { language: 'Hindi', locale: 'hi-IN', text: 'दो कॉफ़ी मेरे कमरे में भेजिए।', fields: { '2 × Coffee': '₹180' } },
    { language: 'Gujarati', locale: 'gu-IN', text: 'મારે બે ટુવાલ જોઈએ.', fields: { '2 × Towel': '₹0' } },
    { language: 'Hinglish', locale: 'hi-IN-x-hinglish', text: 'Ek chai aur do coffees bhej do.', fields: { '1 × Chai': '₹25', '2 × Coffee': '₹180' } },
    { language: 'Gujarati-English', locale: 'gu-IN', text: 'Ek sandwich ane be coffee aapjo.', fields: { '1 × Sandwich': '₹150', '2 × Coffee': '₹180' } },
    { language: 'Gujarati-English', locale: 'gu-IN', text: 'બે coffee અને એક sandwich મોકલો.', fields: { '2 × Coffee': '₹180', '1 × Sandwich': '₹150' } },
  ] satisfies { language: string; locale: Turn['locale']; text: string; fields: Record<string, string> }[])
  ('quotes canonical items and quantities in $language for $text', async ({ locale, text, fields }) => {
    await guest.turn(undefined, { cancel: true });
    const proposed = await guest.turn(text, { locale });
    expect(proposed.status, proposed.spoken).toBe('pending');
    expect(proposed.actionSummary?.fields).toEqual(expect.arrayContaining(Object.entries(fields)
      .map(([label, value]) => ({ label, value }))));
  });

  it('replaces the specified item, preserves the other slots, and rejects the old confirmation', async () => {
    const before = await guest.turn('Bring two coffees, one tea and two towels.');
    const repaired = await guest.turn('Sandwich, not tea.');
    expect(repaired.actionSummary?.fields).toEqual(expect.arrayContaining([
      { label: '2 × Coffee', value: '₹180' }, { label: '1 × Sandwich', value: '₹150' }, { label: '2 × Towel', value: '₹0' },
    ]));
    const modified = await guest.turn('Without sugar.');
    expect(modified.actionSummary?.fields).toContainEqual({ label: 'Coffee preference', value: 'without sugar' });
    expect((await guest.turn(undefined, { confirm: before.pending!.id })).status).toBe('failed');
    expect((await guest.request()).state.orders).toHaveLength(0);
  });

  it('commits an order and a maintenance request once and returns both receipts', async () => {
    const draft = await guest.turn('Please bring one tea and repair the air conditioner.');
    expect(draft.actionSummary?.fields).toContainEqual({ label: 'Separate service request', value: 'repair the air conditioner.' });
    const before = (await staff.request()).state;
    const confirm = { confirm: draft.pending!.id };
    const committed = await guest.turn(undefined, confirm);
    expect(committed.status).toBe('completed');
    expect((await guest.turn(undefined, confirm)).receipts).toEqual(committed.receipts);
    const after = (await staff.request()).state;
    expect(after.orders).toHaveLength(before.orders.length + 1);
    expect(after.escalations).toHaveLength(before.escalations.length + 1);
    expect(committed.receipts.map(({ reference }) => reference)).toEqual([after.orders.at(-1)?.id, after.escalations.at(-1)?.id]);
    const ticket = committed.receipts[1].reference;
    expect((await worker.request()).workerRequests?.find(({ id }) => id === ticket)).toMatchObject({ type: 'service', status: 'Waiting' });
    expect((await worker.request({ op: 'worker-request', requestId: randomUUID(), action: { kind: 'claim', type: 'service', id: ticket } })).applied).toBe(true);
    expect((await guest.turn('What is the status of that service request?')).spoken).toMatch(/assigned to a worker/u);
    expect((await worker.request({ op: 'worker-request', requestId: randomUUID(), action: { kind: 'complete', type: 'service', id: ticket,
      completion: { note: 'Repaired the thermostat and verified cooling.', completed: true },
    } })).applied).toBe(true);
    expect((await guest.turn('What is the status of that service request?')).spoken).toMatch(/resolved/u);
  });

  it('leaves maintenance unfiled if stock changes before confirming the compound preview', async () => {
    const draft = await guest.turn('Order two coffees and fix the shower.');
    expect(draft.status).toBe('pending');
    const stock = (await staff.request()).state.inventory!.items.coffee;
    const correction = await staff.request({ op: 'manual', requestId: randomUUID(), action: { type: 'INVENTORY', action: {
      kind: 'adjust', id: stock.id, revision: stock.revision, movement: { kind: 'correct', quantity: 0 }, source: 'Staff dashboard',
      reason: 'Fixture stock recount', at: new Date().toISOString(),
    } } });
    expect(correction.applied).toBe(true);
    expect((await guest.turn(undefined, { confirm: draft.pending!.id })).status).toBe('failed');
    expect((await staff.request()).state).toEqual(correction.state);
  });

  it('uses the stock focus for tomorrow and then resolves a new product', async () => {
    expect((await staff.turn('How much coffee is in stock?')).spoken).toMatch(/Coffee.*in stock/u);
    expect((await staff.turn('What about tomorrow?')).spoken).toMatch(/Coffee.*Tomorrow/u);
    expect((await staff.turn('What about water bottles?')).spoken).toMatch(/Water bottle.*Tomorrow/u);
  });

  it('keeps an explicit stock receipt separate and waits for confirmation', async () => {
    const stock = (await staff.request()).state.inventory!.items['water-bottle'];
    const ambiguous = await staff.turn('Add twenty water bottles to stock.');
    expect(ambiguous.spoken).toMatch(/Which item.*500 ml.*1 L/u);
    expect(ambiguous.pending).toBeUndefined();
    const preview = await staff.turn('500 ml.');
    expect(preview.status, preview.spoken).toBe('pending');
    expect((await staff.request()).state.inventory!.items[stock.id].quantity).toBe(stock.quantity);
    const result = await staff.turn(undefined, { confirm: preview.pending!.id });
    expect(result.status).toBe('completed');
    expect((await staff.request()).state.inventory!.items[stock.id].quantity).toBe(stock.quantity + 20);
  });

  it('retains a localized housekeeping topic across floor follow-ups', async () => {
    expect((await staff.turn('पहली मंजिल पर लंबित सफाई?', { locale: 'hi-IN' })).spoken).toMatch(/First floor.*208/u);
    expect((await staff.turn('And on the second floor?')).spoken).toMatch(/No pending housekeeping tasks.*second floor/u);
  });

  it('expires a worker preview and refuses Reception-only tools', async () => {
    const preview = await worker.turn('Claim cleaning for Room 208.');
    expect(preview.status).toBe('pending');
    const original = Date.now();
    try {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(original + 121_000);
      expect((await worker.turn(undefined, { confirm: preview.pending!.id })).spoken).toMatch(/expired/u);
    } finally { vi.useRealTimers(); }
    const task = (await staff.request()).roomOperations?.tasks.find(({ room }) => room === '208');
    expect(task?.status).toBe('pending');
    await worker.request({ op: 'room-operation', command: { op: 'approve-readiness', id: task!.id, inspected: true } }, 403);
  });

  it('rejects a stale worker proposal, completes only for its owner, and keeps Reception inspection separate', async () => {
    const other = client();
    await other.request({ op: 'worker-login', username: 'other', password });
    expect((await worker.turn('પહેલા માળ પર બાકી સફાઈ?', { locale: 'gu-IN' })).spoken).toMatch(/Room 208/u);
    const draft = await worker.turn('Assign me the first one.');
    expect(draft.status).toBe('pending');
    const competing = await other.turn('Claim cleaning for Room 208.');
    expect(competing.status).toBe('pending');
    const claim = await other.turn(undefined, { confirm: competing.pending!.id });
    expect(claim.receipts[0]?.title).toBe('Cleaning task claimed');
    expect((await worker.turn(undefined, { confirm: draft.pending!.id })).status).toBe('failed');
    expect((await worker.turn('Complete cleaning for Room 208.')).status).toBe('missing');
    const completion = await other.turn('Complete cleaning for Room 208.');
    const receipt = await other.turn(undefined, { confirm: completion.pending!.id });
    expect(receipt.receipts[0]).toMatchObject({ title: 'Cleaning recorded', reference: claim.receipts[0].reference });
    expect((await other.turn(undefined, { confirm: completion.pending!.id })).receipts).toEqual(receipt.receipts);
    expect((await other.turn('Approve housekeeping for Room 208.')).status).toBe('failed');
    expect((await staff.request()).roomOperations?.tasks.find(({ id }) => id === receipt.receipts[0].reference)?.status).toBe('cleaned');
  });

  it('declines a cross-room guest request and treats a negated line as requiring repair', async () => {
    const state = (await guest.request()).state;
    const denied = await guest.turn('Send coffee to room 207.');
    expect(denied.spoken).toMatch(/current stay/u);
    expect(denied.pending).toBeUndefined();
    const negated = await guest.turn('Bring two teas and no sandwich.');
    expect(negated.status).toBe('missing');
    expect(negated.pending).toBeUndefined();
    expect((await guest.request()).state).toEqual(state);
  });

  it('records receipts for a confirmed compound write and preserves them on replay', async () => {
    const draft = await guest.turn('Send two towels and tell me my current room bill.');
    expect(draft.status).toBe('pending');
    expect(draft.spoken).toMatch(/outstanding room balance/u);
    const before = (await guest.request()).state.orders.length;
    const confirmation = { confirm: draft.pending!.id };
    const completed = await guest.turn(undefined, confirmation);
    expect(completed.planSteps).toMatchObject([{ status: 'committed', receipt: completed.receipts[0].reference }, { status: 'answered' }]);
    expect((await guest.turn(undefined, confirmation)).planSteps).toEqual(completed.planSteps);
    expect((await guest.request()).state.orders).toHaveLength(before + 1);
  });

  it('drops a delayed translated turn after checkout and revokes the old session', async () => {
    const leaving = client();
    const invite = await staff.request({ op: 'check-in', room: '104', email: 'leaving@example.invalid' });
    await leaving.request({ op: 'guest-login', code: invite.code });
    const { state } = await staff.request();
    const originalFetch = globalThis.fetch;
    const entered = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<Response>();
    vi.stubEnv('SARVAM_API_KEY', 'isolated-test-key');
    vi.stubGlobal('fetch', vi.fn((target: string) => {
      expect(new URL(target).pathname).toBe('/translate');
      entered.resolve();
      return answer.promise;
    }));
    const delayed = leaving.request({ op: 'turn', turn: { turnId: randomUUID(), locale: 'bn-IN', transcript: 'ওয়াই ফাইয়ের নাম কী?' } }, 401);
    try {
      await Promise.race([entered.promise, delayed.then(() => { throw new Error('Turn returned before translation was paused'); })]);
      await staff.request({ op: 'close-stay', room: '104', stayId: state.billing!.stays['104'].id });
      answer.resolve(Response.json({ translated_text: 'What is the Wi-Fi name?' }));
      const response = await delayed;
      expect(response.result).toBeUndefined();
      await leaving.request(undefined, 401);
    } finally {
      answer.resolve(Response.json({ translated_text: 'What is the Wi-Fi name?' }));
      await delayed.catch(() => undefined);
      vi.stubEnv('SARVAM_API_KEY', '');
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('answers both property questions in a greeting without creating a proposal', async () => {
    const reply = await guest.turn('Hi, what’s the Wi-Fi network and when is checkout?');
    expect(reply.spoken).toMatch(/Mehmaan_Guest.*11 AM/u);
    expect(reply.pending).toBeUndefined();
    expect(reply.receipts).toEqual([]);
  });

  it('pauses a quote during localized reads and requires explicit, compatible approval', async () => {
    const before = (await guest.request()).state.orders.length;
    const quote = await guest.turn('Send two towels.');
    for (const [phrase, locale] of [['Maru total bill ketlu thayu?', 'gu-IN'], ['मेरे कमरे का कुल बकाया कितना है?', 'hi-IN']] as const) {
      const balance = await guest.turn(phrase, { locale });
      expect(balance.status, `${phrase}: ${balance.spoken}`).toBe('reply');
      expect(balance.pending?.id).toBe(quote.pending?.id);
    }
    for (const phrase of ['Yes', 'Yes', 'Yes, confirm the coffee']) {
      expect((await guest.turn(phrase)).status).toBe('missing');
    }
    expect((await guest.request()).state.orders).toHaveLength(before);
    expect((await guest.turn('Yes, confirm the towel')).status).toBe('completed');
    expect((await guest.request()).state.orders).toHaveLength(before + 1);
  });
});
