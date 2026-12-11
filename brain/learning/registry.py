import json
from time import perf_counter
from uuid import uuid4

import joblib
import numpy
import scipy
from psycopg.types.json import Jsonb
from sklearn import __version__
from threadpoolctl import threadpool_limits

from ..database import scoped
from ..memory.lifecycle import lock_subject, require_open
from .datasets import CATALOG, FEATURES, SCENARIOS
from .models import ALGORITHMS, BASELINES, baseline
from .queue import emit, lock_scope
from .storage import dataset_path, load_model, verified_bytes


def read_dataset(db, dataset_id):
    entry = db.execute("""
        SELECT dataset_id,checksum FROM mehmaan_core.brain_datasets
        WHERE dataset_id=%s AND version=1 AND real_samples=0 AND generator_configuration->>'generator'='1'
    """, (dataset_id,)).fetchone()
    if not entry:
        raise ValueError("Synthetic dataset not found in this scope")
    return json.loads(verified_bytes(dataset_path(dataset_id), entry["checksum"]))


def save_evaluation(db, scope, model, version, dataset, task, report):
    db.execute("""
        INSERT INTO mehmaan_core.brain_evaluations(evaluation_id,scope_kind,scope_id,candidate_id,candidate_version,
          baseline_ref,dataset_id,dataset_version,split,metric_definitions,results,sample_count,slice_metrics,checks,passed)
        VALUES(%s,%s,%s,%s,%s,%s,%s,1,%s,%s,%s,%s,%s,%s,%s)
    """, (uuid4(), *scope, model, version, BASELINES[task], dataset, report["split"],
          Jsonb({"primary": report["metric"], "source": "synthetic", "policy_version": 1}), Jsonb(report),
          report["samples"], Jsonb(report["slices"]), Jsonb({"baseline_gate": report["passed"]}), report["passed"]))


def register(db, scope, job, dataset_id, result):
    task, model, version, checksum, size, bundle, report = result
    run = uuid4()
    db.execute("""
        INSERT INTO mehmaan_core.brain_training_runs(run_id,scope_kind,scope_id,dataset_id,dataset_version,
          model_task,algorithm,hyperparameters,random_seed,status,stage,progress,started_at,ended_at)
        VALUES(%s,%s,%s,%s,1,%s,%s,%s,%s,'succeeded','completed',100,%s,now())
    """, (run, *scope, dataset_id, task, ALGORITHMS[task],
          Jsonb({"fit_seconds": bundle["fit_seconds"], "training_job": str(job["job_id"])}),
          bundle["seed"], job["created_at"]))
    db.execute("""
        INSERT INTO mehmaan_core.brain_models(model_id,version,scope_kind,scope_id,model_task,algorithm,
          artifact_uri,artifact_checksum,serializer,dependency_metadata,training_run_id,dataset_id,dataset_version,
          evaluation_metrics,status)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,'joblib',%s,%s,%s,1,%s,%s)
    """, (model, version, *scope, task, ALGORITHMS[task], f"local:///{task}/{model}/v{version}/artifact.bin", checksum,
          Jsonb({"scikit_learn": __version__, "numpy": numpy.__version__, "scipy": scipy.__version__,
                 "joblib": joblib.__version__, "bytes": size, "features": list(FEATURES[task]), "schema": 1}),
          run, dataset_id, Jsonb(report), "candidate" if report["passed"] else "rejected"))
    db.execute("UPDATE mehmaan_core.brain_training_runs SET candidate_model_id=%s,candidate_model_version=%s WHERE run_id=%s",
               (model, version, run))
    save_evaluation(db, scope, model, version, dataset_id, task, report)
    emit(db, "evaluation.completed", job["job_id"], task)
    if not report["passed"]:
        emit(db, "model.rejected", job["job_id"], task)


def model_row(db, model, version):
    row = db.execute("SELECT * FROM mehmaan_core.brain_models WHERE model_id=%s AND version=%s",
                     (model, version)).fetchone()
    if not row:
        raise ValueError("Model version not found in this scope")
    return row


def change_model(pool, scope, model, version, action, actor, reason=None):
    with scoped(pool, *scope) as db:
        lock_scope(db, scope)
        row = model_row(db, model, version)
        previous_state = {"status": row["status"], "model_id": str(row["model_id"]), "version": row["version"]}
        if action in ("approve", "activate") and not row["evaluation_metrics"].get("passed"):
            raise ValueError("Candidate did not pass the independent evaluation")
        if action in ("approve", "activate") and not db.execute("""SELECT 1 FROM mehmaan_core.brain_evaluations
            WHERE candidate_id=%s AND candidate_version=%s AND split='test' AND passed
              AND dataset_id=%s AND dataset_version=%s""",
            (model, version, row["dataset_id"], row["dataset_version"])).fetchone():
            raise ValueError("No passing independent evaluation for this dataset version")
        if action == "approve" and row["status"] == "candidate":
            load_model(row)
            db.execute("UPDATE mehmaan_core.brain_models SET status='approved' WHERE model_id=%s AND version=%s", (model, version))
            emitted = "model.approved"
        elif action in ("activate", "rollback"):
            task = row["model_task"]
            current = db.execute("SELECT * FROM mehmaan_core.brain_models WHERE model_task=%s AND status='active'", (task,)).fetchone()
            if action == "rollback":
                if row["status"] != "active" or not row["previous_model_id"]:
                    raise ValueError("No previous approved version to restore")
                row = model_row(db, row["previous_model_id"], row["previous_model_version"])
                if row["status"] != "retired" or not row["evaluation_metrics"].get("passed"):
                    raise ValueError("Previous version is unavailable")
                model, version = row["model_id"], row["version"]
            elif row["status"] != "approved":
                raise ValueError("Approve the candidate before activation")
            if action == "activate":
                comparator = row["evaluation_metrics"].get("details", {}).get("active_comparison")
                if comparator and current and (str(current["model_id"]), current["version"]) != (comparator["model"], comparator["version"]):
                    raise ValueError("The active model changed after this candidate was evaluated")
            load_model(row)
            if current:
                db.execute("UPDATE mehmaan_core.brain_models SET status='retired' WHERE model_id=%s AND version=%s",
                           (current["model_id"], current["version"]))
            db.execute("""
                UPDATE mehmaan_core.brain_models SET status='active',previous_model_id=%s,previous_model_version=%s
                WHERE model_id=%s AND version=%s
            """, (current["model_id"] if current and action != "rollback" else None,
                  current["version"] if current and action != "rollback" else None, model, version))
            emitted = "model.rolled_back" if action == "rollback" else "model.activated"
        elif action == "reject" and row["status"] in ("candidate", "approved"):
            db.execute("UPDATE mehmaan_core.brain_models SET status='rejected' WHERE model_id=%s AND version=%s", (model, version))
            emitted = "model.rejected"
        else:
            raise ValueError("Model cannot transition from its current status")
        audit = uuid4()
        db.execute("""
          INSERT INTO mehmaan_core.brain_governance_audit(audit_id,scope_kind,scope_id,authorized_actor_ref,action,
             model_id,model_version,reason,previous_state,new_state) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (audit, *scope, actor, action, model, version, reason or "Development training laboratory",
              Jsonb(previous_state), Jsonb({"event": emitted})))
        if action == "rollback":
            db.execute("SELECT mehmaan_core.publish_learning_activity(%s,%s,%s)", (emitted, audit, str(audit)))
        else:
            emit(db, emitted, audit, action)
        return {"model_id": model, "version": version, "action": action}


def checked_input(task, values):
    if set(values) != set(FEATURES[task]):
        raise ValueError("Inputs must match the model's version 1 feature schema")
    if task == "intent":
        text = values["text"]
        if not isinstance(text, str) or not text.strip() or len(text) > 300:
            raise ValueError("Supply a short synthetic utterance")
        return text
    expected = {"recommendation": {"item": CATALOG, "persona": ("business", "family", "budget")},
                "demand": {"item": CATALOG, "scenario": SCENARIOS}, "anomaly": {}}[task]
    for name, value in values.items():
        if name in expected:
            valid = isinstance(value, str) and value in expected[name]
        elif name in ("preferred", "robot"):
            valid = type(value) is bool
        else:
            maximum = {"hour": 23, "weekday": 6, "occupancy": 1}.get(name, 10000)
            valid = type(value) in (int, float) and 0 <= value <= maximum
        if not valid:
            raise ValueError(f"Invalid {name}")
    return values


def predict(pool, scope, task, values, vaani=False, subject=None):
    sample = checked_input(task, values)
    if task == "recommendation" and (sample["stock"] <= 0 or sample["price"] != CATALOG[sample["item"]]):
        raise ValueError("Recommendation preview requires in-stock catalog items at the synthetic catalog price")
    start = perf_counter()
    provenance = "real" if vaani and scope[0] == "hotel" else "synthetic"
    with scoped(pool, *scope) as db:
        if subject:
            lock_subject(db, scope, subject)
            require_open(db, scope, subject)
        row = db.execute("SELECT * FROM mehmaan_core.brain_models WHERE model_task=%s AND status='active'", (task,)).fetchone()

    def fallback():
        value = baseline(task, [sample], {})[0]
        name = "Neutral acceptance prior" if task == "recommendation" else BASELINES[task]
        return {"task": task, "source": provenance, "prediction": value, "fallback": name,
                "schema": 1, "latency_ms": round((perf_counter()-start)*1000, 2)}
    if not row:
        return fallback()
    try:
        bundle = load_model(row)
    except (OSError, ValueError):
        if not row["previous_model_id"]:
            return fallback()
        try:
            with scoped(pool, *scope) as db:
                previous = model_row(db, row["previous_model_id"], row["previous_model_version"])
            if previous["status"] != "retired" or previous["model_task"] != task or not previous["evaluation_metrics"].get("passed"):
                return fallback()
            bundle = load_model(previous)
        except (OSError, ValueError):
            return fallback()
        row = previous
    with threadpool_limits(limits=1):
        value = bundle["estimator"].predict([sample]).tolist()[0]
        probabilities = bundle["estimator"].predict_proba([sample])[0] if task != "demand" else None
        confidence = float(probabilities.max()) if probabilities is not None else None
        if task == "recommendation":
            value = float(probabilities[1])
    if task == "intent" and confidence < .55:
        value = "abstain"
    elapsed = round((perf_counter()-start)*1000, 2)
    event = uuid4()
    with scoped(pool, *scope) as db:
        if subject:
            lock_subject(db, scope, subject)
            require_open(db, scope, subject)
        db.execute("""
            INSERT INTO mehmaan_core.brain_predictions(prediction_id,scope_kind,scope_id,source,model_id,model_version,
               input_features,eligible_options,predicted_output,uncertainty,inference_ms)
            VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (event, *scope, provenance, row["model_id"], row["version"],
              Jsonb({"schema": 1, "text_length": len(sample)} if task == "intent" else {"schema": 1, **sample}),
              Jsonb([sample["item"]] if task == "recommendation" else []), Jsonb({"value": value}),
              Jsonb({"uncalibrated_score": confidence}) if confidence is not None else None, elapsed))
        if vaani:
            db.execute("SELECT mehmaan_core.publish_memory_event(%s,'prediction.completed',%s)", (uuid4(), event))
        else:
            emit(db, "prediction.completed", event, task)
    return {"id": event, "model_id": row["model_id"], "version": row["version"], "task": task, "schema": 1,
            "source": provenance, "prediction": value, "uncalibrated_score": confidence, "latency_ms": elapsed}
