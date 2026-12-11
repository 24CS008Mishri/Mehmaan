import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

const migrationsDirectory = new URL('./migrations/', import.meta.url);

export async function readMigrations(directory = migrationsDirectory) {
  const files = (await readdir(directory)).filter(name => name.endsWith('.sql')).sort();
  if (!files.length) throw new Error('No CORE migrations found.');
  return Promise.all(files.map(async (name, index) => {
    const version = index + 1;
    if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name) || Number(name.slice(0, 4)) !== version) {
      throw new Error('CORE migration versions must be unique, consecutive, and start at 0001.');
    }
    const sql = (await readFile(new URL(name, directory), 'utf8')).replace(/\r\n/g, '\n');
    return { version, name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
}

async function checkedHistory(client, migrations) {
  const { rows } = await client.query('SELECT version, filename, checksum FROM mehmaan_core.schema_migrations ORDER BY version');
  for (const [index, entry] of rows.entries()) {
    const expected = migrations[index];
    if (!expected || entry.version !== expected.version || entry.filename !== expected.name ||
        entry.checksum !== expected.checksum) {
      throw new Error('CORE migration history differs from the committed SQL. Review the schema before proceeding.');
    }
  }
  return rows;
}

export async function verifyMigrationHistory(client) {
  const migrations = await readMigrations();
  const rows = await checkedHistory(client, migrations);
  return { applied: rows, pending: migrations.slice(rows.length).map(entry => entry.name) };
}

export async function applyMigrations(client) {
  const migrations = await readMigrations();
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout = '15s'; SET LOCAL statement_timeout = '60s'");
    await client.query('SELECT pg_advisory_xact_lock(711632833)');
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS mehmaan_core;
      CREATE TABLE IF NOT EXISTS mehmaan_core.schema_migrations (
        version integer PRIMARY KEY CHECK (version > 0),
        filename text NOT NULL UNIQUE,
        checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    const rows = await checkedHistory(client, migrations);
    const pending = migrations.slice(rows.length);
    for (const migration of pending) {
      await client.query(migration.sql);
      await client.query(
        'INSERT INTO mehmaan_core.schema_migrations(version, filename, checksum) VALUES ($1, $2, $3)',
        [migration.version, migration.name, migration.checksum],
      );
    }
    await client.query('COMMIT');
    return { applied: pending.map(migration => migration.name), previous: rows.length };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
