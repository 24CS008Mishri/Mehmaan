"""Bounded leased processing. Run with python -m brain.worker."""
import logging
import signal
from threading import Event
from uuid import uuid4

from psycopg.types.json import Jsonb

from .config import Settings
from .database import create_pool, scoped
from .experiences import extract
from .memory.repository import remember_inventory_outcome
from .memory.lifecycle import cleanup, cleanup_status

MAX_ATTEMPTS = 5
LOG = logging.getLogger("mehmaan.core.worker")


def claim(pool, kind, scope, worker, limit=5):
    with scoped(pool, kind, scope) as db:
        db.execute("""
            INSERT INTO mehmaan_core.worker_heartbeat(scope_kind,scope_id,seen_at)
            VALUES (%s,%s,now()) ON CONFLICT (scope_kind,scope_id) DO UPDATE SET seen_at=excluded.seen_at
        """, (kind, scope))
        expired = db.execute("""
            UPDATE mehmaan_core.brain_outbox SET status='failed',lease_owner=NULL,lease_until=NULL
            WHERE status='processing' AND lease_until <= now() AND retry_count >= %s
            RETURNING event_id
        """, (MAX_ATTEMPTS,)).fetchall()
        for item in expired:
            cleanup_status(db, item["event_id"], "failed")
        return db.execute("""
            WITH ready AS (
                SELECT event_id FROM mehmaan_core.brain_outbox
                WHERE retry_count < %s AND (status='pending' AND next_attempt_at <= now()
                    OR status='processing' AND lease_until <= now())
                ORDER BY next_attempt_at,event_id LIMIT %s FOR UPDATE SKIP LOCKED
            )
            UPDATE mehmaan_core.brain_outbox q
            SET status='processing',lease_owner=%s,lease_until=now()+interval '45 seconds',retry_count=retry_count+1
            FROM ready WHERE q.event_id=ready.event_id RETURNING q.event_id
        """, (MAX_ATTEMPTS, limit, worker)).fetchall()


def process(pool, kind, scope, event_id, worker):
    with scoped(pool, kind, scope) as db:
        assigned = db.execute("""
            SELECT event_id FROM mehmaan_core.brain_outbox WHERE event_id=%s AND status='processing'
                AND lease_owner=%s AND lease_until > now() FOR UPDATE
        """, (event_id, worker)).fetchone()
        if not assigned:
            return False
        event = db.execute("SELECT * FROM mehmaan_core.brain_events WHERE event_id=%s", (event_id,)).fetchone()
        if event["event_type"] == "memory.cleanup_requested":
            cleanup(db, (kind, scope), event)
        evidence = extract(event)
        if evidence:
            stored = db.execute("""
                INSERT INTO mehmaan_core.brain_experiences
                 (experience_id,scope_kind,scope_id,source,source_event_id,outcome_event_id,learning_task,
                  features,feature_schema_version,labels,outcome,validation_status)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,1,%s,%s,%s)
                ON CONFLICT (scope_kind,scope_id,source_event_id,learning_task) DO NOTHING
                RETURNING experience_id
            """, (uuid4(), kind, scope, event["source"], event_id, event_id if evidence.labels else None,
                  evidence.task, Jsonb(evidence.features), Jsonb(evidence.labels) if evidence.labels else None,
                  Jsonb({"evidence": "committed_inventory_movement"}) if evidence.labels else None,
                  evidence.status)).fetchone()
            if stored:
                db.execute("SELECT mehmaan_core.publish_experience(%s)", (stored["experience_id"],))
                if evidence.task == "inventory_demand":
                    remember_inventory_outcome(db, (kind, scope), event, stored["experience_id"], evidence.features["units"])
        db.execute("""
            UPDATE mehmaan_core.brain_outbox SET status='delivered',delivered_at=now(),lease_owner=NULL,lease_until=NULL
            WHERE event_id=%s
        """, (event_id,))
        return True


def retry(pool, kind, scope, event_id, worker):
    with scoped(pool, kind, scope) as db:
        updated = db.execute("""
            UPDATE mehmaan_core.brain_outbox
            SET status=CASE WHEN retry_count >= %s THEN 'failed' ELSE 'pending' END,
                next_attempt_at=now()+make_interval(secs=>power(2,retry_count)::integer),
                lease_owner=NULL,lease_until=NULL
            WHERE event_id=%s AND lease_owner=%s AND status='processing'
            RETURNING status
        """, (MAX_ATTEMPTS, event_id, worker)).fetchone()
        if updated:
            cleanup_status(db, event_id, updated["status"])


def run():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    stop = Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stop.set())
    worker = str(uuid4())
    cursor = ("", "")
    delay = 1
    with create_pool(Settings.load()) as pool:
        LOG.info("worker_started")
        while not stop.is_set():
            try:
                with pool.connection() as db:
                    scopes = db.execute("""
                        SELECT scope_kind,scope_id FROM mehmaan_core.worker_scopes
                        WHERE (scope_kind,scope_id) > (%s::text,%s::text) ORDER BY scope_kind,scope_id LIMIT 25
                    """, cursor).fetchall()
                for row in scopes:
                    if stop.is_set():
                        break
                    cursor = (row["scope_kind"], row["scope_id"])
                    with scoped(pool, *cursor) as db:
                        db.execute("SELECT mehmaan_core.expire_memories()")
                    for item in claim(pool, *cursor, worker):
                        if stop.is_set():
                            break
                        try:
                            process(pool, *cursor, item["event_id"], worker)
                        except Exception as error:
                            LOG.warning("processing_failed class=%s", type(error).__name__)
                            retry(pool, *cursor, item["event_id"], worker)
                if not scopes:
                    cursor = ("", "")
                delay = 1
            except Exception as error:
                LOG.warning("worker_unavailable class=%s", type(error).__name__)
                delay = min(delay * 2, 30)
            stop.wait(delay)


if __name__ == "__main__":
    run()
