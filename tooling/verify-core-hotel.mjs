import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { applyMigrations } from '../brain/migrate.mjs';

const target = new URL(process.env.CORE_TEST_POSTGRES_URL);
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.search, '');
target.pathname = '/postgres';
const admin = new pg.Client({ connectionString: target.href });
const name = 'mehmaan_core_phase1_' + randomBytes(8).toString('hex');
const domain = 'http://127.0.0.1:3052';
await admin.connect();
let created = false;
let server;
try {
  await admin.query(`CREATE DATABASE ${name}`);
  created = true;
  target.pathname = '/' + name;
  const db = new pg.Client({ connectionString: target.href });
  await db.connect();
  try {
    await applyMigrations(db);
    const password = randomBytes(32).toString('hex');
    const env = { ...process.env, PAL_DATABASE_URL: target.href, PAL_ACCESS_MODE: 'hotel',
      PAL_MODE: 'demo', PAL_RECEPTION_PASSWORD: password, MEHMAAN_CORE_ENABLED: 'true',
      PAL_WORKER_ACCOUNTS: JSON.stringify({ fixture: createHash('sha256').update(password).digest('hex') }),
      MEHMAAN_CORE_DEV_HOST: '127.0.0.1', MEHMAAN_SIMULATION: '', RESEND_API_KEY: '', SARVAM_API_KEY: '',
      GROQ_API_KEY: '', MEHMAAN_BLOCK_SPEECH_NETWORK: '1', NEXT_TELEMETRY_DISABLED: '1' };
    const start = () => {
      const child = spawn(process.execPath, ['--require', './tooling/block-pal-network.cjs', 'node_modules/next/dist/bin/next',
        'start', '-H', '127.0.0.1', '-p', '3052'], { env, stdio: 'ignore', windowsHide: true });
      return { child, done: once(child, 'close') };
    };
    const stop = async () => { server.child.kill(); await server.done; server = undefined; };
    const ready = async () => {
      for (let i = 0; i < 55; i++) {
        if (server.child.exitCode !== null) throw new Error('Hotel fixture failed to start');
        if ((await fetch(domain + '/api/status').catch(() => null))) return;
        await delay(200);
      }
      throw new Error('Hotel fixture did not respond');
    };
    const agent = () => {
      let cookie = '';
      return async (command) => {
        const response = await fetch(domain + '/api/pal', {
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          ...(command && { method: 'POST', body: JSON.stringify(command) }),
        });
        assert.equal(response.status, 200);
        cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
        return response.json();
      };
    };
    server = start();
    await ready();
    const reception = agent(), guest = agent(), worker = agent();
    await reception({ op: 'reception-login', password });
    const invite = await reception({ op: 'check-in', room: '102', email: 'fixture@example.com' });
    await guest({ op: 'guest-login', code: invite.code });
    const stock = await reception({ op: 'manual', requestId: randomUUID(), action: {
      type: 'INVENTORY', action: { kind: 'adjust', id: 'water-bottle', revision: 0,
        movement: { kind: 'receive', quantity: 8 }, at: new Date().toISOString(), source: 'Staff dashboard' },
    } });
    assert.equal(stock.applied, true);
    const turn = (input) => ({ op: 'turn', turn: { turnId: randomUUID(), locale: 'en-IN', ...input } });
    const quote = await guest(turn({ transcript: 'Two 500 ml water bottles and tell me how much my room bill is.' }));
    assert.equal(quote.result.status, 'pending');
    assert.match(quote.result.spoken, /outstanding room balance is ₹0/u);
    const confirm = turn({ confirm: quote.result.pending.id });
    const order = await guest(confirm);
    assert.equal(order.result.status, 'completed');
    assert.deepEqual((await guest(confirm)).result.planSteps, order.result.planSteps);
    assert.equal(order.result.planSteps[0].receipt, order.result.receipts[0].reference);
    await reception({ op: 'check-in', room: '208', email: 'cleaning-fixture@example.com' });
    const cleaningStay = (await reception()).state.billing.stays['208'];
    await reception({ op: 'close-stay', room: '208', stayId: cleaningStay.id });
    await worker({ op: 'worker-login', username: 'fixture', password });
    const forecast = await reception(turn({ transcript: 'Check tomorrow’s water bottle requirements and tell me which rooms still need cleaning on the first floor.' }));
    assert.match(forecast.result.spoken, /Tomorrow.s outlook is unavailable.*Rooms 208/u);
    const cleaningDraft = await worker(turn({ transcript: 'Show pending cleaning on the first floor and assign me the first one.' }));
    assert.match(cleaningDraft.result.spoken, /Room 208, pending/u);
    const claim = turn({ confirm: cleaningDraft.result.pending.id });
    const claimed = await worker(claim);
    assert.equal(claimed.result.receipts[0].title, 'Cleaning task claimed');
    assert.deepEqual((await worker(claim)).result.receipts, claimed.result.receipts);
    await stop();
    server = start();
    await ready();
    assert.equal((await guest()).state.orders.length, 1);
    assert.equal((await worker()).roomOperations.tasks.find(({ id }) => id === claimed.result.receipts[0].reference).status, 'claimed');
    const { rows } = await db.query(`
      SELECT e.source,e.event_type,e.redacted_payload FROM mehmaan_core.brain_events e
      JOIN mehmaan_core.brain_outbox USING(event_id)
      WHERE e.scope_kind='hotel' ORDER BY e.stream_position
    `);
    assert.equal(rows.filter(event => event.event_type === 'order.created').length, 1);
    assert.ok(rows.every(event => event.source === 'real'));
    assert.ok(rows.some(event => event.event_type === 'inventory.consumed' && event.redacted_payload.units === 2));
    assert.equal(rows.filter(event => event.event_type === 'housekeeping.claimed').length, 1);
    assert.equal(rows.filter(event => event.event_type === 'action.committed').length, 2);
    assert.equal(rows.filter(event => event.event_type === 'turn.response_generated').length, 5);
    assert.ok(rows.filter(event => ['turn.received', 'turn.response_generated', 'action.committed'].includes(event.event_type))
      .every(({ redacted_payload }) => Object.keys(redacted_payload).sort().join() === 'subsystem,units'));
    console.log('Verified guest and Worker receipts, read-only MAYA outlook, scoped redacted CORE activity, deduplication and restart persistence.');
    console.log(JSON.stringify({ order: order.result.receipts[0], housekeeping: claimed.result.receipts[0] }));
  } finally { await db.end(); }
} finally {
  if (server) { server.child.kill(); await server.done; }
  if (created) await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
  await admin.end();
}
