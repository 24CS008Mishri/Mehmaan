CREATE FUNCTION mehmaan_core.publish_operations_event(name text, trace uuid, event_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE pos bigint;
BEGIN
    IF name IS NULL OR trace IS NULL OR event_key IS NULL OR event_key !~ '^[a-f0-9]{64}$' OR name NOT IN (
        'housekeeping.created','housekeeping.completed','room.status_changed','room.reserved','room.transfer_completed',
        'anomaly.reviewed','demand.predicted','inventory.shortage_predicted','inventory.restock_recommended') THEN
        RAISE EXCEPTION 'Invalid operational activity' USING ERRCODE='22023';
    END IF;
    PERFORM set_config('mehmaan.scope_kind','hotel',true),set_config('mehmaan.scope_id','hotel',true);
    INSERT INTO mehmaan_core.worker_scopes(scope_kind,scope_id) VALUES ('hotel','hotel') ON CONFLICT DO NOTHING;
    UPDATE mehmaan_core.worker_scopes SET sequence=sequence+1 WHERE scope_kind='hotel' AND scope_id='hotel'
        RETURNING sequence INTO pos;
    INSERT INTO mehmaan_core.brain_events(event_id,scope_kind,scope_id,event_type,occurred_at,source,correlation_id,
        schema_version,redacted_payload,idempotency_key,stream_position)
    VALUES(gen_random_uuid(),'hotel','hotel',name,clock_timestamp(),'real',trace,1,jsonb_build_object('units',1,'subsystem',
        CASE WHEN name LIKE 'housekeeping.%' THEN 'worker' WHEN name='demand.predicted' THEN 'prediction' ELSE 'maya' END),event_key,pos)
    ON CONFLICT (scope_kind,scope_id,source,idempotency_key) DO NOTHING;
END $$;

REVOKE ALL ON FUNCTION mehmaan_core.publish_operations_event(text,uuid,text) FROM PUBLIC;
GRANT CREATE ON SCHEMA mehmaan_core TO mehmaan_core_append;
ALTER FUNCTION mehmaan_core.publish_operations_event(text,uuid,text) OWNER TO mehmaan_core_append;
REVOKE CREATE ON SCHEMA mehmaan_core FROM mehmaan_core_append;
DO $$
DECLARE pal_role text := current_user;
BEGIN
    SET LOCAL ROLE mehmaan_core_append;
    EXECUTE format('GRANT EXECUTE ON FUNCTION mehmaan_core.publish_operations_event(text,uuid,text) TO %I',pal_role);
    IF EXISTS(SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        GRANT EXECUTE ON FUNCTION mehmaan_core.publish_operations_event(text,uuid,text) TO mehmaan_core_runtime;
    END IF;
    RESET ROLE;
END $$;
