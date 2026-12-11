from uuid import uuid4

from psycopg.types.json import Jsonb

from ..database import scoped
from ..memory.dataset_adapter import readiness, recommendation_examples


def emit(db, event, trace, key):
    db.execute("SELECT mehmaan_core.publish_training_event(%s,%s,%s)", (event, trace, key))


def lock_scope(db, scope):
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,49026))", (":".join(scope),))


def submit(pool, scope, request_id, kind, payload):
    with scoped(pool, *scope) as db:
        lock_scope(db, scope)
        existing = db.execute("SELECT job_id,kind,request FROM mehmaan_core.training_jobs WHERE job_id=%s", (request_id,)).fetchone()
        if existing:
            if existing["kind"] != kind or existing["request"] != payload:
                raise ValueError("Submission key already used for different inputs")
            return existing["job_id"]
        queued = db.execute("SELECT count(*) AS n FROM mehmaan_core.training_jobs WHERE status IN ('queued','running')").fetchone()["n"]
        recent = db.execute("""
            SELECT count(*) AS n FROM mehmaan_core.training_jobs WHERE created_at>now()-interval '1 minute'
        """).fetchone()["n"]
        if queued >= 3 or recent >= 8:
            raise ValueError("Training scope is at its queue or submission limit")
        if kind == "train" and not db.execute("""
            SELECT 1 FROM mehmaan_core.brain_datasets WHERE dataset_id=%s AND version=1 AND real_samples=0
                AND generator_configuration->>'generator'='1'
        """, (payload["dataset_id"],)).fetchone():
            raise ValueError("Synthetic dataset not found in this scope")
        if kind == "train" and payload.get("include_feedback") and not readiness(recommendation_examples(db, scope))["ready"]:
            raise ValueError("Insufficient compatible explicit feedback for a candidate")
        if kind == "evaluation" and not db.execute("""
            SELECT 1 FROM mehmaan_core.brain_models WHERE model_id=%s AND version=%s
        """, (payload["model_id"], payload["version"])).fetchone():
            raise ValueError("Model version not found in this scope")
        db.execute("""
            INSERT INTO mehmaan_core.training_jobs(job_id,scope_kind,scope_id,kind,request) VALUES(%s,%s,%s,%s,%s)
        """, (request_id, *scope, kind, Jsonb(payload)))
        emit(db, "training.progress", request_id, "queued:" + kind)
    return request_id


def claim(pool, scope, worker):
    with scoped(pool, *scope) as db:
        lock_scope(db, scope)
        db.execute("""
            UPDATE mehmaan_core.training_jobs SET status=CASE WHEN cancel_requested THEN 'cancelled' ELSE 'failed' END,
              stage=CASE WHEN cancel_requested THEN 'cancelled' ELSE 'lease-exhausted' END,
              worker=NULL,lease_until=NULL,updated_at=now()
            WHERE status='running' AND lease_until<now() AND (attempts>=3 OR cancel_requested)
        """)
        if db.execute("SELECT 1 FROM mehmaan_core.training_jobs WHERE status='running' AND lease_until>=now()").fetchone():
            return None
        return db.execute("""
            WITH available AS (
                SELECT job_id FROM mehmaan_core.training_jobs
                WHERE status='queued' OR (status='running' AND lease_until<now())
                ORDER BY (status='running') DESC,created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
            UPDATE mehmaan_core.training_jobs j SET status='running',worker=%s,stage='starting',
                 lease_until=now()+interval '180 seconds',attempts=attempts+1,updated_at=now()
            FROM available WHERE j.job_id=available.job_id RETURNING j.*
        """, (worker,)).fetchone()


def cancel(pool, scope, job):
    with scoped(pool, *scope) as db:
        return db.execute("""
            UPDATE mehmaan_core.training_jobs SET cancel_requested=true,
             stage=CASE WHEN status='queued' THEN 'cancelled' ELSE stage END,
             status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated_at=now()
            WHERE job_id=%s AND status IN ('queued','running') RETURNING job_id
        """, (job,)).fetchone()


class JobStopped(Exception):
    pass


def own_job(db, job, worker):
    row = db.execute("""
        SELECT job_id,cancel_requested FROM mehmaan_core.training_jobs
        WHERE job_id=%s AND worker=%s AND status='running' AND lease_until>now() FOR UPDATE
    """, (job, worker)).fetchone()
    if not row or row["cancel_requested"]:
        raise JobStopped()


def checkpoint(pool, scope, job, worker, stage, event="training.progress", units=None, progress=None):
    with scoped(pool, *scope) as db:
        own_job(db, job, worker)
        db.execute("""
            UPDATE mehmaan_core.training_jobs SET stage=%s,units=coalesce(%s,units),
                result=result||%s::jsonb,lease_until=now()+interval '180 seconds',updated_at=now() WHERE job_id=%s
        """, (stage, units, Jsonb(progress or {}), job))
        emit(db, event, job, stage)


def fail(pool, scope, job, worker, stage, cancelled):
    with scoped(pool, *scope) as db:
        status = "cancelled" if cancelled else "failed"
        result = db.execute("""
            UPDATE mehmaan_core.training_jobs SET status=%s,worker=NULL,lease_until=NULL,updated_at=now(),
                result=result||%s::jsonb WHERE job_id=%s AND worker=%s AND status='running' RETURNING job_id
        """, (status, Jsonb({"reason": stage}), job, worker)).fetchone()
        if result and not cancelled:
            emit(db, "training.failed", job, "failed")


def new_worker():
    return uuid4()
