import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Pool } from 'pg';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, expect, it, vi, describe } from 'vitest';
import { closeDatabase, withDatabase } from '../lib/pal/database';
import { applyMigrations, readMigrations } from './migrate.mjs';
import { withScopedCoreTransaction } from './scoped-transaction';
import { migrateSqlite } from '../tooling/sqlite-import.mjs';

it('keeps SQLite readable and never falls back to it from unavailable PostgreSQL', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'mehmaan-core-'));
  try {
    const sqlite = join(temporary, 'pal.sqlite');
    vi.stubEnv('PAL_DB_PATH', sqlite);
    vi.stubEnv('PAL_ACCESS_MODE', 'demo');
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('PAL_DATABASE_URL', 'postgres://postgres@127.0.0.1:1/postgres');
    await expect(withDatabase(() => null, false)).rejects.toBeDefined();
    expect(existsSync(sqlite)).toBe(false);
    vi.stubEnv('PAL_DATABASE_URL', '');
    await withDatabase(record => { record.revision = 20; });
    expect(await withDatabase(record => record.revision, false)).toBe(20);
    await closeDatabase();
    expect(await withDatabase(record => record.revision, false)).toBe(20);
  } finally {
    await closeDatabase();
    vi.unstubAllEnvs();
    await rm(temporary, { recursive: true, force: true });
  }
});

const disposableUrl = process.env.CORE_TEST_POSTGRES_URL;
describe.runIf(Boolean(disposableUrl))('CORE on disposable PostgreSQL', () => {
  let admin: Client;
  let database: URL;
  let db: Client;
  let second: Client;
  let created = false;
  const suffix = randomUUID().replace(/-/g, '');
  const databaseName = `mehmaan_core_test_${suffix}`;
  const role = `core_test_${suffix}`;

  beforeAll(async () => {
    const target = new URL(disposableUrl!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || target.search) {
      throw new Error('CORE_TEST_POSTGRES_URL must point to disposable loopback PostgreSQL without URL options.');
    }
    target.pathname = '/postgres';
    admin = new Client({ connectionString: target.href, connectionTimeoutMillis: 4000 });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${databaseName}`);
    created = true;
    target.pathname = '/' + databaseName;
    database = target;
    db = new Client({ connectionString: target.href });
    second = new Client({ connectionString: target.href });
    await Promise.all([db.connect(), second.connect()]);
  });

  afterAll(async () => {
    await Promise.allSettled([db?.end(), second?.end()]);
    if (created) {
      await admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`);
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
    }
    await admin?.end();
  });

  it('serializes concurrent migrations and verifies schema and checksums', async () => {
    const applied = await Promise.all([applyMigrations(db), applyMigrations(second)]);
    const versions = (await readMigrations()).length;
    expect(applied.map(entry => entry.applied.length).sort()).toEqual([0, versions]);
    expect(await applyMigrations(db)).toEqual({ applied: [], previous: versions });
    const { rows } = await db.query(`
      SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE relnamespace = 'mehmaan_core'::regnamespace AND relkind = 'r' AND relname LIKE 'brain_%'
      ORDER BY relname
    `);
    expect(rows.map(row => row.relname)).toEqual([
      'brain_datasets', 'brain_evaluations', 'brain_events', 'brain_experiences', 'brain_feedback',
      'brain_governance_audit', 'brain_memories', 'brain_mission_metrics', 'brain_models',
      'brain_outbox', 'brain_predictions', 'brain_simulation_runs', 'brain_training_runs',
    ]);
    expect(rows.every(row => row.relrowsecurity && row.relforcerowsecurity)).toBe(true);
    const { rows: [entry] } = await db.query('SELECT checksum FROM mehmaan_core.schema_migrations WHERE version=1');
    await db.query("UPDATE mehmaan_core.schema_migrations SET checksum = repeat('0', 64) WHERE version=1");
    await expect(applyMigrations(second)).rejects.toThrow('migration history differs');
    await db.query('UPDATE mehmaan_core.schema_migrations SET checksum = $1 WHERE version=1', [entry.checksum]);
  });

  it('enforces training job leases, source isolation, and single running job per scope', async () => {
    const job = randomUUID();
    const worker = randomUUID();
    await db.query(`INSERT INTO mehmaan_core.training_jobs(job_id,scope_kind,scope_id,kind,request)
      VALUES($1,'demo','training-test','dataset','{}')`, [job]);
    await expect(db.query(`UPDATE mehmaan_core.training_jobs SET status='running' WHERE job_id=$1`, [job]))
      .rejects.toMatchObject({ code: '23514' });
    await db.query(`UPDATE mehmaan_core.training_jobs SET status='running',worker=$2,lease_until=now() WHERE job_id=$1`,
      [job, worker]);
    await expect(second.query(`INSERT INTO mehmaan_core.training_jobs(job_id,scope_kind,scope_id,kind,request,status,worker,lease_until)
      VALUES($1,'demo','training-test','dataset','{}','running',$2,now())`, [randomUUID(), worker]))
      .rejects.toMatchObject({ code: '23505' });
    await db.query('BEGIN');
    try {
      const scope = 'ab'.repeat(32);
      await db.query("SELECT set_config('mehmaan.scope_kind','demo',true),set_config('mehmaan.scope_id',$1,true)", [scope]);
      await db.query("SELECT mehmaan_core.publish_training_event('training.completed',$1,'test')", [job]);
      await expect(db.query(`SELECT source,redacted_payload FROM mehmaan_core.brain_events
        WHERE correlation_id=$1`, [job])).resolves.toMatchObject({ rows: [{ source: 'synthetic',
        redacted_payload: { subsystem: 'learning', units: 1 } }] });
    } finally { await db.query('ROLLBACK'); }
  });

  it('rejects duplicate events, cross-scope references, and provenance relabeling', async () => {
    const event = randomUUID();
    const insert = `INSERT INTO mehmaan_core.brain_events
      (event_id, scope_kind, scope_id, event_type, occurred_at, correlation_id, source, schema_version, redacted_payload, idempotency_key)
      VALUES ($1, $2, $3, 'test.fixture', now(), $1, $4, 1, '{}', 'fixture')`;
    await db.query(insert, [event, 'hotel', 'alpha', 'synthetic']);
    await expect(db.query(insert, [randomUUID(), 'hotel', 'alpha', 'synthetic'])).rejects.toMatchObject({ code: '23505' });
    await expect(db.query(insert, [randomUUID(), 'demo', 'alpha', 'real'])).rejects.toMatchObject({ code: '23514' });
    const experience = `INSERT INTO mehmaan_core.brain_experiences
      (experience_id, scope_kind, scope_id, source, source_event_id, learning_task, features, feature_schema_version)
      VALUES ($1, 'hotel', $2, $3, $4, 'intent', '{}', 1)`;
    await expect(db.query(experience, [randomUUID(), 'alpha', 'real', event])).rejects.toMatchObject({ code: '23503' });
    await expect(db.query(experience, [randomUUID(), 'beta', 'synthetic', event])).rejects.toMatchObject({ code: '23503' });
    await db.query(experience, [randomUUID(), 'alpha', 'synthetic', event]);
    await expect(db.query(`INSERT INTO mehmaan_core.brain_outbox (event_id, scope_kind, scope_id, source, status)
      VALUES ($1, 'hotel', 'alpha', 'synthetic', 'delivered')`, [event])).rejects.toMatchObject({ code: '23514' });

    await db.query(`CREATE ROLE ${role}; GRANT USAGE ON SCHEMA mehmaan_core TO ${role};
      GRANT SELECT, INSERT ON mehmaan_core.brain_events TO ${role}; SET ROLE ${role}`);
    try {
      expect((await db.query('SELECT event_id FROM mehmaan_core.brain_events')).rows).toEqual([]);
      await db.query("SELECT set_config('mehmaan.scope_kind', 'demo', false), set_config('mehmaan.scope_id', 'alpha', false)");
      expect((await db.query('SELECT event_id FROM mehmaan_core.brain_events')).rows).toEqual([]);
      await expect(db.query(insert, [randomUUID(), 'hotel', 'alpha', 'test'])).rejects.toMatchObject({ code: '42501' });
      await db.query("SELECT set_config('mehmaan.scope_kind', 'hotel', false)");
      expect((await db.query('SELECT event_id FROM mehmaan_core.brain_events')).rows).toEqual([{ event_id: event }]);
    } finally {
      await db.query('RESET ROLE; RESET mehmaan.scope_kind; RESET mehmaan.scope_id');
    }
  });

  it('enforces model version uniqueness and persists through a new database session', async () => {
    const dataset = randomUUID();
    const run = randomUUID();
    const model = randomUUID();
    await db.query(`INSERT INTO mehmaan_core.brain_datasets
      (dataset_id, version, scope_kind, scope_id, checksum, feature_schema, label_schema, splits, lineage)
      VALUES ($1, 1, 'demo', 'models', repeat('a',64), '{}', '{}', '{}', '{}')`, [dataset]);
    await db.query(`INSERT INTO mehmaan_core.brain_training_runs
      (run_id, scope_kind, scope_id, dataset_id, dataset_version, model_task, algorithm, hyperparameters, random_seed)
      VALUES ($1, 'demo', 'models', $2, 1, 'intent', 'fixture', '{}', 10)`, [run, dataset]);
    const insert = `INSERT INTO mehmaan_core.brain_models (model_id, version, scope_kind, scope_id, model_task,
      algorithm, artifact_uri, artifact_checksum, serializer, dependency_metadata, training_run_id, dataset_id, dataset_version)
      VALUES ($1, 1, 'demo', 'models', 'intent', 'fixture', 'local:///fixture', repeat('a',64), 'fixture', '{}', $2, $3, 1)`;
    await db.query(insert, [model, run, dataset]);
    await expect(db.query(insert, [model, run, dataset])).rejects.toMatchObject({ code: '23505' });
    const restarted = new Client({ connectionString: database.href });
    try {
      await restarted.connect();
      expect((await restarted.query('SELECT model_id FROM mehmaan_core.brain_models')).rows).toEqual([{ model_id: model }]);
    } finally {
      await restarted.end();
    }
  });

  it('clears transaction scope on a reused connection after success and failure', async () => {
    const pool = new Pool({ connectionString: database.href, max: 1 });
    try {
      await pool.query(`SET ROLE ${role}`);
      const scope = { kind: 'hotel', id: 'alpha' } as const;
      const count = await withScopedCoreTransaction(pool, scope, async client =>
        (await client.query('SELECT event_id FROM mehmaan_core.brain_events')).rowCount);
      expect(count).toBe(1);
      await expect(withScopedCoreTransaction(pool, scope, async () => { throw new Error('stop'); })).rejects.toThrow('stop');
      const { rows: [settings] } = await pool.query(`
        SELECT nullif(current_setting('mehmaan.scope_id',true),'') AS id,
          nullif(current_setting('mehmaan.scope_kind',true),'') AS kind
      `);
      expect(settings).toEqual({ id: null, kind: null });
      expect((await pool.query('SELECT event_id FROM mehmaan_core.brain_events')).rowCount).toBe(0);
    } finally { await pool.end(); }
  });

  it('imports an eligible absent hotel snapshot once while preserving existing state and demo isolation', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mehmaan-import-'));
    const path = join(directory, 'pal.sqlite');
    const existing = JSON.stringify({ state: { orders: [], escalations: [], stock: {} }, revision: 0, sessions: {}, rates: {} });
    const hotel = JSON.stringify({ ...JSON.parse(existing), state: { orders: [], escalations: [], stock: { water: 15 } } });
    try {
      const sqlite = new DatabaseSync(path);
      try {
        sqlite.exec('CREATE TABLE pal_state (id INTEGER PRIMARY KEY, payload TEXT NOT NULL); CREATE TABLE mehmaan_demo (id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
        sqlite.prepare('INSERT INTO pal_state VALUES (1,?),(2,?)').run(hotel, hotel);
        sqlite.prepare('INSERT INTO mehmaan_demo VALUES (?,?)').run('browser-scope', existing);
      } finally { sqlite.close(); }
      await db.query('CREATE TABLE public.mehmaan_pal_state (id integer PRIMARY KEY, payload text NOT NULL); CREATE TABLE public.mehmaan_demo (id text PRIMARY KEY, payload text NOT NULL)');
      await db.query('INSERT INTO public.mehmaan_pal_state VALUES (1,$1)', [existing]);
      const dryRun = await migrateSqlite(db, { path });
      expect(dryRun).toMatchObject({ mode: 'dry-run', eligible: 1, conflicts: 1, inserted: [],
        skipped: { legacy_demo_state: 1, browser_bound_demo_scope: 1 } });
      const applied = await migrateSqlite(db, { path, apply: true });
      expect(applied.inserted).toEqual([{ table: 'mehmaan_pal_state', id: 2, checksum: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
      expect((await db.query('SELECT payload FROM public.mehmaan_pal_state ORDER BY id')).rows).toEqual([{ payload: existing }, { payload: hotel }]);
      expect((await migrateSqlite(db, { path, apply: true })).inserted).toEqual([]);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('rolls back PAL activity with its write and rejects unsafe input', async () => {
    const scope = 'c'.repeat(64);
    const event = [scope, randomUUID(), randomUUID(), 'd'.repeat(64), '{"subsystem":"vaani","units":2}'];
    const append = "SELECT mehmaan_core.append_pal_event('demo',$1,$2,'order.created','synthetic',$3,$4,$5)";
    const count = async () => (await db.query(
      'SELECT count(*)::int AS total FROM mehmaan_core.brain_events WHERE scope_id=$1', [scope],
    )).rows[0].total;
    await db.query('BEGIN');
    await db.query(append, event);
    await db.query('ROLLBACK');
    expect(await count()).toBe(0);
    await expect(db.query(append, [...event.slice(0, 4), '{"subsystem":"vaani","units":2,"transcript":"private"}']))
      .rejects.toMatchObject({ code: '22023' });
    await db.query(append, event);
    await db.query(append, [event[0], randomUUID(), ...event.slice(2)]);
    expect(await count()).toBe(1);
    expect((await db.query('SELECT count(*)::int AS total FROM mehmaan_core.brain_outbox WHERE scope_id=$1', [scope])).rows[0].total)
      .toBe(1);
  });

  it.runIf(Boolean(process.env.CORE_PYTHON))('exercises worker recovery and training cancellation as a restricted role', async () => {
    const scope = 'f'.repeat(64);
    const event = randomUUID();
    const password = randomUUID().replaceAll('-', '');
    await db.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}';
      GRANT USAGE ON SCHEMA mehmaan_core TO ${role};
      GRANT SELECT ON mehmaan_core.brain_events TO ${role};
      GRANT SELECT, UPDATE ON mehmaan_core.brain_outbox TO ${role};
      GRANT SELECT, INSERT, UPDATE ON mehmaan_core.worker_heartbeat TO ${role};
      GRANT SELECT, INSERT ON mehmaan_core.brain_experiences TO ${role};
      GRANT SELECT, INSERT ON mehmaan_core.brain_memories TO ${role};
      GRANT SELECT, INSERT, UPDATE ON mehmaan_core.training_jobs TO ${role};
      SET ROLE mehmaan_core_append;
      GRANT EXECUTE ON FUNCTION mehmaan_core.publish_experience(uuid) TO ${role};
      GRANT EXECUTE ON FUNCTION mehmaan_core.publish_training_event(text,uuid,text) TO ${role};
      GRANT EXECUTE ON FUNCTION mehmaan_core.publish_memory_event(uuid,text,uuid) TO ${role};
      RESET ROLE;`);
    await db.query(`SELECT mehmaan_core.append_pal_event('demo',$1,$2,'inventory.consumed','test',$3,$4,
      '{"subsystem":"vaani","units":2}')`, [scope, event, randomUUID(), 'e'.repeat(64)]);
    const connection = new URL(database);
    connection.username = role;
    connection.password = password;
    execFileSync(process.env.CORE_PYTHON!, ['-m', 'brain.tests.worker_integration'], {
      env: { ...process.env, CORE_FIXTURE_SCOPE: scope, CORE_FIXTURE_EVENT: event, CORE_FIXTURE_DATABASE_URL: connection.href },
      timeout: 15_000, stdio: ['ignore', 'ignore', 'ignore'],
    });
    execFileSync(process.env.CORE_PYTHON!, ['-m', 'brain.tests.training_queue_integration'], {
      env: { ...process.env, CORE_FIXTURE_SCOPE: scope, CORE_FIXTURE_DATABASE_URL: connection.href },
      timeout: 15_000, stdio: ['ignore', 'ignore', 'inherit'],
    });
  }, 20_000);
});
