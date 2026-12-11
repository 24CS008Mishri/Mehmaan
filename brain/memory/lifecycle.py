"""Closed stay checks and bounded outbox cleanup."""
from fastapi import HTTPException
from uuid import uuid4


def lock_subject(db, scope, subject):
    db.execute("SELECT set_config('mehmaan.subject',%s,true), pg_advisory_xact_lock(hashtextextended(%s,0))",
               (subject, ":".join((*scope, subject))))


def require_open(db, scope, subject):
    if scope[0] == "hotel" and db.execute("""
        SELECT 1 FROM mehmaan_core.closed_memory_stays WHERE subject=%s
    """, (subject,)).fetchone():
        raise HTTPException(401, "This guest stay has ended")


def publish(db, name, trace):
    db.execute("SELECT mehmaan_core.stay_lifecycle_event(%s,%s,%s)", (uuid4(), name, trace))


def cleanup(db, scope, event):
    row = db.execute("""
        SELECT subject FROM mehmaan_core.closed_memory_stays WHERE cleanup_event=%s
    """, (event["event_id"],)).fetchone()
    if not row:
        raise ValueError("Cleanup has no committed stay closure")
    lock_subject(db, scope, row["subject"])
    db.execute("DELETE FROM mehmaan_core.brain_memories WHERE guest_ref=%s", (row["subject"],))
    publish(db, "memory.cleanup_completed", event["correlation_id"])


def cleanup_status(db, event_id, status):
    event = db.execute("""
        SELECT correlation_id FROM mehmaan_core.brain_events WHERE event_id=%s AND event_type='memory.cleanup_requested'
    """, (event_id,)).fetchone()
    if event:
        publish(db, "memory.cleanup_failed" if status == "failed" else "memory.cleanup_retry", event["correlation_id"])
