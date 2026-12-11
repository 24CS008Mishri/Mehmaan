"""Structured, expiring memory within a trusted service scope and subject."""
from contextlib import contextmanager
from uuid import uuid4

from psycopg.types.json import Jsonb

from ..database import scoped
from .lifecycle import lock_subject, require_open

FIELDS = """memory_id AS id,memory_type AS type,memory_key AS key,structured_content AS content,
    evidence,evidence_event_id AS related_event,source,consent_basis,review_status,version,
    created_at,updated_at,expires_at,last_retrieved_at,retrieval_reason"""


def source(scope):
    return "synthetic" if scope[0] == "demo" else "real"


def event(db, name, trace=None):
    identifier = uuid4()
    db.execute("SELECT mehmaan_core.publish_memory_event(%s,%s,%s)", (identifier, name, trace or identifier))
    return identifier


@contextmanager
def subject_transaction(pool, scope, subject):
    with scoped(pool, *scope) as db:
        lock_subject(db, scope, subject)
        require_open(db, scope, subject)
        expired = db.execute("""
            DELETE FROM mehmaan_core.brain_memories WHERE guest_ref=%s AND expires_at<=now()
            RETURNING memory_id
        """, (subject,)).fetchall()
        if expired:
            event(db, "memory.expired")
        yield db


def find(db, subject, key):
    return db.execute(f"""
        SELECT {FIELDS} FROM mehmaan_core.brain_memories WHERE guest_ref=%s
          AND memory_key=%s AND expires_at>now() AND review_status='approved'
    """, (subject, key)).fetchone()


def list_memories(db, subject):
    return db.execute(f"""
        SELECT {FIELDS} FROM mehmaan_core.brain_memories
        WHERE guest_ref=%s AND expires_at>now() AND review_status='approved' AND memory_type<>'conversation'
        ORDER BY (memory_key='consent') DESC,updated_at DESC,memory_id LIMIT 80
    """, (subject,)).fetchall()


def save(db, scope, subject, key, kind, content, evidence, basis, ttl, related=None):
    previous = find(db, subject, key)
    if previous and previous["content"] == content and previous["evidence"] == evidence:
        return previous
    publication = event(db, "memory.updated" if previous else "memory.created", related)
    origin = related or publication
    return db.execute(f"""
        INSERT INTO mehmaan_core.brain_memories(memory_id,scope_kind,scope_id,guest_ref,memory_key,memory_type,
            source,structured_content,evidence,evidence_event_id,confidence,consent_basis,review_status,expires_at)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,1,%s,'approved',now()+%s*interval '1 second')
        ON CONFLICT(scope_kind,scope_id,guest_ref,memory_key) WHERE memory_key IS NOT NULL
        DO UPDATE SET structured_content=excluded.structured_content,evidence=excluded.evidence,
            evidence_event_id=excluded.evidence_event_id,updated_at=now(),expires_at=excluded.expires_at,
            version=brain_memories.version+1,last_retrieved_at=NULL,retrieval_reason=NULL
        RETURNING {FIELDS}
    """, (uuid4(), *scope, subject, key, kind, source(scope), Jsonb(content), Jsonb(evidence), origin, basis, ttl)).fetchone()


def retrieved(db, row, reason, trace):
    event(db, "memory.retrieved", trace)
    db.execute("""
        UPDATE mehmaan_core.brain_memories SET last_retrieved_at=now(),retrieval_reason=%s WHERE memory_id=%s
    """, (reason, row["id"]))
    return {**row, "retrieval_reason": reason}


def experience(db, scope, related, task, features, labels, outcome):
    identifier = uuid4()
    db.execute("""
        INSERT INTO mehmaan_core.brain_experiences(experience_id,scope_kind,scope_id,source,source_event_id,
          learning_task,features,feature_schema_version,labels,outcome,validation_status)
        VALUES(%s,%s,%s,%s,%s,%s,%s,1,%s,%s,'validated')
    """, (identifier, *scope, source(scope), related, task, Jsonb(features), Jsonb(labels), Jsonb(outcome)))
    event(db, "experience.validated", related)
    return identifier


def remember_inventory_outcome(db, scope, origin, evidence, units):
    """Persist a bounded, non-guest operational observation from committed PAL."""
    stored = db.execute("""
        INSERT INTO mehmaan_core.brain_memories(memory_id,scope_kind,scope_id,memory_type,source,
            structured_content,evidence,evidence_event_id,confidence,consent_basis,review_status,expires_at)
        VALUES(%s,%s,%s,'operational',%s,%s,%s,%s,1,'committed_operational_telemetry','approved',now()+interval '7 days')
        ON CONFLICT (memory_id) DO NOTHING RETURNING memory_id
    """, (evidence, *scope, origin["source"], Jsonb({"observation": "inventory_consumed", "units": units}),
          Jsonb({"basis": "Committed inventory movement", "experience": str(evidence)}), origin["event_id"])).fetchone()
    if stored:
        event(db, "memory.created", origin["correlation_id"])
