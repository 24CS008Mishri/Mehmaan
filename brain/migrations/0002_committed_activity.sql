CREATE TABLE mehmaan_core.worker_scopes (
    scope_kind mehmaan_core.scope_kind NOT NULL,
    scope_id mehmaan_core.scope_key NOT NULL,
    discovered_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scope_kind, scope_id)
);

CREATE TABLE mehmaan_core.worker_heartbeat (
    scope_kind mehmaan_core.scope_kind NOT NULL,
    scope_id mehmaan_core.scope_key NOT NULL,
    seen_at timestamptz NOT NULL,
    PRIMARY KEY (scope_kind, scope_id)
);
ALTER TABLE mehmaan_core.worker_heartbeat ENABLE ROW LEVEL SECURITY;
ALTER TABLE mehmaan_core.worker_heartbeat FORCE ROW LEVEL SECURITY;
CREATE POLICY request_scope ON mehmaan_core.worker_heartbeat
    USING (scope_kind = current_setting('mehmaan.scope_kind', true) AND scope_id = current_setting('mehmaan.scope_id', true))
    WITH CHECK (scope_kind = current_setting('mehmaan.scope_kind', true) AND scope_id = current_setting('mehmaan.scope_id', true));

-- Transactional cursors avoid missing events when two writes commit in a different
-- order from their timestamps. Scope allocation is serialized by the registry row.
ALTER TABLE mehmaan_core.worker_scopes ADD COLUMN sequence bigint NOT NULL DEFAULT 0;
ALTER TABLE mehmaan_core.brain_events ADD COLUMN stream_position bigint;
CREATE UNIQUE INDEX events_stream_position ON mehmaan_core.brain_events (scope_kind, scope_id, stream_position)
    WHERE stream_position IS NOT NULL;
CREATE UNIQUE INDEX experience_event_task ON mehmaan_core.brain_experiences
    (scope_kind, scope_id, source_event_id, learning_task);

CREATE FUNCTION mehmaan_core.append_pal_event(
    kind text, scope text, event uuid, event_name text, provenance text, trace uuid,
    event_key text, payload jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    pos bigint;
BEGIN
    IF kind IS NULL OR scope IS NULL OR event_name IS NULL OR provenance IS NULL OR event_key IS NULL OR payload IS NULL OR NOT (
        (kind = 'hotel' AND scope = 'hotel' AND provenance IN ('real', 'simulation')) OR
        (kind = 'demo' AND scope ~ '^[a-f0-9]{64}$' AND provenance IN ('synthetic', 'simulation', 'test'))
    ) OR event_name NOT IN (
        'turn.received','action.confirmation_requested','order.created','order.updated','order.cancelled','order.completed','inventory.consumed',
        'inventory.restocked','service.requested','service.completed','mission.assigned',
        'mission.started','mission.arrived','mission.collected','mission.completed','mission.interrupted'
    ) OR event_key !~ '^[a-f0-9]{64}$' OR jsonb_typeof(payload) <> 'object'
        OR NOT payload ?& ARRAY['subsystem', 'units']
        OR payload - ARRAY['subsystem', 'units'] <> '{}'::jsonb
        OR (payload->>'subsystem' IN ('vaani','maya','worker','robotics')) IS DISTINCT FROM TRUE
        OR jsonb_typeof(payload->'units') IS DISTINCT FROM 'number'
        OR (payload->>'units' ~ '^[0-9]{1,8}$') IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Invalid CORE PAL event' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('mehmaan.scope_kind',kind,true), set_config('mehmaan.scope_id',scope,true);
    INSERT INTO mehmaan_core.worker_scopes(scope_kind,scope_id) VALUES (kind,scope) ON CONFLICT DO NOTHING;
    UPDATE mehmaan_core.worker_scopes SET sequence=sequence+1 WHERE scope_kind=kind AND scope_id=scope
        RETURNING sequence INTO pos;
    INSERT INTO mehmaan_core.brain_events
        (event_id,scope_kind,scope_id,event_type,occurred_at,source,correlation_id,schema_version,redacted_payload,idempotency_key,stream_position)
        VALUES (event,kind,scope,event_name,clock_timestamp(),provenance,trace,1,payload,event_key,pos)
        ON CONFLICT (scope_kind,scope_id,source,idempotency_key) DO NOTHING;
    IF FOUND THEN
        INSERT INTO mehmaan_core.brain_outbox(event_id,scope_kind,scope_id,source) VALUES (event,kind,scope,provenance);
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION mehmaan_core.append_pal_event(text,text,uuid,text,text,uuid,text,jsonb) FROM PUBLIC;

CREATE FUNCTION mehmaan_core.publish_experience(experience uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    sample mehmaan_core.brain_experiences%ROWTYPE;
    trace uuid;
    pos bigint;
BEGIN
    SELECT * INTO STRICT sample FROM mehmaan_core.brain_experiences
        WHERE experience_id=experience
        AND scope_kind=current_setting('mehmaan.scope_kind',true)
        AND scope_id=current_setting('mehmaan.scope_id',true);
    SELECT correlation_id INTO STRICT trace FROM mehmaan_core.brain_events WHERE event_id=sample.source_event_id;
    UPDATE mehmaan_core.worker_scopes SET sequence=sequence+1
        WHERE scope_kind=sample.scope_kind AND scope_id=sample.scope_id RETURNING sequence INTO STRICT pos;
    INSERT INTO mehmaan_core.brain_events
        (event_id,scope_kind,scope_id,event_type,occurred_at,source,correlation_id,causation_id,schema_version,redacted_payload,idempotency_key,stream_position)
        VALUES (gen_random_uuid(),sample.scope_kind,sample.scope_id,
        CASE WHEN sample.validation_status='validated' THEN 'experience.validated' ELSE 'experience.recorded' END,
        clock_timestamp(),sample.source,trace,sample.source_event_id,1,
        jsonb_build_object('subsystem','learning','units',1),experience::text,pos)
        ON CONFLICT (scope_kind,scope_id,source,idempotency_key) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION mehmaan_core.publish_experience(uuid) FROM PUBLIC;

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='mehmaan_core_append') THEN
        CREATE ROLE mehmaan_core_append NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
    EXECUTE format('GRANT mehmaan_core_append TO %I WITH SET TRUE, INHERIT FALSE',current_user);
    GRANT USAGE, CREATE ON SCHEMA mehmaan_core TO mehmaan_core_append;
    GRANT SELECT, INSERT ON mehmaan_core.brain_events TO mehmaan_core_append;
    GRANT SELECT ON mehmaan_core.brain_experiences TO mehmaan_core_append;
    GRANT INSERT ON mehmaan_core.brain_outbox TO mehmaan_core_append;
    GRANT SELECT, INSERT, UPDATE ON mehmaan_core.worker_scopes TO mehmaan_core_append;
    EXECUTE format('GRANT EXECUTE ON FUNCTION mehmaan_core.append_pal_event(text,text,uuid,text,text,uuid,text,jsonb) TO %I',current_user);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        GRANT SELECT ON mehmaan_core.worker_scopes TO mehmaan_core_runtime;
        GRANT SELECT, INSERT, UPDATE ON mehmaan_core.worker_heartbeat TO mehmaan_core_runtime;
        GRANT SELECT, INSERT ON mehmaan_core.brain_experiences TO mehmaan_core_runtime;
        GRANT SELECT ON mehmaan_core.brain_models TO mehmaan_core_runtime;
        GRANT EXECUTE ON FUNCTION mehmaan_core.publish_experience(uuid) TO mehmaan_core_runtime;
    END IF;
    ALTER FUNCTION mehmaan_core.append_pal_event(text,text,uuid,text,text,uuid,text,jsonb) OWNER TO mehmaan_core_append;
    ALTER FUNCTION mehmaan_core.publish_experience(uuid) OWNER TO mehmaan_core_append;
    REVOKE CREATE ON SCHEMA mehmaan_core FROM mehmaan_core_append;
END $$;
