CREATE TABLE mehmaan_core.training_jobs (
    job_id uuid PRIMARY KEY,
    scope_kind mehmaan_core.scope_kind NOT NULL,
    scope_id mehmaan_core.scope_key NOT NULL,
    kind text NOT NULL CHECK (kind IN ('dataset','train','evaluation')),
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','cancelled')),
    stage text NOT NULL DEFAULT 'queued',
    request mehmaan_core.structured_json NOT NULL,
    result mehmaan_core.structured_json NOT NULL DEFAULT '{}',
    attempts int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
    units int NOT NULL DEFAULT 0 CHECK (units >= 0),
    worker uuid,
    lease_until timestamptz,
    cancel_requested boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'running') = (worker IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX training_jobs_scope ON mehmaan_core.training_jobs(scope_kind,scope_id,created_at DESC);
CREATE UNIQUE INDEX training_jobs_single_running ON mehmaan_core.training_jobs(scope_kind,scope_id) WHERE status='running';
ALTER TABLE mehmaan_core.training_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE mehmaan_core.training_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY request_scope ON mehmaan_core.training_jobs
    USING (scope_kind = current_setting('mehmaan.scope_kind',true) AND scope_id = current_setting('mehmaan.scope_id',true))
    WITH CHECK (scope_kind = current_setting('mehmaan.scope_kind',true) AND scope_id = current_setting('mehmaan.scope_id',true));

CREATE FUNCTION mehmaan_core.publish_training_event(event_name text, trace uuid, stage_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    kind text := current_setting('mehmaan.scope_kind',true);
    scope text := current_setting('mehmaan.scope_id',true);
    position bigint;
BEGIN
    IF ((kind='hotel' AND scope='hotel') OR (kind='demo' AND scope ~ '^[a-f0-9]{64}$')) IS DISTINCT FROM TRUE
       OR trace IS NULL OR stage_key IS NULL OR length(stage_key)>100
       OR event_name NOT IN ('dataset.generation_started','dataset.generation_completed','training.started',
           'training.progress','training.completed','training.failed','evaluation.completed',
           'model.approved','model.activated','model.rejected','prediction.completed') THEN
        RAISE EXCEPTION 'Invalid training event' USING ERRCODE='22023';
    END IF;
    INSERT INTO mehmaan_core.worker_scopes(scope_kind,scope_id) VALUES (kind,scope) ON CONFLICT DO NOTHING;
    UPDATE mehmaan_core.worker_scopes SET sequence=sequence+1 WHERE scope_kind=kind AND scope_id=scope
        RETURNING sequence INTO position;
    INSERT INTO mehmaan_core.brain_events(event_id,scope_kind,scope_id,event_type,occurred_at,source,
        correlation_id,schema_version,redacted_payload,idempotency_key,stream_position)
    VALUES(gen_random_uuid(),kind,scope,event_name,clock_timestamp(),'synthetic',trace,1,
        jsonb_build_object('subsystem',CASE WHEN event_name='prediction.completed' THEN 'prediction' ELSE 'learning' END,'units',1),
        trace::text || ':' || event_name || ':' || stage_key,position)
    ON CONFLICT(scope_kind,scope_id,source,idempotency_key) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION mehmaan_core.publish_training_event(text,uuid,text) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        GRANT SELECT, INSERT, UPDATE ON mehmaan_core.training_jobs TO mehmaan_core_runtime;
        GRANT SELECT, INSERT ON mehmaan_core.brain_datasets, mehmaan_core.brain_evaluations,
            mehmaan_core.brain_predictions TO mehmaan_core_runtime;
        GRANT SELECT, INSERT, UPDATE ON mehmaan_core.brain_training_runs TO mehmaan_core_runtime;
        GRANT INSERT ON mehmaan_core.brain_models TO mehmaan_core_runtime;
        GRANT UPDATE(status,previous_model_id,previous_model_version) ON mehmaan_core.brain_models TO mehmaan_core_runtime;
        GRANT EXECUTE ON FUNCTION mehmaan_core.publish_training_event(text,uuid,text) TO mehmaan_core_runtime;
    END IF;
    GRANT CREATE ON SCHEMA mehmaan_core TO mehmaan_core_append;
    ALTER FUNCTION mehmaan_core.publish_training_event(text,uuid,text) OWNER TO mehmaan_core_append;
    REVOKE CREATE ON SCHEMA mehmaan_core FROM mehmaan_core_append;
END $$;
