"""Scoped recommendation scheduling and versioned operational evaluations."""
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from uuid import NAMESPACE_URL, uuid4, uuid5

from psycopg.types.json import Jsonb
from scipy.stats import chi2_contingency

from ..database import scoped
from ..memory.dataset_adapter import MIN_PER_LABEL, readiness, recommendation_evidence
from .queue import lock_scope


def activity(db, name, trace, key):
    db.execute("SELECT mehmaan_core.publish_learning_activity(%s,%s,%s)", (name, trace, key))


def configured_int(name, default, lower, upper):
    try:
        return min(upper, max(lower, int(os.getenv(name, default))))
    except ValueError:
        return default


def eligibility(db, scope):
    examples, exclusions = recommendation_evidence(db, scope)
    minimum = configured_int("MEHMAAN_LEARNING_MIN_PER_LABEL", MIN_PER_LABEL, MIN_PER_LABEL, 60)
    counts = readiness(examples)
    counts.update(minimum_per_label=minimum, ready=min(counts["accepted"], counts["rejected"]) >= minimum)
    provenance = db.execute("""SELECT source,validation_status,count(*) AS samples
        FROM mehmaan_core.brain_experiences GROUP BY source,validation_status ORDER BY source,validation_status""").fetchall()
    return examples, {**counts, "exclusions": exclusions, "experience_counts": provenance,
        "basis": "Reviewed explicit synthetic development feedback, 24-hour retention",
        "excluded_families": {"intent": "No reusable consented utterance corpus",
            "demand": "Allocation outcomes are evaluation-only pending measured request coverage",
            "anomaly": "Joint staffing, robot and reviewed incident features are incomplete"}}


def schedule(pool, scope):
    if scope[0] != "demo" or os.getenv("MEHMAAN_CONTINUOUS_LEARNING") != "development":
        return
    with scoped(pool, *scope) as db:
        lock_scope(db, scope)
        control = db.execute("""SELECT enabled,next_check FROM mehmaan_core.learning_controls
            WHERE next_check<=now()""").fetchone()
        if not control or not control["enabled"]:
            return
        examples, report = eligibility(db, scope)
        parent = db.execute("""SELECT dataset_id FROM mehmaan_core.brain_datasets WHERE real_samples=0
            AND generator_configuration->>'generator'='1' AND lineage->>'source'='synthetic'
            ORDER BY created_at DESC LIMIT 1""").fetchone()
        previous = db.execute("""SELECT request->'example_keys' AS keys FROM mehmaan_core.training_jobs
            WHERE request->>'trigger'='automatic' ORDER BY created_at DESC LIMIT 1""").fetchone()
        keys = sorted(row["group"] for row in examples)
        fingerprint = sha256(json.dumps(keys).encode()).hexdigest()
        prior = set(previous["keys"] or []) if previous else set()
        new_count = sum(key not in prior for key in keys)
        minimum_new = configured_int("MEHMAAN_LEARNING_MIN_NEW", 6, 2, 120)
        due = datetime.now(timezone.utc)
        reason = "Insufficient explicit labels or new examples"
        cooldown = configured_int("MEHMAAN_LEARNING_COOLDOWN_SECONDS", 3600, 60, 86400)
        busy = db.execute("""SELECT 1 FROM mehmaan_core.training_jobs
            WHERE status IN ('queued','running') OR (request->>'trigger'='automatic' AND
                created_at>now()-make_interval(secs=>%s)) LIMIT 1""", (cooldown,)).fetchone()
        trace = uuid4()
        if not parent:
            reason = "Generate a synthetic benchmark in this scope"
        elif busy:
            reason = "Training in progress or cooling down"
        elif report["ready"] and new_count >= minimum_new:
            job = uuid5(NAMESPACE_URL, ':'.join((*scope, str(parent["dataset_id"]), fingerprint)))
            payload = {"dataset_id": str(parent["dataset_id"]), "tasks": ["recommendation"],
                "trigger": "automatic", "example_keys": keys, "eligibility": report["exclusions"]}
            inserted = db.execute("""INSERT INTO mehmaan_core.training_jobs(job_id,scope_kind,scope_id,kind,request)
                VALUES(%s,%s,%s,'train',%s) ON CONFLICT DO NOTHING RETURNING job_id""",
                (job, *scope, Jsonb(payload))).fetchone()
            reason = "Candidate queued" if inserted else "Evidence snapshot already scheduled"
            if inserted:
                activity(db, "learning.triggered", job, f"trigger:{job}")
        previous_decision = db.execute("SELECT decision->>'reason' AS reason FROM mehmaan_core.learning_controls").fetchone()
        if previous_decision["reason"] != reason:
            activity(db, "learning.eligibility_checked", trace, f"eligibility:{trace}")
            if reason != "Candidate queued":
                activity(db, "learning.deferred", trace, f"deferred:{trace}")
        db.execute("""UPDATE mehmaan_core.learning_controls SET next_check=now()+interval '30 seconds',
            decision=%s""", (Jsonb({"reason": reason, "checked_at": due.isoformat(), "new": new_count,
                "minimum_new": minimum_new, "eligible": len(examples)}),))


def pinned_examples(db, scope, keys):
    examples, _ = recommendation_evidence(db, scope)
    by_key = {row["group"]: row for row in examples}
    if any(key not in by_key for key in keys):
        raise ValueError("Pinned feedback is no longer eligible")
    return sorted((by_key[key] for key in keys), key=lambda row: json.dumps(row["features"], sort_keys=True))


def record_outcomes(pool, scope):
    if scope != ("hotel", "hotel"):
        return
    with scoped(pool, *scope) as db:
        rows = db.execute("""INSERT INTO mehmaan_core.prediction_outcomes
            (scope_kind,scope_id,prediction_id,source,evidence_event,label,observed_at)
            SELECT p.scope_kind,p.scope_id,p.prediction_id,p.source,e.event_id,
                (e.redacted_payload->>'allocated')::integer,e.occurred_at
            FROM mehmaan_core.brain_predictions p JOIN mehmaan_core.brain_events e
              ON e.scope_kind=p.scope_kind AND e.scope_id=p.scope_id AND e.source=p.source
              AND e.redacted_payload->>'item'=p.input_features->>'item'
              AND e.redacted_payload->>'day'=p.predicted_output->>'target_date'
            WHERE e.event_type='inventory.day_observed' AND p.predicted_output->>'mode'='shadow'
              AND p.created_at<e.occurred_at AND p.created_at>now()-interval '45 days'
              AND p.created_at<((e.redacted_payload->>'day')::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata'
              AND NOT EXISTS(SELECT 1 FROM mehmaan_core.prediction_outcomes o
                  WHERE o.prediction_id=p.prediction_id AND o.evidence_event=e.event_id)
            ORDER BY e.occurred_at DESC LIMIT 300 ON CONFLICT DO NOTHING RETURNING prediction_id,evidence_event""").fetchall()
        for row in rows:
            activity(db, "prediction.outcome_recorded", row["prediction_id"], f"outcome:{row['prediction_id']}:{row['evidence_event']}")


def monitoring(db):
    outcomes = db.execute("""WITH latest AS (
          SELECT DISTINCT ON (prediction_id) prediction_id,label,observed_at
          FROM mehmaan_core.prediction_outcomes ORDER BY prediction_id,observed_at DESC,created_at DESC,evidence_event
        )
        SELECT count(*) AS predictions,count(o.label) AS labeled,
          avg(abs((p.predicted_output->>'prediction')::float-o.label)) AS mae,
          sum(abs((p.predicted_output->>'prediction')::float-o.label))/nullif(sum(o.label),0) AS wape,
          avg(p.inference_ms) AS latency_ms
        FROM mehmaan_core.brain_predictions p LEFT JOIN latest o USING(prediction_id)
        WHERE p.predicted_output->>'mode'='shadow' AND p.created_at>now()-interval '30 days'""").fetchone()
    frequencies = db.execute("""SELECT input_features->>'item' AS item,
          count(*) FILTER (WHERE created_at>now()-interval '15 days') AS current,
          count(*) FILTER (WHERE created_at<=now()-interval '15 days') AS reference
        FROM mehmaan_core.brain_predictions WHERE predicted_output->>'mode'='shadow'
          AND created_at>now()-interval '30 days' GROUP BY input_features->>'item'""").fetchall()
    recent, reference = (Counter({row["item"]: row[window] for row in frequencies}) for window in ("current", "reference"))
    n, m = sum(recent.values()), sum(reference.values())
    drift = item_drift(recent, reference)
    return {**outcomes, "window_days": 30, "drift": {"current": n, "reference": m, "window_days": 15,
        "minimum_per_window": 30, **drift}}


def item_drift(recent, reference):
    n, m = sum(recent.values()), sum(reference.values())
    keys = sorted(recent.keys() | reference.keys())
    if min(n, m) < 30:
        return {"item_mix_distance": None, "p_value": None}
    distance = sum(abs(recent[key]/n-reference[key]/m) for key in keys)/2
    if len(keys) < 2:
        return {"item_mix_distance": distance, "p_value": None}
    test = chi2_contingency([[recent[key] for key in keys], [reference[key] for key in keys]], correction=False)
    return {"item_mix_distance": distance, "p_value": float(test.pvalue) if test.expected_freq.min() >= 5 else None}
