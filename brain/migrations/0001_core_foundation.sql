SET LOCAL search_path = mehmaan_core, pg_catalog;

CREATE DOMAIN scope_kind AS text CHECK (VALUE IN ('hotel', 'demo'));
CREATE DOMAIN scope_key AS text CHECK (length(btrim(VALUE)) BETWEEN 1 AND 200);
CREATE DOMAIN provenance AS text CHECK (VALUE IN ('real', 'synthetic', 'simulation', 'test'));
CREATE DOMAIN structured_json AS jsonb CHECK (jsonb_typeof(VALUE) = 'object');
CREATE DOMAIN sha256_digest AS text CHECK (VALUE ~ '^[0-9a-f]{64}$');

CREATE TABLE brain_events (
    event_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    actor_ref text,
    stay_ref text,
    event_type text NOT NULL CHECK (length(btrim(event_type)) > 0),
    occurred_at timestamptz NOT NULL,
    correlation_id uuid NOT NULL,
    causation_id uuid,
    source provenance NOT NULL,
    schema_version integer NOT NULL CHECK (schema_version > 0),
    redacted_payload structured_json NOT NULL,
    idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) > 0),
    CONSTRAINT events_real_hotel_only CHECK (source <> 'real' OR scope_kind = 'hotel'),
    CONSTRAINT events_no_self_causation CHECK (causation_id IS DISTINCT FROM event_id),
    UNIQUE (scope_kind, scope_id, source, idempotency_key),
    UNIQUE (scope_kind, scope_id, source, event_id),
    FOREIGN KEY (scope_kind, scope_id, source, causation_id)
        REFERENCES brain_events (scope_kind, scope_id, source, event_id)
);
CREATE INDEX events_scope_time ON brain_events (scope_kind, scope_id, occurred_at DESC);
CREATE INDEX events_correlation ON brain_events (scope_kind, scope_id, correlation_id);
CREATE INDEX events_causation ON brain_events (scope_kind, scope_id, source, causation_id);

CREATE TABLE brain_outbox (
    event_id uuid NOT NULL,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    source provenance NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'delivered', 'failed')),
    retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    lease_owner text,
    lease_until timestamptz,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    committed_at timestamptz NOT NULL DEFAULT now(),
    delivered_at timestamptz,
    PRIMARY KEY (event_id),
    CHECK ((status = 'processing') = (lease_owner IS NOT NULL)),
    CHECK ((status = 'processing') = (lease_until IS NOT NULL)),
    CHECK ((status = 'delivered') = (delivered_at IS NOT NULL)),
    CHECK (delivered_at >= committed_at),
    FOREIGN KEY (scope_kind, scope_id, source, event_id)
        REFERENCES brain_events (scope_kind, scope_id, source, event_id)
);
CREATE INDEX outbox_ready ON brain_outbox (scope_kind, scope_id, next_attempt_at) WHERE status = 'pending';
CREATE INDEX outbox_leases ON brain_outbox (scope_kind, scope_id, lease_until) WHERE status = 'processing';

CREATE TABLE brain_datasets (
    dataset_id uuid NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    checksum sha256_digest NOT NULL,
    real_samples bigint NOT NULL DEFAULT 0 CHECK (real_samples >= 0),
    synthetic_samples bigint NOT NULL DEFAULT 0 CHECK (synthetic_samples >= 0),
    simulation_samples bigint NOT NULL DEFAULT 0 CHECK (simulation_samples >= 0),
    test_samples bigint NOT NULL DEFAULT 0 CHECK (test_samples >= 0),
    feature_schema structured_json NOT NULL,
    label_schema structured_json NOT NULL,
    generator_configuration structured_json,
    generator_seed bigint,
    splits structured_json NOT NULL,
    lineage structured_json NOT NULL,
    parent_dataset_id uuid,
    parent_dataset_version integer,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scope_kind, scope_id, dataset_id, version),
    CHECK (real_samples = 0 OR scope_kind = 'hotel'),
    CHECK ((parent_dataset_id IS NULL) = (parent_dataset_version IS NULL)),
    CHECK (parent_dataset_id IS DISTINCT FROM dataset_id OR parent_dataset_version < version),
    FOREIGN KEY (scope_kind, scope_id, parent_dataset_id, parent_dataset_version)
        REFERENCES brain_datasets (scope_kind, scope_id, dataset_id, version)
);

CREATE TABLE brain_training_runs (
    run_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    dataset_id uuid NOT NULL,
    dataset_version integer NOT NULL,
    model_task text NOT NULL,
    algorithm text NOT NULL,
    hyperparameters structured_json NOT NULL,
    random_seed bigint NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    stage text NOT NULL DEFAULT 'queued',
    progress numeric(5,2) NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    started_at timestamptz,
    ended_at timestamptz,
    failure_details structured_json,
    candidate_model_id uuid,
    candidate_model_version integer,
    UNIQUE (scope_kind, scope_id, run_id),
    UNIQUE (scope_kind, scope_id, run_id, dataset_id, dataset_version),
    CHECK ((candidate_model_id IS NULL) = (candidate_model_version IS NULL)),
    CHECK (status <> 'queued' OR (started_at IS NULL AND progress = 0)),
    CHECK (status NOT IN ('running', 'succeeded', 'failed') OR started_at IS NOT NULL),
    CHECK ((status IN ('succeeded', 'failed', 'cancelled')) = (ended_at IS NOT NULL)),
    CHECK (ended_at >= started_at),
    CHECK (status <> 'succeeded' OR progress = 100),
    CHECK ((status = 'failed') = (failure_details IS NOT NULL)),
    FOREIGN KEY (scope_kind, scope_id, dataset_id, dataset_version)
        REFERENCES brain_datasets (scope_kind, scope_id, dataset_id, version)
);
CREATE INDEX training_status ON brain_training_runs (scope_kind, scope_id, status, started_at);

CREATE TABLE brain_models (
    model_id uuid NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    model_task text NOT NULL,
    algorithm text NOT NULL,
    artifact_uri text NOT NULL CHECK (length(btrim(artifact_uri)) > 0),
    artifact_checksum sha256_digest NOT NULL,
    serializer text NOT NULL,
    dependency_metadata structured_json NOT NULL,
    training_run_id uuid NOT NULL,
    dataset_id uuid NOT NULL,
    dataset_version integer NOT NULL,
    evaluation_metrics structured_json,
    status text NOT NULL DEFAULT 'candidate' CHECK (status IN ('candidate', 'approved', 'active', 'retired', 'rejected')),
    previous_model_id uuid,
    previous_model_version integer,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (scope_kind, scope_id, model_id, version),
    UNIQUE (scope_kind, scope_id, training_run_id, model_id, version),
    CHECK ((previous_model_id IS NULL) = (previous_model_version IS NULL)),
    CHECK (previous_model_id IS DISTINCT FROM model_id OR previous_model_version < version),
    FOREIGN KEY (scope_kind, scope_id, training_run_id, dataset_id, dataset_version)
        REFERENCES brain_training_runs (scope_kind, scope_id, run_id, dataset_id, dataset_version),
    FOREIGN KEY (scope_kind, scope_id, dataset_id, dataset_version)
        REFERENCES brain_datasets (scope_kind, scope_id, dataset_id, version),
    FOREIGN KEY (scope_kind, scope_id, previous_model_id, previous_model_version)
        REFERENCES brain_models (scope_kind, scope_id, model_id, version)
);
CREATE UNIQUE INDEX models_active_task ON brain_models (scope_kind, scope_id, model_task) WHERE status = 'active';
ALTER TABLE brain_training_runs ADD CONSTRAINT training_candidate_model
    FOREIGN KEY (scope_kind, scope_id, run_id, candidate_model_id, candidate_model_version)
    REFERENCES brain_models (scope_kind, scope_id, training_run_id, model_id, version)
    DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE brain_simulation_runs (
    simulation_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    scenario_configuration structured_json NOT NULL,
    random_seed bigint NOT NULL,
    engine_version text NOT NULL,
    baseline_model_id uuid,
    baseline_model_version integer,
    optimized_model_id uuid,
    optimized_model_version integer,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    results structured_json,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    ended_at timestamptz,
    UNIQUE (scope_kind, scope_id, simulation_id),
    CHECK ((baseline_model_id IS NULL) = (baseline_model_version IS NULL)),
    CHECK ((optimized_model_id IS NULL) = (optimized_model_version IS NULL)),
    CHECK (status NOT IN ('running', 'succeeded', 'failed') OR started_at IS NOT NULL),
    CHECK ((status IN ('succeeded', 'failed', 'cancelled')) = (ended_at IS NOT NULL)),
    CHECK (started_at >= created_at AND ended_at >= started_at),
    CHECK (status <> 'succeeded' OR results IS NOT NULL),
    FOREIGN KEY (scope_kind, scope_id, baseline_model_id, baseline_model_version)
        REFERENCES brain_models (scope_kind, scope_id, model_id, version),
    FOREIGN KEY (scope_kind, scope_id, optimized_model_id, optimized_model_version)
        REFERENCES brain_models (scope_kind, scope_id, model_id, version)
);

CREATE TABLE brain_experiences (
    experience_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    source provenance NOT NULL,
    source_event_id uuid NOT NULL,
    outcome_event_id uuid,
    learning_task text NOT NULL,
    features structured_json NOT NULL,
    feature_schema_version integer NOT NULL CHECK (feature_schema_version > 0),
    labels structured_json,
    outcome structured_json,
    validation_status text NOT NULL DEFAULT 'pending' CHECK (validation_status IN ('pending', 'validated', 'rejected')),
    dataset_id uuid,
    dataset_version integer,
    simulation_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (validation_status <> 'validated' OR (labels IS NOT NULL AND outcome IS NOT NULL)),
    CHECK ((dataset_id IS NULL) = (dataset_version IS NULL)),
    CHECK (simulation_id IS NULL OR source = 'simulation'),
    FOREIGN KEY (scope_kind, scope_id, source, source_event_id)
        REFERENCES brain_events (scope_kind, scope_id, source, event_id),
    FOREIGN KEY (scope_kind, scope_id, source, outcome_event_id)
        REFERENCES brain_events (scope_kind, scope_id, source, event_id),
    FOREIGN KEY (scope_kind, scope_id, dataset_id, dataset_version)
        REFERENCES brain_datasets (scope_kind, scope_id, dataset_id, version),
    FOREIGN KEY (scope_kind, scope_id, simulation_id)
        REFERENCES brain_simulation_runs (scope_kind, scope_id, simulation_id)
);
CREATE INDEX experiences_learning ON brain_experiences (scope_kind, scope_id, learning_task, source, validation_status);

CREATE TABLE brain_predictions (
    prediction_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    source provenance NOT NULL,
    model_id uuid NOT NULL,
    model_version integer NOT NULL,
    input_features structured_json NOT NULL,
    eligible_options jsonb NOT NULL CHECK (jsonb_typeof(eligible_options) = 'array'),
    predicted_output structured_json NOT NULL,
    uncertainty structured_json,
    baseline_output structured_json,
    inference_ms double precision NOT NULL CHECK (inference_ms >= 0 AND inference_ms < 'Infinity'::float8),
    outcome_event_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (scope_kind, scope_id, source, prediction_id),
    CHECK (source <> 'real' OR scope_kind = 'hotel'),
    FOREIGN KEY (scope_kind, scope_id, model_id, model_version)
        REFERENCES brain_models (scope_kind, scope_id, model_id, version),
    FOREIGN KEY (scope_kind, scope_id, source, outcome_event_id)
        REFERENCES brain_events (scope_kind, scope_id, source, event_id)
);
CREATE INDEX predictions_model_time ON brain_predictions (scope_kind, scope_id, model_id, model_version, created_at DESC);

CREATE TABLE brain_feedback (
    feedback_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    source provenance NOT NULL,
    prediction_id uuid,
    event_id uuid,
    turn_ref text,
    disposition text NOT NULL CHECK (disposition IN ('accepted', 'rejected', 'corrected')),
    correction structured_json,
    validation_status text NOT NULL DEFAULT 'pending' CHECK (validation_status IN ('pending', 'validated', 'rejected')),
    occurred_at timestamptz NOT NULL,
    CHECK (num_nonnulls(prediction_id, event_id, turn_ref) >= 1),
    CHECK ((disposition = 'corrected') = (correction IS NOT NULL)),
    CHECK (source <> 'real' OR scope_kind = 'hotel'),
    FOREIGN KEY (scope_kind, scope_id, source, prediction_id)
        REFERENCES brain_predictions (scope_kind, scope_id, source, prediction_id),
    FOREIGN KEY (scope_kind, scope_id, source, event_id)
        REFERENCES brain_events (scope_kind, scope_id, source, event_id)
);
CREATE INDEX feedback_scope_time ON brain_feedback (scope_kind, scope_id, occurred_at DESC);

CREATE TABLE brain_memories (
    memory_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    guest_ref text,
    memory_type text NOT NULL,
    source provenance NOT NULL,
    structured_content structured_json NOT NULL,
    evidence structured_json NOT NULL,
    evidence_event_id uuid,
    confidence numeric(5,4) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
    consent_basis text NOT NULL CHECK (length(btrim(consent_basis)) > 0),
    review_status text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected', 'revoked')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz,
    CHECK (source <> 'real' OR scope_kind = 'hotel'),
    CHECK (updated_at >= created_at AND expires_at >= created_at),
    CHECK (guest_ref IS NULL OR (scope_kind = 'hotel' AND expires_at IS NOT NULL)),
    FOREIGN KEY (scope_kind, scope_id, source, evidence_event_id)
        REFERENCES brain_events (scope_kind, scope_id, source, event_id)
);
CREATE INDEX memories_lookup ON brain_memories (scope_kind, scope_id, memory_type, review_status, guest_ref);
CREATE INDEX memories_expiry ON brain_memories (expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE brain_evaluations (
    evaluation_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    candidate_id uuid NOT NULL,
    candidate_version integer NOT NULL,
    baseline_id uuid,
    baseline_version integer,
    baseline_ref text,
    dataset_id uuid NOT NULL,
    dataset_version integer NOT NULL,
    split text NOT NULL CHECK (split IN ('train', 'validation', 'test', 'holdout')),
    metric_definitions structured_json NOT NULL,
    results structured_json NOT NULL,
    sample_count bigint NOT NULL CHECK (sample_count > 0),
    slice_metrics structured_json NOT NULL,
    checks structured_json NOT NULL,
    passed boolean NOT NULL,
    evaluated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((baseline_id IS NULL) = (baseline_version IS NULL)),
    CHECK (num_nonnulls(baseline_id, baseline_ref) = 1),
    FOREIGN KEY (scope_kind, scope_id, candidate_id, candidate_version)
        REFERENCES brain_models (scope_kind, scope_id, model_id, version),
    FOREIGN KEY (scope_kind, scope_id, baseline_id, baseline_version)
        REFERENCES brain_models (scope_kind, scope_id, model_id, version),
    FOREIGN KEY (scope_kind, scope_id, dataset_id, dataset_version)
        REFERENCES brain_datasets (scope_kind, scope_id, dataset_id, version)
);
CREATE INDEX evaluations_candidate ON brain_evaluations (scope_kind, scope_id, candidate_id, candidate_version, evaluated_at DESC);

CREATE TABLE brain_mission_metrics (
    mission_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    source provenance NOT NULL,
    simulation_id uuid,
    robot_ref text NOT NULL,
    route_ref text NOT NULL,
    distance_m double precision CHECK (distance_m >= 0 AND distance_m < 'Infinity'::float8),
    queue_delay_ms bigint CHECK (queue_delay_ms >= 0),
    phase_timestamps structured_json NOT NULL,
    completed_at timestamptz,
    interruptions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(interruptions) = 'array'),
    outcome text NOT NULL CHECK (outcome IN ('in_progress', 'completed', 'failed', 'cancelled')),
    CHECK ((simulation_id IS NOT NULL) = (source = 'simulation')),
    CHECK (source <> 'real' OR scope_kind = 'hotel'),
    CHECK ((outcome <> 'in_progress') = (completed_at IS NOT NULL)),
    FOREIGN KEY (scope_kind, scope_id, simulation_id)
        REFERENCES brain_simulation_runs (scope_kind, scope_id, simulation_id)
);
CREATE INDEX missions_scope ON brain_mission_metrics (scope_kind, scope_id, source, robot_ref, completed_at DESC);

CREATE TABLE brain_governance_audit (
    audit_id uuid PRIMARY KEY,
    scope_kind scope_kind NOT NULL,
    scope_id scope_key NOT NULL,
    authorized_actor_ref text NOT NULL,
    action text NOT NULL,
    model_id uuid,
    model_version integer,
    resource_ref text,
    reason text NOT NULL CHECK (length(btrim(reason)) > 0),
    previous_state structured_json,
    new_state structured_json,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((model_id IS NULL) = (model_version IS NULL)),
    CHECK (num_nonnulls(model_id, resource_ref) >= 1),
    FOREIGN KEY (scope_kind, scope_id, model_id, model_version)
        REFERENCES brain_models (scope_kind, scope_id, model_id, version)
);
CREATE INDEX audit_scope_time ON brain_governance_audit (scope_kind, scope_id, occurred_at DESC);

-- Runtime roles get explicit grants later. A missing request scope denies access.
DO $$
DECLARE
    scoped_table text;
BEGIN
    FOREACH scoped_table IN ARRAY ARRAY[
        'brain_events', 'brain_outbox', 'brain_experiences', 'brain_feedback',
        'brain_memories', 'brain_predictions', 'brain_datasets', 'brain_training_runs',
        'brain_models', 'brain_evaluations', 'brain_simulation_runs',
        'brain_mission_metrics', 'brain_governance_audit'
    ] LOOP
        EXECUTE format('ALTER TABLE mehmaan_core.%I ENABLE ROW LEVEL SECURITY', scoped_table);
        EXECUTE format('ALTER TABLE mehmaan_core.%I FORCE ROW LEVEL SECURITY', scoped_table);
        EXECUTE format(
            'CREATE POLICY request_scope ON mehmaan_core.%I
                USING (scope_kind = current_setting(''mehmaan.scope_kind'', true) AND scope_id = current_setting(''mehmaan.scope_id'', true))
                WITH CHECK (scope_kind = current_setting(''mehmaan.scope_kind'', true) AND scope_id = current_setting(''mehmaan.scope_id'', true))',
            scoped_table
        );
    END LOOP;
END $$;
