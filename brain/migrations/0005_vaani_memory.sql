ALTER TABLE mehmaan_core.brain_memories
    ADD COLUMN memory_key text,
    ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    ADD COLUMN last_retrieved_at timestamptz,
    ADD COLUMN retrieval_reason text;

-- Preserve the original constraint for existing records. The additional case
-- admits only expiring, explicitly synthetic, pseudonymous demo subjects.
DO $$
DECLARE original_name text;
BEGIN
    SELECT conname INTO STRICT original_name FROM pg_constraint
      WHERE conrelid='mehmaan_core.brain_memories'::regclass AND contype='c'
        AND pg_get_constraintdef(oid) LIKE '%guest_ref IS NULL%';
    EXECUTE format('ALTER TABLE mehmaan_core.brain_memories DROP CONSTRAINT %I', original_name);
END $$;
ALTER TABLE mehmaan_core.brain_memories ADD CONSTRAINT memory_subject_retention CHECK (
    guest_ref IS NULL OR (expires_at IS NOT NULL AND (scope_kind='hotel' OR
      (scope_kind='demo' AND source='synthetic' AND guest_ref ~ '^[0-9a-f]{64}$')))
);
CREATE UNIQUE INDEX memory_subject_key ON mehmaan_core.brain_memories(scope_kind,scope_id,guest_ref,memory_key)
    WHERE memory_key IS NOT NULL;
CREATE POLICY memory_subject ON mehmaan_core.brain_memories AS RESTRICTIVE
    USING (guest_ref IS NULL OR guest_ref=current_setting('mehmaan.subject',true)
      OR (current_user='mehmaan_core_append' AND expires_at<=now()))
    WITH CHECK (guest_ref IS NULL OR guest_ref=current_setting('mehmaan.subject',true));

CREATE FUNCTION mehmaan_core.publish_memory_event(event uuid, event_name text, trace uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    kind text := current_setting('mehmaan.scope_kind',true);
    scope text := current_setting('mehmaan.scope_id',true);
    position bigint;
    subsystem text;
BEGIN
    subsystem := CASE
        WHEN event_name IN ('memory.created','memory.updated','memory.retrieved','memory.expired','memory.deleted',
          'preference.confirmed','preference.corrected') THEN 'memory'
        WHEN event_name IN ('recommendation.generated','recommendation.exposed','recommendation.accepted',
          'recommendation.rejected','interpretation.corrected') THEN 'vaani'
        WHEN event_name IN ('prediction.assisted','prediction.completed') THEN 'prediction'
        WHEN event_name='experience.validated' THEN 'learning' END;
    IF ((kind='hotel' AND scope='hotel') OR (kind='demo' AND scope ~ '^[a-f0-9]{64}$')) IS DISTINCT FROM TRUE
        OR subsystem IS NULL OR event IS NULL OR trace IS NULL THEN
        RAISE EXCEPTION 'Invalid memory activity' USING ERRCODE='22023';
    END IF;
    INSERT INTO mehmaan_core.worker_scopes(scope_kind,scope_id) VALUES (kind,scope) ON CONFLICT DO NOTHING;
    UPDATE mehmaan_core.worker_scopes SET sequence=sequence+1 WHERE scope_kind=kind AND scope_id=scope
        RETURNING sequence INTO position;
    INSERT INTO mehmaan_core.brain_events(event_id,scope_kind,scope_id,event_type,occurred_at,source,
        correlation_id,schema_version,redacted_payload,idempotency_key,stream_position)
    VALUES(event,kind,scope,event_name,clock_timestamp(),CASE WHEN kind='demo' THEN 'synthetic' ELSE 'real' END,
        trace,1,jsonb_build_object('subsystem',subsystem,'units',1),event::text,position);
END $$;
REVOKE ALL ON FUNCTION mehmaan_core.publish_memory_event(uuid,text,uuid) FROM PUBLIC;

CREATE FUNCTION mehmaan_core.expire_memories() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE affected integer;
BEGIN
    DELETE FROM mehmaan_core.brain_memories WHERE memory_id IN (
      SELECT memory_id FROM mehmaan_core.brain_memories WHERE expires_at<=now()
      ORDER BY expires_at LIMIT 250
    );
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected > 0 THEN
        PERFORM mehmaan_core.publish_memory_event(gen_random_uuid(),'memory.expired',gen_random_uuid());
    END IF;
    RETURN affected;
END $$;
REVOKE ALL ON FUNCTION mehmaan_core.expire_memories() FROM PUBLIC;
GRANT CREATE ON SCHEMA mehmaan_core TO mehmaan_core_append;
GRANT SELECT (memory_id,expires_at,scope_kind,scope_id,guest_ref), DELETE ON mehmaan_core.brain_memories TO mehmaan_core_append;
ALTER FUNCTION mehmaan_core.publish_memory_event(uuid,text,uuid) OWNER TO mehmaan_core_append;
ALTER FUNCTION mehmaan_core.expire_memories() OWNER TO mehmaan_core_append;
REVOKE CREATE ON SCHEMA mehmaan_core FROM mehmaan_core_append;

DO $$ BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON mehmaan_core.brain_memories TO mehmaan_core_runtime;
        GRANT INSERT ON mehmaan_core.brain_feedback TO mehmaan_core_runtime;
        GRANT EXECUTE ON FUNCTION mehmaan_core.publish_memory_event(uuid,text,uuid) TO mehmaan_core_runtime;
        GRANT EXECUTE ON FUNCTION mehmaan_core.expire_memories() TO mehmaan_core_runtime;
    END IF;
END $$;
