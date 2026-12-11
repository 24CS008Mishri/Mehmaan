CREATE TABLE mehmaan_core.learning_controls (
    scope_kind mehmaan_core.scope_kind NOT NULL,
    scope_id mehmaan_core.scope_key NOT NULL,
    enabled boolean NOT NULL DEFAULT false,
    next_check timestamptz NOT NULL DEFAULT now(),
    decision mehmaan_core.structured_json NOT NULL DEFAULT '{}',
    PRIMARY KEY(scope_kind,scope_id)
);

CREATE TABLE mehmaan_core.prediction_outcomes (
    scope_kind mehmaan_core.scope_kind NOT NULL CHECK(scope_kind='hotel'),
    scope_id mehmaan_core.scope_key NOT NULL,
    prediction_id uuid NOT NULL,
    source mehmaan_core.provenance NOT NULL CHECK(source='real'),
    evidence_event uuid NOT NULL,
    label integer NOT NULL CHECK(label>=0),
    observed_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(prediction_id,evidence_event),
    FOREIGN KEY(scope_kind,scope_id,source,prediction_id)
        REFERENCES mehmaan_core.brain_predictions(scope_kind,scope_id,source,prediction_id),
    FOREIGN KEY(scope_kind,scope_id,source,evidence_event)
        REFERENCES mehmaan_core.brain_events(scope_kind,scope_id,source,event_id)
);

DO $$
DECLARE relation text;
BEGIN
    FOREACH relation IN ARRAY ARRAY['learning_controls','prediction_outcomes'] LOOP
        EXECUTE format('ALTER TABLE mehmaan_core.%I ENABLE ROW LEVEL SECURITY',relation);
        EXECUTE format('ALTER TABLE mehmaan_core.%I FORCE ROW LEVEL SECURITY',relation);
        EXECUTE format('CREATE POLICY request_scope ON mehmaan_core.%I USING
            (scope_kind=current_setting(''mehmaan.scope_kind'',true) AND scope_id=current_setting(''mehmaan.scope_id'',true))',relation);
    END LOOP;
    IF EXISTS(SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        GRANT SELECT,INSERT,UPDATE ON mehmaan_core.learning_controls TO mehmaan_core_runtime;
        GRANT SELECT,INSERT ON mehmaan_core.prediction_outcomes TO mehmaan_core_runtime;
    END IF;
END $$;

CREATE FUNCTION mehmaan_core.publish_learning_activity(name text, trace uuid, key text, evidence jsonb DEFAULT '{}')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE kind text := current_setting('mehmaan.scope_kind',true);
    scope text := current_setting('mehmaan.scope_id',true);
    pos bigint;
    event uuid := gen_random_uuid();
BEGIN
    IF ((kind='hotel' AND scope='hotel') OR (kind='demo' AND scope ~ '^[0-9a-f]{64}$')) IS DISTINCT FROM TRUE
        OR trace IS NULL OR length(key) NOT BETWEEN 1 AND 180 OR name NOT IN
          ('learning.eligibility_checked','learning.triggered','learning.dataset_created','learning.deferred',
           'learning.paused','learning.resumed','prediction.outcome_recorded','inventory.day_observed',
           'model.rolled_back','memory.cleanup_retried') THEN
        RAISE EXCEPTION 'Invalid learning activity';
    END IF;
    IF name='inventory.day_observed' THEN
        IF kind<>'hotel' OR evidence - ARRAY['item','day','allocated'] <> '{}'::jsonb
            OR (evidence->>'item' ~ '^[a-z0-9_-]{1,64}$') IS DISTINCT FROM TRUE
            OR (evidence->>'day' ~ '^\d{4}-\d{2}-\d{2}$') IS DISTINCT FROM TRUE
            OR (evidence->>'allocated' ~ '^\d{1,8}$') IS DISTINCT FROM TRUE THEN
            RAISE EXCEPTION 'Invalid measured inventory summary';
        END IF;
    ELSIF evidence<>'{}'::jsonb THEN
        RAISE EXCEPTION 'Only inventory observations support extra fields';
    END IF;
    INSERT INTO mehmaan_core.worker_scopes(scope_kind,scope_id) VALUES(kind,scope) ON CONFLICT DO NOTHING;
    UPDATE mehmaan_core.worker_scopes SET sequence=sequence+1 WHERE scope_kind=kind AND scope_id=scope RETURNING sequence INTO pos;
    INSERT INTO mehmaan_core.brain_events(event_id,scope_kind,scope_id,event_type,occurred_at,source,
        correlation_id,schema_version,redacted_payload,idempotency_key,stream_position)
    VALUES(event,kind,scope,name,clock_timestamp(),CASE WHEN kind='hotel' THEN 'real' ELSE 'synthetic' END,
        trace,1,jsonb_build_object('units',1,'subsystem',CASE WHEN name LIKE 'memory.%' THEN 'memory'
          WHEN name LIKE 'prediction.%' THEN 'prediction' WHEN name LIKE 'inventory.%' THEN 'maya' ELSE 'learning' END) || evidence,
        key,pos) ON CONFLICT (scope_kind,scope_id,source,idempotency_key) DO NOTHING RETURNING event_id INTO event;
    RETURN event;
END $$;

CREATE FUNCTION mehmaan_core.governance_audit_view()
RETURNS TABLE(action text, model_id uuid, model_version integer, resource_ref text, reason text, occurred_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
    SELECT action,model_id,model_version,resource_ref,reason,occurred_at
    FROM mehmaan_core.brain_governance_audit ORDER BY occurred_at DESC LIMIT 50
$$;

REVOKE ALL ON FUNCTION mehmaan_core.publish_learning_activity(text,uuid,text,jsonb),mehmaan_core.governance_audit_view() FROM PUBLIC;
GRANT CREATE ON SCHEMA mehmaan_core TO mehmaan_core_append;
GRANT SELECT (action,model_id,model_version,resource_ref,reason,occurred_at)
    ON mehmaan_core.brain_governance_audit TO mehmaan_core_append;
ALTER FUNCTION mehmaan_core.publish_learning_activity(text,uuid,text,jsonb) OWNER TO mehmaan_core_append;
ALTER FUNCTION mehmaan_core.governance_audit_view() OWNER TO mehmaan_core_append;
REVOKE CREATE ON SCHEMA mehmaan_core FROM mehmaan_core_append;
DO $$
DECLARE pal_role text := current_user;
BEGIN
    SET LOCAL ROLE mehmaan_core_append;
    EXECUTE format('GRANT EXECUTE ON FUNCTION mehmaan_core.publish_learning_activity(text,uuid,text,jsonb) TO %I',pal_role);
    IF EXISTS(SELECT FROM pg_roles WHERE rolname='mehmaan_core_runtime') THEN
        GRANT EXECUTE ON FUNCTION mehmaan_core.publish_learning_activity(text,uuid,text,jsonb),
          mehmaan_core.governance_audit_view() TO mehmaan_core_runtime;
    END IF;
    RESET ROLE;
END $$;
