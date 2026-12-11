import { createHash } from 'node:crypto';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

const tables = { pal_state: 'mehmaan_pal_state', mehmaan_demo: 'mehmaan_demo' };
const object = z.record(z.string(), z.unknown());
const envelope = z.object({
  state: z.object({ orders: z.array(object), escalations: z.array(object), stock: object }).passthrough(),
  revision: z.number().int().nonnegative(), sessions: object, rates: object,
}).passthrough();
const emptyObject = object.refine(value => Object.keys(value).length === 0);
const portableHotel = z.strictObject({
  state: z.strictObject({
    orders: z.array(object).length(0),
    escalations: z.array(object).length(0),
    stock: z.record(z.string().regex(/^[a-z0-9_-]+$/i), z.number().int().nonnegative()),
    billing: z.strictObject({ stays: emptyObject, charges: emptyObject, attempts: emptyObject }).optional(),
  }),
  revision: z.number().int().nonnegative(),
  sessions: emptyObject,
  rates: emptyObject,
  invites: emptyObject.optional(),
  guestEmails: emptyObject.optional(),
});

const hash = payload => createHash('sha256').update(payload).digest('hex');
const expired = sessions => Object.values(sessions).filter(session =>
  typeof session?.expiresAt === 'number' && session.expiresAt <= Date.now()).length;

function decode(payload) {
  return envelope.parse(JSON.parse(payload));
}

async function snapshot(path) {
  const parent = join(dirname(path), 'backups');
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const folder = await mkdtemp(join(parent, 'phase05-'));
  const output = join(folder, 'pal.sqlite');
  const source = new DatabaseSync(path, { readOnly: true });
  try { await backup(source, output); } finally { source.close(); }
  return output;
}

function loadSqlite(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
      throw new Error('SQLite integrity check failed.');
    }
    db.exec('BEGIN');
    return Object.fromEntries(Object.keys(tables).map(table => {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all();
      const [id, payload] = columns;
      if (columns.length !== 2 || id.name !== 'id' || id.pk !== 1 ||
          id.type !== (table === 'pal_state' ? 'INTEGER' : 'TEXT') ||
          payload.name !== 'payload' || payload.type !== 'TEXT' || payload.notnull !== 1) {
        throw new Error('Unexpected SQLite PAL table schema.');
      }
      const rows = db.prepare(`SELECT id,payload FROM ${table} ORDER BY id`).all();
      return [table, rows.map(row => ({ ...row, document: decode(row.payload) }))];
    }));
  } finally { db.close(); }
}

async function loadPostgres(client) {
  const { rows: schema } = await client.query(`
    SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN ('mehmaan_pal_state','mehmaan_demo')
  `);
  const { rows: primary } = await client.query(`
    SELECT tc.table_name, kcu.column_name
    FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu
      USING (constraint_catalog, constraint_schema, constraint_name, table_catalog, table_schema, table_name)
    WHERE tc.table_schema='public' AND tc.constraint_type='PRIMARY KEY'
      AND tc.table_name IN ('mehmaan_pal_state','mehmaan_demo')
  `);
  const result = {};
  for (const [source, table] of Object.entries(tables)) {
    const columns = schema.filter(column => column.table_name === table);
    const idType = source === 'pal_state' ? 'integer' : 'text';
    const keys = primary.filter(key => key.table_name === table);
    if (columns.length !== 2 || keys.length !== 1 || keys[0].column_name !== 'id' ||
        !columns.some(column => column.column_name === 'id' && column.data_type === idType) ||
        !columns.some(column => column.column_name === 'payload' && column.data_type === 'text' && column.is_nullable === 'NO')) {
      throw new Error('Unexpected PostgreSQL PAL table schema.');
    }
    const { rows } = await client.query(`SELECT id,payload FROM public.${table} ORDER BY id`);
    result[source] = new Map(rows.map(({ id, payload }) => [id, { checksum: hash(payload), document: decode(payload) }]));
  }
  return result;
}

function plan(source, destination) {
  const report = { source: {}, destination: {}, destinationFingerprints: {}, identical: 0,
    conflicts: 0, skipped: {}, eligible: 0, expiredSessions: 0 };
  const inserts = [];
  for (const [table, rows] of Object.entries(source)) {
    report.source[table] = rows.length;
    report.destination[tables[table]] = destination[table].size;
    report.destinationFingerprints[tables[table]] = hash(JSON.stringify(
      [...destination[table]].map(([id, saved]) => [id, saved.checksum]),
    ));
    for (const row of rows) {
      const checksum = hash(row.payload);
      const match = destination[table].get(row.id);
      report.expiredSessions += expired(row.document.sessions);
      if (match?.checksum === checksum) { report.identical++; continue; }
      if (match) report.conflicts++;
      const reason = table === 'mehmaan_demo' ? 'browser_bound_demo_scope' :
        row.id !== 2 ? 'legacy_demo_state' : match ? 'existing_hotel_state' :
          !portableHotel.safeParse(row.document).success ? 'hotel_payload_requires_sensitive_data_review' : null;
      if (reason) report.skipped[reason] = (report.skipped[reason] || 0) + 1;
      else inserts.push({ ...row, table, checksum });
    }
  }
  report.eligible = inserts.length;
  return { report, inserts };
}

export async function migrateSqlite(client, { path, apply = false }) {
  const absolute = resolve(path);
  const backupPath = apply ? await snapshot(absolute) : null;
  const source = loadSqlite(backupPath ?? absolute);
  await client.query(apply ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    if (apply) {
      await client.query("SET LOCAL lock_timeout = '10s'");
      await client.query('LOCK TABLE public.mehmaan_demo, public.mehmaan_pal_state IN SHARE ROW EXCLUSIVE MODE');
    }
    const before = await loadPostgres(client);
    const { report, inserts } = plan(source, before);
    const receipt = [];
    if (apply) {
      for (const row of inserts) {
        await client.query(`INSERT INTO public.${tables[row.table]} (id,payload) VALUES ($1,$2)`, [row.id, row.payload]);
        receipt.push({ table: tables[row.table], id: row.id, checksum: row.checksum });
      }
      const after = await loadPostgres(client);
      for (const [table, previous] of Object.entries(before)) {
        if (after[table].size !== previous.size + inserts.filter(row => row.table === table).length) {
          throw new Error('Post-import row count mismatch.');
        }
        for (const [id, saved] of previous) {
          if (after[table].get(id)?.checksum !== saved.checksum) throw new Error('Existing PAL state changed during import.');
        }
      }
      for (const row of inserts) {
        if (after[row.table].get(row.id)?.checksum !== row.checksum) throw new Error('Inserted PAL state failed verification.');
      }
      report.after = Object.fromEntries(Object.keys(tables).map(key => [tables[key], after[key].size]));
    }
    await client.query(apply ? 'COMMIT' : 'ROLLBACK');
    return { ...report, mode: apply ? 'apply' : 'dry-run', backup: backupPath, inserted: receipt };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
