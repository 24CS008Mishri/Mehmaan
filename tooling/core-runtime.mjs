import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { DatabaseConfigError } from '../lib/database-config.ts';
import { withScopedCoreTransaction } from '../brain/scoped-transaction.ts';
import { privateDirectory } from './private-directory.mjs';

const role = 'mehmaan_core_runtime';
const secretDirectory = '.mehmaan/core-development';
const secretFile = `${secretDirectory}/runtime.env`;

async function saveSecret(url) {
  await privateDirectory(secretDirectory);
  await writeFile(secretFile, `MEHMAAN_CORE_DATABASE_URL=${url.href}\n`, { flag: 'wx', mode: 0o600 });
}

async function verifyRole(client) {
  const { rows: [result] } = await client.query(`
    SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolinherit,
      EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) AS memberships,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
        WHERE n.nspname='mehmaan_core' AND c.relowner=r.oid) AS owns_core,
      has_schema_privilege(r.oid,'mehmaan_core','USAGE') AS core_usage,
      has_schema_privilege(r.oid,'mehmaan_core','CREATE') OR has_schema_privilege(r.oid,'public','CREATE')
        OR has_database_privilege(r.oid,current_database(),'CREATE') AS can_create,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
        WHERE n.nspname='public' AND c.relname IN ('mehmaan_pal_state','mehmaan_demo')
        AND has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS pal_access,
      has_table_privilege(r.oid,'mehmaan_core.schema_migrations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        AS history_access,
      has_table_privilege(r.oid,'mehmaan_core.brain_governance_audit','INSERT') AS can_append_audit,
      has_table_privilege(r.oid,'mehmaan_core.brain_governance_audit','SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        AS extra_audit_access
    FROM pg_roles r WHERE rolname=$1
  `, [role]);
  if (!result || !result.rolcanlogin || !result.core_usage || !result.can_append_audit ||
      ['rolsuper','rolcreatedb','rolcreaterole','rolbypassrls','rolinherit','memberships',
        'owns_core','can_create','pal_access','history_access','extra_audit_access'].some(key => result[key])) {
    throw new DatabaseConfigError('CORE runtime role failed the least-privilege checks.');
  }
  const { rows: grants } = await client.query(`
    SELECT c.relname,
      has_table_privilege($1,c.oid,'SELECT') AS can_read,
      has_table_privilege($1,c.oid,'INSERT') AS can_insert,
      has_any_column_privilege($1,c.oid,'UPDATE') AS can_update,
      has_table_privilege($1,c.oid,'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS broad_write
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='mehmaan_core' AND c.relkind='r'
  `, [role]);
  const phaseOne = grants.some(entry => entry.relname === 'worker_scopes');
  const phaseTwo = grants.some(entry => entry.relname === 'training_jobs');
  const { rows: [migration] } = await client.query("SELECT EXISTS (SELECT 1 FROM mehmaan_core.schema_migrations WHERE version=5) AS applied");
  const phaseThree = migration.applied;
  if (grants.some(entry => {
    const queue = ['brain_events','brain_outbox'].includes(entry.relname);
    const phaseRead = phaseOne && ['worker_scopes','worker_heartbeat','brain_experiences','brain_models'].includes(entry.relname);
    const phaseInsert = phaseOne && ['worker_heartbeat','brain_experiences','learning_controls','prediction_outcomes'].includes(entry.relname);
    const broadUpdate = phaseOne && entry.relname === 'worker_heartbeat' ||
      phaseTwo && ['training_jobs','brain_training_runs'].includes(entry.relname) ||
      phaseThree && entry.relname === 'brain_memories' || entry.relname === 'learning_controls';
    const learning = phaseTwo && ['training_jobs','brain_training_runs','brain_datasets','brain_evaluations','brain_predictions'].includes(entry.relname);
    return entry.broad_write !== broadUpdate || entry.can_read !== (queue || phaseRead || learning ||
      phaseThree && entry.relname === 'brain_memories' || ['closed_memory_stays','learning_controls','prediction_outcomes'].includes(entry.relname)) ||
      entry.can_insert !== (queue || phaseInsert || learning || phaseTwo && entry.relname === 'brain_models' ||
        phaseThree && ['brain_memories','brain_feedback'].includes(entry.relname) || entry.relname === 'brain_governance_audit') ||
      entry.can_update !== (entry.relname === 'brain_outbox' || broadUpdate || phaseTwo && entry.relname === 'brain_models');
  })) throw new DatabaseConfigError('CORE runtime table grants differ from the expected grants.');
  return { ...result, tableGrantsVerified: grants.length };
}

async function verifyPooledRole(client) {
  const ownScope = randomUUID();
  const otherScope = randomUUID();
  const insert = `INSERT INTO mehmaan_core.brain_events
      (event_id,scope_kind,scope_id,event_type,occurred_at,correlation_id,source,schema_version,redacted_payload,idempotency_key)
      VALUES (gen_random_uuid(),'demo',$1,'phase05.rls_probe',now(),gen_random_uuid(),'test',1,'{}','probe')
      RETURNING event_id`;
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('mehmaan.scope_kind','demo',true), set_config('mehmaan.scope_id',$1,true)", [ownScope]);
    const { rows: [event] } = await client.query(insert, [ownScope]);
    await client.query('SAVEPOINT cross_scope');
    try {
      await client.query(insert, [otherScope]);
      throw new DatabaseConfigError('The CORE role allowed a cross-scope insert.');
    } catch (error) {
      if (error.code !== '42501') throw error;
      await client.query('ROLLBACK TO SAVEPOINT cross_scope');
    }
    await client.query("SELECT set_config('mehmaan.scope_id',$1,true)", [otherScope]);
    if ((await client.query('SELECT event_id FROM mehmaan_core.brain_events WHERE event_id=$1', [event.event_id])).rowCount) {
      throw new DatabaseConfigError('The CORE role returned another scope’s event.');
    }
  } finally { await client.query('ROLLBACK'); }
  // pg Client uses the Neon pooled endpoint here and is reused for every operation.
  const pool = { connect: async () => Object.assign(client, { release() {} }) };
  await withScopedCoreTransaction(pool, { kind: 'demo', id: ownScope }, async scoped => {
    const { rows: [scope] } = await scoped.query("SELECT current_setting('mehmaan.scope_id',true) AS id");
    if (scope.id !== ownScope) throw new DatabaseConfigError('The CORE helper failed to set request scope.');
  });
  const { rows: [after] } = await client.query(`
    SELECT current_user AS role, nullif(current_setting('mehmaan.scope_id',true),'') AS id,
      nullif(current_setting('mehmaan.scope_kind',true),'') AS kind
  `);
  if (after.role !== role || after.id || after.kind ||
      (await client.query('SELECT event_id FROM mehmaan_core.brain_events LIMIT 1')).rowCount) {
    throw new DatabaseConfigError('The CORE role did not clear the pooled scope.');
  }
  await client.query('BEGIN');
  try {
    try {
      await client.query(insert, [ownScope]);
      throw new DatabaseConfigError('The CORE role allowed a write without scope.');
    } catch (error) {
      if (error.code !== '42501') throw error;
    }
  } finally { await client.query('ROLLBACK'); }
  return { sameScope: true, crossScopeDenied: true, missingScopeDenied: true, poolScopeCleared: true };
}

export async function provisionRuntime(admin, target, connect) {
  let existing;
  try { existing = parseEnv(await readFile(secretFile, 'utf8')).MEHMAAN_CORE_DATABASE_URL; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const url = existing ? new URL(existing) : new URL(target.pooled.href);
  if (!existing) {
    url.username = role;
    url.password = randomBytes(32).toString('hex');
    url.search = '?sslmode=verify-full';
  }
  if (url.username !== role || url.host !== target.pooled.host || url.pathname !== '/neondb' ||
      !/^[a-f0-9]{64}$/.test(url.password)) {
    throw new DatabaseConfigError('Stored CORE runtime credentials do not match the verified development endpoint.');
  }
  await admin.query('BEGIN');
  let created = false;
  let privileges;
  try {
    await admin.query('SELECT pg_advisory_xact_lock(711632834)');
    const found = (await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount;
    if (found && !existing) throw new DatabaseConfigError('Existing CORE runtime role requires its original secret.');
    if (!found) {
      await admin.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD '${url.password}'`);
      await admin.query(`
        GRANT USAGE ON SCHEMA mehmaan_core TO ${role};
        GRANT SELECT, INSERT ON mehmaan_core.brain_events, mehmaan_core.brain_outbox TO ${role};
        GRANT UPDATE (status,retry_count,lease_owner,lease_until,next_attempt_at,delivered_at)
          ON mehmaan_core.brain_outbox TO ${role};
        GRANT INSERT ON mehmaan_core.brain_governance_audit TO ${role};
      `);
      created = true;
    }
    privileges = await verifyRole(admin);
    if (!existing) await saveSecret(url);
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK').catch(() => {});
    throw error;
  }
  const runtime = connect(url);
  try {
    await runtime.connect();
    if (!runtime.connection.stream.authorized) throw new DatabaseConfigError('CORE pooled TLS verification failed.');
    return { created, privileges, checks: await verifyPooledRole(runtime), secretFile };
  } finally { await runtime.end().catch(() => {}); }
}
