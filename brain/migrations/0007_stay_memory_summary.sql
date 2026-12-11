ALTER POLICY memory_subject ON mehmaan_core.brain_memories
    USING (guest_ref IS NULL OR guest_ref=current_setting('mehmaan.subject',true)
      OR (current_user='mehmaan_core_append' AND (expires_at<=now()
        OR (scope_kind='hotel' AND scope_id='hotel'
          AND current_setting('mehmaan.stay_memory_summary',true)='on'))));

CREATE FUNCTION mehmaan_core.active_stay_memory_summary()
RETURNS TABLE(records bigint, consented bigint, next_expiry timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
SET mehmaan.stay_memory_summary='on' AS $$
    SELECT count(*),count(*) FILTER (WHERE m.memory_key='consent'),min(m.expires_at)
    FROM mehmaan_core.brain_memories m
    WHERE current_setting('mehmaan.scope_kind',true)='hotel'
      AND current_setting('mehmaan.scope_id',true)='hotel'
      AND m.scope_kind='hotel' AND m.scope_id='hotel'
      AND m.guest_ref IS NOT NULL AND m.expires_at>now()
      AND NOT EXISTS (SELECT 1 FROM mehmaan_core.closed_memory_stays s
          WHERE s.scope_kind=m.scope_kind AND s.scope_id=m.scope_id AND s.subject=m.guest_ref)
    HAVING current_setting('mehmaan.scope_kind',true)='hotel'
      AND current_setting('mehmaan.scope_id',true)='hotel';
$$;

REVOKE ALL ON FUNCTION mehmaan_core.active_stay_memory_summary() FROM PUBLIC;
GRANT CREATE ON SCHEMA mehmaan_core TO mehmaan_core_append;
GRANT SELECT (memory_key) ON mehmaan_core.brain_memories TO mehmaan_core_append;
ALTER FUNCTION mehmaan_core.active_stay_memory_summary() OWNER TO mehmaan_core_append;
REVOKE CREATE ON SCHEMA mehmaan_core FROM mehmaan_core_append;
DO $$ BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        SET LOCAL ROLE mehmaan_core_append;
        GRANT EXECUTE ON FUNCTION mehmaan_core.active_stay_memory_summary() TO mehmaan_core_runtime;
        RESET ROLE;
    END IF;
END $$;
