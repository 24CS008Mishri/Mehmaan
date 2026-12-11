import nextEnv from '@next/env';
import pg from 'pg';
import { backup, DatabaseSync } from 'node:sqlite';
import { chmod, mkdir, mkdtemp } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyMigrations, verifyMigrationHistory } from '../brain/migrate.mjs';
import { migrateSqlite } from './sqlite-import.mjs';
import { provisionRuntime } from './core-runtime.mjs';
import { grantPalRuntime } from './pal-runtime.mjs';
import { privateDirectory } from './private-directory.mjs';
import { initializeArtifactRoot } from '../brain/artifact-store.mts';
import {
  applicationDatabase, coreConfiguration, DatabaseConfigError, postgresUrl, sqlitePath, verifyDevelopmentTarget,
} from '../lib/database-config.ts';

const { Client } = pg;
const root = process.cwd();

// Use the same dev dotenv precedence as next dev. Keep dotenv parser diagnostics private.
nextEnv.loadEnvConfig(root, process.env.NODE_ENV !== 'production', { info() {}, error() {} });

function neonClient(target) {
  // Use the verified URL authority and enforce certificate verification regardless of query parameters.
  return new Client({
    host: target.hostname,
    port: 5432,
    database: decodeURIComponent(target.pathname.slice(1)),
    user: decodeURIComponent(target.username),
    password: decodeURIComponent(target.password),
    enableChannelBinding: true,
    ssl: { rejectUnauthorized: true, servername: target.hostname },
    connectionTimeoutMillis: 15000,
  });
}

function verifiedTls(client) {
  const stream = client.connection.stream;
  return stream.encrypted && stream.authorized ? stream.getProtocol() : null;
}

async function inspectPostgres(target, label) {
  const neon = target.hostname.endsWith('.neon.tech');
  const client = neon ? neonClient(target) : new Client({
    connectionString: target.href,
    connectionTimeoutMillis: 15000,
  });
  try {
    await client.connect();
    const tls = verifiedTls(client);
    if (neon && !tls) throw new DatabaseConfigError('Neon TLS certificate verification failed.');
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout = '10s'");
    const { rows: [server] } = await client.query(`
      SELECT current_database() AS database,
             current_setting('server_version') AS version,
             current_setting('transaction_read_only') = 'on' AS read_only,
             (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS backend_tls
    `);
    const { rows: extensions } = await client.query(`
      SELECT name, default_version, installed_version FROM pg_available_extensions ORDER BY name
    `);
    const { rows: schema } = await client.query(`
      SELECT table_schema, table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE (table_schema = 'public' AND table_name IN ('mehmaan_demo', 'mehmaan_pal_state'))
         OR table_schema = 'mehmaan_core'
      ORDER BY table_schema, table_name, ordinal_position
    `);
    const history = schema.some(row => row.table_schema === 'mehmaan_core' && row.table_name === 'schema_migrations')
      ? await verifyMigrationHistory(client) : null;
    await client.query('ROLLBACK');
    const tables = {};
    for (const { table_schema, table_name, ...column } of schema) {
      (tables[`${table_schema}.${table_name}`] ??= []).push(column);
    }
    console.log(JSON.stringify({
      connection: label, ...server, client_tls: tls, history, tables,
      extensions: { available: extensions.length, installed: extensions.filter(entry => entry.installed_version),
        vector: extensions.find(entry => entry.name === 'vector') ?? null },
    }, null, 2));
  } finally {
    await client.end().catch(() => {});
  }
}

function sqliteIntegrity(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db.prepare('PRAGMA integrity_check').all();
    if (rows.length !== 1 || rows[0].integrity_check !== 'ok') {
      throw new DatabaseConfigError('SQLite integrity check failed.');
    }
    return db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(row => row.name);
  } finally {
    db.close();
  }
}

async function backupSqlite() {
  const source = sqlitePath(process.env);
  const parent = join(dirname(source), 'backups');
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(parent, 'pal-'));
  const destination = join(directory, 'pal.sqlite');
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    await backup(db, destination);
    await chmod(destination, 0o600);
  } finally {
    db.close();
  }
  console.log(JSON.stringify({ backup: destination, integrity: 'ok', tables: sqliteIntegrity(destination) }, null, 2));
}

async function check(expectedHost) {
  const adapter = applicationDatabase(process.env);
  const config = coreConfiguration(process.env);
  if (expectedHost) verifyDevelopmentTarget(process.env, expectedHost);
  console.log(JSON.stringify({ selected_adapter: adapter.kind, core_enabled: config.enabled,
    development_host_matched: Boolean(expectedHost) }));
  if (adapter.kind === 'sqlite') {
    const path = sqlitePath(process.env);
    console.log(JSON.stringify({ sqlite: path, integrity: 'ok', tables: sqliteIntegrity(path) }, null, 2));
  } else {
    await inspectPostgres(postgresUrl(process.env, 'PAL_DATABASE_URL'), 'application');
  }
  const direct = postgresUrl(process.env, 'PAL_DATABASE_DIRECT_URL');
  if (direct) await inspectPostgres(direct, 'direct');
}

async function migrate(expectedHost) {
  const target = verifyDevelopmentTarget(process.env, expectedHost);
  const client = neonClient(target.direct);
  try {
    await client.connect();
    const { rows: [server] } = await client.query('SELECT current_database() AS database');
    if (!verifiedTls(client) || server.database !== target.database) {
      throw new DatabaseConfigError('Direct connection did not verify TLS and the expected database.');
    }
    console.log(JSON.stringify(await applyMigrations(client), null, 2));
  } finally {
    await client.end().catch(() => {});
  }
}

try {
  const [command, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    'development-host': { type: 'string' }, source: { type: 'string' }, role: { type: 'string' },
    'dry-run': { type: 'boolean' }, apply: { type: 'boolean' },
  } });
  if (values.apply && values['dry-run']) throw new DatabaseConfigError('Choose apply or dry-run.');
  if (command === 'check') await check(values['development-host']);
  else if (command === 'migrate') await migrate(values['development-host']);
  else if (command === 'backup-sqlite') await backupSqlite();
  else if (['migrate-sqlite', 'provision-core', 'grant-pal-runtime'].includes(command)) {
    const target = verifyDevelopmentTarget(process.env, values['development-host']);
    const client = neonClient(target.direct);
    try {
      await client.connect();
      const { rows: [server] } = await client.query('SELECT current_database() AS database');
      if (!verifiedTls(client) || server.database !== target.database) {
        throw new DatabaseConfigError('Direct connection did not verify TLS and the expected database.');
      }
      if (command === 'migrate-sqlite') {
        console.log(JSON.stringify(await migrateSqlite(client, {
          path: values.source || sqlitePath(process.env), apply: Boolean(values.apply),
        }), null, 2));
      } else if (command === 'grant-pal-runtime') {
        await grantPalRuntime(client, values.role);
        console.log('Restricted PAL privileges verified.');
      } else {
        console.log(JSON.stringify(await provisionRuntime(client, target, neonClient), null, 2));
      }
    } finally {
      await client.end().catch(() => {});
    }
  }
  else if (command === 'init-artifacts') {
    const { artifactRoot } = coreConfiguration(process.env);
    await privateDirectory(artifactRoot);
    await initializeArtifactRoot(artifactRoot);
    console.log('Artifact directories initialized.');
  } else {
    throw new DatabaseConfigError('Choose check, migrate, migrate-sqlite, provision-core, grant-pal-runtime, backup-sqlite, or init-artifacts.');
  }
} catch (error) {
  // Driver errors can contain addresses, usernames and connection details.
  if (error instanceof DatabaseConfigError) console.error(error.message);
  else {
    const code = /^[A-Z0-9_]{2,40}$/.test(error?.code ?? '') ? error.code : 'UNKNOWN';
    console.error(`Database tooling failed (${code}).`);
    if (code === '42501' && /^(permission denied for|must be able to SET ROLE|must be member of)/.test(error?.message ?? '')) {
      console.error(error.message);
    }
    if (!error?.code && /^CORE migration history/.test(error?.message ?? '')) console.error(error.message);
  }
  process.exitCode = 1;
}
