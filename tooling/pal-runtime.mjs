const publishers = [
  'append_pal_event(text,text,uuid,text,text,uuid,text,jsonb)',
  'record_stay_lifecycle(text,text,uuid)',
  'publish_operations_event(text,uuid,text)',
  'publish_learning_activity(text,uuid,text,jsonb)',
];

export async function grantPalRuntime(admin, role) {
  if (!/^mehmaan_pal_[a-z0-9_]{1,32}$/u.test(role)) throw new Error('Use a dedicated mehmaan_pal_ role.');
  const { rows: [login] } = await admin.query(`SELECT rolcanlogin AND NOT
      (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)
      AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid) AS restricted
      FROM pg_roles r WHERE rolname=$1`, [role]);
  if (!login?.restricted) throw new Error('Create a restricted dedicated PAL login first.');
  await admin.query('BEGIN');
  try {
    const { rows: [state] } = await admin.query(`SELECT
      (SELECT count(*)::int FROM public.mehmaan_pal_state WHERE id IN (1,2)) AS initialized`);
    if (state.initialized !== 2) throw new Error('Initialize both PAL state rows before granting runtime access.');
    await admin.query(`GRANT USAGE ON SCHEMA public,mehmaan_core TO ${role}`);
    await admin.query(`GRANT SELECT,UPDATE(payload) ON public.mehmaan_pal_state TO ${role}`);
    await admin.query(`GRANT SELECT,INSERT,UPDATE(payload) ON public.mehmaan_demo TO ${role}`);
    await admin.query('SET LOCAL ROLE mehmaan_core_append');
    await admin.query(`GRANT EXECUTE ON FUNCTION ${publishers.map(signature => 'mehmaan_core.' + signature).join(',')} TO ${role}`);
    await admin.query('RESET ROLE');
    const { rows: [verify] } = await admin.query(`SELECT
      has_schema_privilege($1,'public','CREATE') OR has_schema_privilege($1,'mehmaan_core','CREATE') OR
      has_database_privilege($1,current_database(),'CREATE') AS ddl,
      has_table_privilege($1,'mehmaan_core.brain_memories','SELECT,INSERT,UPDATE,DELETE') AS private_memory,
      has_table_privilege($1,'mehmaan_core.brain_models','SELECT,INSERT,UPDATE,DELETE') AS registry,
      has_function_privilege($1,'mehmaan_core.active_stay_memory_summary()','EXECUTE') AS private_summary`, [role]);
    if (Object.values(verify).some(Boolean)) throw new Error('PAL role has unexpected schema or CORE permissions.');
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
}
