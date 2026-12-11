CREATE TABLE mehmaan_core.closed_memory_stays (
    scope_kind mehmaan_core.scope_kind NOT NULL CHECK (scope_kind='hotel'),
    scope_id mehmaan_core.scope_key NOT NULL,
    subject mehmaan_core.sha256_digest NOT NULL,
    cleanup_event uuid NOT NULL UNIQUE,
    closed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scope_kind,scope_id,subject)
);
ALTER TABLE mehmaan_core.closed_memory_stays ENABLE ROW LEVEL SECURITY;
ALTER TABLE mehmaan_core.closed_memory_stays FORCE ROW LEVEL SECURITY;
CREATE POLICY request_scope ON mehmaan_core.closed_memory_stays
    USING (scope_kind=current_setting('mehmaan.scope_kind',true)
        AND scope_id=current_setting('mehmaan.scope_id',true))
    WITH CHECK (scope_kind=current_setting('mehmaan.scope_kind',true)
        AND scope_id=current_setting('mehmaan.scope_id',true));

CREATE FUNCTION mehmaan_core.stay_lifecycle_event(event uuid, name text, trace uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE pos bigint;
BEGIN
    IF current_setting('mehmaan.scope_kind',true) IS DISTINCT FROM 'hotel'
       OR current_setting('mehmaan.scope_id',true) IS DISTINCT FROM 'hotel'
       OR name NOT IN ('guest.checked_in','guest.session_initialized','guest.checked_out',
           'memory.cleanup_requested','memory.cleanup_completed','memory.cleanup_failed','memory.cleanup_retry') THEN
        RAISE EXCEPTION 'Invalid guest lifecycle event' USING ERRCODE='22023';
    END IF;
    INSERT INTO mehmaan_core.worker_scopes(scope_kind,scope_id) VALUES ('hotel','hotel') ON CONFLICT DO NOTHING;
    UPDATE mehmaan_core.worker_scopes SET sequence=sequence+1 WHERE scope_kind='hotel' AND scope_id='hotel'
        RETURNING sequence INTO pos;
    INSERT INTO mehmaan_core.brain_events(event_id,scope_kind,scope_id,event_type,occurred_at,source,
        correlation_id,schema_version,redacted_payload,idempotency_key,stream_position)
    VALUES(event,'hotel','hotel',name,clock_timestamp(),'real',trace,1,
        jsonb_build_object('subsystem',CASE WHEN name LIKE 'memory.%' THEN 'memory' ELSE 'vaani' END,'units',1), event::text,pos);
END $$;

CREATE FUNCTION mehmaan_core.guard_closed_memory_stay()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.scope_kind='hotel' AND NEW.guest_ref IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(NEW.scope_kind || ':' || NEW.scope_id || ':' || NEW.guest_ref,0));
        IF EXISTS (SELECT FROM mehmaan_core.closed_memory_stays s
                   WHERE s.scope_kind=NEW.scope_kind AND s.scope_id=NEW.scope_id AND s.subject=NEW.guest_ref) THEN
            RAISE EXCEPTION 'Guest stay has ended' USING ERRCODE='42501';
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER reject_closed_memory_stay BEFORE INSERT OR UPDATE ON mehmaan_core.brain_memories
    FOR EACH ROW EXECUTE FUNCTION mehmaan_core.guard_closed_memory_stay();

CREATE FUNCTION mehmaan_core.record_stay_lifecycle(subject_key text, name text, trace uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cleanup uuid := gen_random_uuid();
BEGIN
    IF subject_key IS NULL OR subject_key !~ '^[a-f0-9]{64}$'
       OR name NOT IN ('guest.checked_in','guest.session_initialized','guest.checked_out') THEN
        RAISE EXCEPTION 'Invalid PAL lifecycle instruction' USING ERRCODE='22023';
    END IF;
    PERFORM set_config('mehmaan.scope_kind','hotel',true),set_config('mehmaan.scope_id','hotel',true);
    IF name='guest.checked_out' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('hotel:hotel:' || subject_key,0));
        INSERT INTO mehmaan_core.closed_memory_stays(scope_kind,scope_id,subject,cleanup_event)
            VALUES ('hotel','hotel',subject_key,cleanup) ON CONFLICT DO NOTHING;
        IF NOT FOUND THEN RETURN; END IF;
    END IF;
    PERFORM mehmaan_core.stay_lifecycle_event(gen_random_uuid(),name,trace);
    IF name='guest.checked_out' THEN
        PERFORM mehmaan_core.stay_lifecycle_event(cleanup,'memory.cleanup_requested',trace);
        INSERT INTO mehmaan_core.brain_outbox(event_id,scope_kind,scope_id,source) VALUES(cleanup,'hotel','hotel','real');
    END IF;
END $$;

REVOKE ALL ON FUNCTION mehmaan_core.stay_lifecycle_event(uuid,text,uuid),
    mehmaan_core.record_stay_lifecycle(text,text,uuid) FROM PUBLIC;
GRANT CREATE ON SCHEMA mehmaan_core TO mehmaan_core_append;
GRANT SELECT, INSERT ON mehmaan_core.closed_memory_stays TO mehmaan_core_append;
ALTER FUNCTION mehmaan_core.stay_lifecycle_event(uuid,text,uuid) OWNER TO mehmaan_core_append;
ALTER FUNCTION mehmaan_core.record_stay_lifecycle(text,text,uuid) OWNER TO mehmaan_core_append;
REVOKE CREATE ON SCHEMA mehmaan_core FROM mehmaan_core_append;
DO $$
DECLARE pal_role text := current_user;
BEGIN
    SET LOCAL ROLE mehmaan_core_append;
    EXECUTE format('GRANT EXECUTE ON FUNCTION mehmaan_core.record_stay_lifecycle(text,text,uuid) TO %I',pal_role);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        GRANT EXECUTE ON FUNCTION mehmaan_core.stay_lifecycle_event(uuid,text,uuid) TO mehmaan_core_runtime;
    END IF;
    RESET ROLE;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        GRANT SELECT ON mehmaan_core.closed_memory_stays TO mehmaan_core_runtime;
    END IF;
END $$;
