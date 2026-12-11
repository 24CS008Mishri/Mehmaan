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

function executableSql(migration) {
  if (migration.name === '0010_voice_activity.sql') {
    // Replace the existing function as its owner, keeping its ACL intact.
    return `GRANT CREATE ON SCHEMA mehmaan_core TO mehmaan_core_append;
SET LOCAL ROLE mehmaan_core_append;
${migration.sql}
RESET ROLE;
REVOKE CREATE ON SCHEMA mehmaan_core FROM mehmaan_core_append;`;
  }
  if (migration.name === '0007_stay_memory_summary.sql') {
    // A function-level SET for a custom parameter requires an extra privilege.
    // Set the same RLS flag locally for the summary query and restore it afterward.
    const header = "LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog\nSET mehmaan.stay_memory_summary='on' AS $$\n";
    const end = '\n$$;\n';
    if (!migration.sql.includes(header) || !migration.sql.includes(end)) {
      throw new Error('CORE migration 0007 is missing the expected summary function.');
    }
    return migration.sql.replace(header, () => `LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE previous_summary_flag text := current_setting('mehmaan.stay_memory_summary',true);
BEGIN
    PERFORM set_config('mehmaan.stay_memory_summary','on',true);
    RETURN QUERY
`).replace(end, () => `
    PERFORM set_config('mehmaan.stay_memory_summary',coalesce(previous_summary_flag,'off'),true);
END;
$$;
`);
  }
  if (migration.name !== '0005_vaani_memory.sql') return migration.sql;

  // 0002 grants SET ROLE, without inheritance. Run these two grants as the
  // function owner after 0005 transfers ownership, preserving the stored checksum.
  const grants = [
    '        GRANT EXECUTE ON FUNCTION mehmaan_core.publish_memory_event(uuid,text,uuid) TO mehmaan_core_runtime;',
    '        GRANT EXECUTE ON FUNCTION mehmaan_core.expire_memories() TO mehmaan_core_runtime;',
  ].join('\n');
  if (!migration.sql.includes(grants)) {
    throw new Error('CORE migration 0005 is missing the expected function grants.');
  }
  return migration.sql.replace(grants, `        SET LOCAL ROLE mehmaan_core_append;\n${grants}\n        RESET ROLE;`);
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
      await client.query(executableSql(migration));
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
