-- Extend the existing scoped append contract. Keep its owner, grants, and payload checks.
CREATE OR REPLACE FUNCTION mehmaan_core.append_pal_event(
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
        'mission.started','mission.arrived','mission.collected','mission.completed','mission.interrupted',
        'turn.clarification_requested','turn.response_generated','action.committed','action.failed','housekeeping.claimed'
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
COMMENT ON FUNCTION mehmaan_core.append_pal_event(text,text,uuid,text,text,uuid,text,jsonb) IS 'voice activity v1';
