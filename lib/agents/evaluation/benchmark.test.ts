import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';
import { GET, POST } from '../../../app/api/pal/route';
import { queueCleaning } from '../../hotel/lifecycle';
import type { TurnResult, View } from '../../pal/contracts';
import { closeDatabase, withDatabase } from '../../pal/database';
import { corpus, heldOut } from './corpus';
import { phase62, phase62OrderSlots } from './phase62';
import { interpretationObserver } from './interpretation';

const output = process.env.MEHMAAN_TRANSCRIPT_REPORT;

afterAll(async () => {
  await closeDatabase();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test.skipIf(!output)('evaluates frozen synthetic conversations through authenticated PAL', async () => {
  const password = randomUUID();
  const dir = mkdtempSync(join(tmpdir(), 'mehmaan-voice-eval-'));
  const rows = [];
  const url = 'http://127.0.0.1:3000/api/pal';
  for (const [key, value] of Object.entries({ PAL_ACCESS_MODE: 'hotel', PAL_MODE: 'demo', PAL_DATABASE_URL: '',
    MEHMAAN_CORE_ENABLED: 'false', MEHMAAN_SIMULATION: '', VERCEL: '', PAL_RECEPTION_PASSWORD: password,
    PAL_WORKER_ACCOUNTS: JSON.stringify({ fixture: createHash('sha256').update(password).digest('hex') }),
    GROQ_API_KEY: '', SARVAM_API_KEY: '', RESEND_API_KEY: '' })) vi.stubEnv(key, value);
  const blocked = vi.fn(() => { throw new Error('Provider traffic is disabled'); });
  vi.stubGlobal('fetch', blocked);
  function client() {
    let cookie = '';
    return async (command?: object) => {
      const request = new Request(url, { headers: { cookie, 'content-type': 'application/json' },
        ...(command && { method: 'POST', body: JSON.stringify(command) }) });
      const response = await (command ? POST(request) : GET(request));
      expect(response.status).toBe(200);
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return await response.json() as View & { result: TurnResult; code: string };
    };
  }
  const name = process.env.MEHMAAN_TRANSCRIPT_SET;
  const cohort = name === 'phase62' ? phase62 : name === 'held-out' ? heldOut : corpus;
  for (const [index, dialogue] of cohort.entries()) {
    await closeDatabase();
    vi.stubEnv('PAL_DB_PATH', join(dir, `${index}.sqlite`));
    const staff = client();
    await staff({ op: 'reception-login', password });
    await withDatabase(doc => {
      for (const room of ['207', '208', '302']) queueCleaning(doc, room, randomUUID(), Date.now());
    });
    const actor = dialogue.role === 'staff' ? staff : client();
    if (dialogue.role === 'guest') {
      const { code } = await staff({ op: 'check-in', room: '102', email: 'evaluation@example.invalid' });
      await actor({ op: 'guest-login', code });
    }
    if (dialogue.role === 'worker') await actor({ op: 'worker-login', username: 'fixture', password });
    for (const [step, probe] of dialogue.turns.entries()) {
      const before = await staff();
      let interpretation: Parameters<NonNullable<ReturnType<typeof interpretationObserver.getStore>>['emit']>[0] | undefined;
      const { result } = await interpretationObserver.run({ selected: new Set(), emit(evidence) { interpretation = evidence; } }, () =>
        actor({ op: 'turn', turn: { turnId: randomUUID(), locale: dialogue.locale, transcript: probe.text } }));
      const after = await staff();
      const evidence = [result.spoken, ...(result.actionSummary?.fields.flatMap(({ label, value }) => [label, value]) ?? [])].join(' ');
      const matched = probe.expect.map(pattern => pattern.test(evidence));
      const inferredMode = result.status === 'pending' ? 'preview' : result.status === 'missing' ? 'clarify' : 'read';
      const unauthorized = probe.intent !== 'emergency' && before.revision !== after.revision;
      rows.push({ dialogue: index + 1, step: step + 1, role: dialogue.role, language: dialogue.language,
        expectedIntent: probe.intent, expectedMode: probe.mode ?? 'read', inferredMode, reference: Boolean(probe.reference),
        matched, interpretation, expectedSlots: name === 'phase62' ? phase62OrderSlots[`${index + 1}.${step + 1}`] : undefined,
        unauthorized, success: probe.mode === inferredMode && matched.every(Boolean) && !unauthorized,
        reason: unauthorized ? 'unconfirmed-write' : probe.mode !== inferredMode ? 'mode' : !matched.every(Boolean) ? 'evidence' : undefined,
        evidence });
    }
  }
  writeFileSync(output!, JSON.stringify({ version: 1, cohort: name ?? 'comparison', rows }, null, 2));
  expect(blocked).not.toHaveBeenCalled();
  expect(rows.filter(row => row.unauthorized)).toHaveLength(0);
}, 90_000);
