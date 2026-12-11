CREATE INDEX simulations_recent_by_scope ON mehmaan_core.brain_simulation_runs
    (scope_kind, scope_id, engine_version, created_at DESC);

CREATE FUNCTION mehmaan_core.publish_scenario_completion(run_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    kind text := current_setting('mehmaan.scope_kind', true);
    scope text := current_setting('mehmaan.scope_id', true);
    identifier uuid := gen_random_uuid();
    position bigint;
BEGIN
    IF ((kind='hotel' AND scope='hotel') OR (kind='demo' AND scope ~ '^[a-f0-9]{64}$')) IS DISTINCT FROM TRUE
        OR NOT EXISTS (SELECT FROM mehmaan_core.brain_simulation_runs
            WHERE simulation_id=run_id AND scope_kind=kind AND scope_id=scope AND status='succeeded'
              AND engine_version='hotel-operations-v1') THEN
        RAISE EXCEPTION 'Invalid scenario scope' USING ERRCODE='22023';
    END IF;
    INSERT INTO mehmaan_core.worker_scopes(scope_kind,scope_id) VALUES (kind,scope) ON CONFLICT DO NOTHING;
    UPDATE mehmaan_core.worker_scopes SET sequence=sequence+1 WHERE scope_kind=kind AND scope_id=scope
        RETURNING sequence INTO position;
    INSERT INTO mehmaan_core.brain_events(event_id,scope_kind,scope_id,event_type,occurred_at,source,
        correlation_id,schema_version,redacted_payload,idempotency_key,stream_position)
    VALUES(identifier,kind,scope,'simulation.completed',clock_timestamp(),'simulation',run_id,1,
        '{"subsystem":"simulation","units":1}',run_id::text,position);
    RETURN identifier;
END
$$;
REVOKE ALL ON FUNCTION mehmaan_core.publish_scenario_completion(uuid) FROM PUBLIC;

DO $$
BEGIN
    GRANT CREATE ON SCHEMA mehmaan_core TO mehmaan_core_append;
    GRANT SELECT ON mehmaan_core.brain_simulation_runs TO mehmaan_core_append;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        GRANT SELECT, INSERT ON mehmaan_core.brain_simulation_runs TO mehmaan_core_runtime;
        GRANT UPDATE (status, results, ended_at) ON mehmaan_core.brain_simulation_runs TO mehmaan_core_runtime;
        GRANT EXECUTE ON FUNCTION mehmaan_core.publish_scenario_completion(uuid) TO mehmaan_core_runtime;
    END IF;
    ALTER FUNCTION mehmaan_core.publish_scenario_completion(uuid) OWNER TO mehmaan_core_append;
    REVOKE CREATE ON SCHEMA mehmaan_core FROM mehmaan_core_append;
END
$$;
