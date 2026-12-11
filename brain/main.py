"""Scoped CORE API for the Next.js gateway."""
from contextlib import asynccontextmanager
from hmac import compare_digest
import logging
import re
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from psycopg import Error
from psycopg_pool import PoolTimeout

from .config import Settings
from .database import create_pool, scoped
from .learning.api import mount as mount_training
from .memory.api import mount as mount_memory
from .operational_demand import mount as mount_demand
from .learning.governance import mount as mount_governance
from .simulation import mount as mount_simulation

LOG = logging.getLogger("mehmaan.core.api")


@asynccontextmanager
async def lifespan(app):
    app.state.settings = Settings.load()
    app.state.pool = create_pool(app.state.settings)
    app.state.pool.open()
    try:
        yield
    finally:
        app.state.pool.close(timeout=5)


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.exception_handler(Error)
@app.exception_handler(PoolTimeout)
async def database_unavailable(_request, error):
    LOG.warning("database_unavailable class=%s", type(error).__name__)
    return JSONResponse({"error": "CORE database unavailable"}, status_code=503)


def authorize(
    request: Request,
    authorization: Annotated[str, Header()] = "",
    x_core_kind: Annotated[str, Header()] = "",
    x_core_scope: Annotated[str, Header()] = "",
):
    expected = "Bearer " + request.app.state.settings.service_token
    if not compare_digest(authorization.encode(), expected.encode()):
        raise HTTPException(401, "Service authentication required")
    valid = (x_core_kind == "hotel" and x_core_scope == "hotel"
             or x_core_kind == "demo" and re.fullmatch(r"[0-9a-f]{64}", x_core_scope))
    if not valid:
        raise HTTPException(403, "Invalid service scope")
    return x_core_kind, x_core_scope


Scope = Annotated[tuple[str, str], Depends(authorize)]

mount_training(app, authorize)
mount_memory(app, authorize)
mount_demand(app, authorize)
mount_governance(app, authorize)
mount_simulation(app, authorize)


@app.get("/health")
def health(_scope: Scope):
    return {"service": "ready"}


@app.get("/ready")
def ready(request: Request, scope: Scope):
    with scoped(request.app.state.pool, *scope) as db:
        return read_ready(db).fetchone()


def read_ready(db):
    return db.execute("""
        SELECT 'ready' AS service, 'connected' AS database,
          CASE WHEN pulse.seen_at IS NULL THEN 'unobserved'
               WHEN pulse.seen_at > now()-interval '45 seconds' THEN 'online'
               ELSE 'stale' END AS worker,
          pulse.seen_at AS "lastHeartbeat", to_jsonb(queue) AS queue,
          (SELECT count(*) FROM mehmaan_core.training_jobs
           WHERE status='running' AND kind='train' AND lease_until>=now()) AS training,
          (SELECT NOT enabled FROM mehmaan_core.learning_controls) AS paused
        FROM (
          SELECT count(*) FILTER (WHERE status='pending') AS pending,
                 count(*) FILTER (WHERE status='processing') AS processing,
                 count(*) FILTER (WHERE status='failed') AS failed
          FROM mehmaan_core.brain_outbox
        ) queue
        LEFT JOIN mehmaan_core.worker_heartbeat pulse ON true
    """)


@app.get("/summary")
def summary(request: Request, scope: Scope):
    with scoped(request.app.state.pool, *scope) as db:
        with db.pipeline():
            cursors = read_summary(db)
        return summary_payload(cursors)


def read_summary(db):
    return {
        "total": db.execute("SELECT count(*) AS count FROM mehmaan_core.brain_events"),
        "experiences": db.execute("""
            SELECT source,validation_status AS status,count(*) FROM mehmaan_core.brain_experiences
            GROUP BY source,validation_status ORDER BY source,validation_status
        """),
        "queue": db.execute("SELECT status,count(*) FROM mehmaan_core.brain_outbox GROUP BY status"),
        "models": db.execute("SELECT count(*) AS count FROM mehmaan_core.brain_models WHERE status='active'"),
        "operationalMemories": db.execute("""
            SELECT count(*) AS count FROM mehmaan_core.brain_memories
            WHERE memory_type='operational' AND guest_ref IS NULL AND expires_at>now()
        """),
        "activeStayMemory": db.execute("SELECT * FROM mehmaan_core.active_stay_memory_summary()"),
        "lifecycle": db.execute("""
            SELECT CASE q.status WHEN 'pending' THEN 'requested' WHEN 'processing' THEN 'in progress'
                        WHEN 'delivered' THEN 'completed' ELSE 'failed' END AS status,
                count(*) AS count,max(COALESCE(q.delivered_at,q.lease_until-interval '45 seconds',s.closed_at)) AS updated
            FROM mehmaan_core.closed_memory_stays s JOIN mehmaan_core.brain_outbox q ON q.event_id=s.cleanup_event
            GROUP BY q.status ORDER BY q.status
        """),
        "vaani": db.execute("""
            SELECT event_type AS type,count(*) FROM mehmaan_core.brain_events
            WHERE event_type IN ('memory.created','memory.retrieved','memory.expired',
                'preference.confirmed','preference.corrected','recommendation.exposed',
                'recommendation.accepted','recommendation.rejected','interpretation.corrected','prediction.completed',
                'guest.checked_in','guest.session_initialized','guest.checked_out','memory.cleanup_requested',
                'memory.cleanup_completed','memory.cleanup_failed','memory.cleanup_retry')
            GROUP BY event_type ORDER BY event_type
        """),
        "timeline": db.execute("""
            WITH buckets AS (
                SELECT generate_series(date_trunc('minute',now())-interval '59 minutes',
                    date_trunc('minute',now()),interval '1 minute') AS minute
            ), totals AS (
                SELECT date_trunc('minute',occurred_at) AS minute,count(*)
                FROM mehmaan_core.brain_events WHERE occurred_at >= now()-interval '60 minutes' GROUP BY 1
            )
            SELECT buckets.minute,coalesce(totals.count,0) AS count FROM buckets LEFT JOIN totals USING(minute)
            ORDER BY minute
        """),
        "subsystems": db.execute("""
            SELECT redacted_payload->>'subsystem' AS subsystem,count(*) FROM mehmaan_core.brain_events
            WHERE occurred_at >= now()-interval '60 minutes' AND redacted_payload ? 'subsystem' GROUP BY 1 ORDER BY 2 DESC
        """),
        "agentActivity": db.execute("""
            SELECT redacted_payload->>'subsystem' AS agent,event_type AS type,count(*)
            FROM mehmaan_core.brain_events
            WHERE occurred_at >= now()-interval '60 minutes'
              AND redacted_payload->>'subsystem' IN ('vaani','maya','worker')
              AND event_type IN ('turn.received','turn.clarification_requested','turn.response_generated',
                                 'action.confirmation_requested','action.committed','action.failed')
            GROUP BY 1,2 ORDER BY 1,2
        """),
    }


def summary_payload(cursors):
    return {name: (cursor.fetchone()["count"] if name in ("total", "models", "operationalMemories")
                   else cursor.fetchone() if name == "activeStayMemory" else cursor.fetchall())
            for name, cursor in cursors.items()}


@app.get("/activity")
def activity(request: Request, scope: Scope, after: Annotated[int | None, Query(ge=0)] = None):
    with scoped(request.app.state.pool, *scope) as db:
        rows = read_activity(db, after).fetchall()
    return list(reversed(rows)) if after is None else rows


def read_activity(db, after=None):
    order = "ASC" if after is not None else "DESC"
    return db.execute(f"""
            SELECT e.stream_position::text AS cursor,e.event_id AS id,e.event_type AS type,
                e.occurred_at AS time,e.correlation_id AS correlation,e.causation_id AS causation,
                e.source,e.redacted_payload->>'subsystem' AS subsystem,
                e.redacted_payload->'units' AS units,COALESCE(o.status,'recorded') AS status
            FROM mehmaan_core.brain_events e LEFT JOIN mehmaan_core.brain_outbox o USING(event_id)
            WHERE e.stream_position IS NOT NULL AND (%s::bigint IS NULL OR e.stream_position>%s)
            ORDER BY e.stream_position {order} LIMIT 60
    """, (after, after))


@app.get("/experiences")
def experiences(request: Request, scope: Scope, id: UUID | None = None):
    with scoped(request.app.state.pool, *scope) as db:
        rows = read_experiences(db, id).fetchall()
    if id and not rows:
        raise HTTPException(404, "Experience unavailable in this scope")
    return rows


def read_experiences(db, id=None):
    return db.execute("""
            SELECT experience_id AS id,source_event_id AS evidence,learning_task AS task,source,
              validation_status AS status,feature_schema_version AS version,features,labels,outcome,created_at
            FROM mehmaan_core.brain_experiences WHERE (%s::uuid IS NULL OR experience_id=%s)
            ORDER BY created_at DESC LIMIT 30
    """, (id, id))


@app.get("/overview")
def overview(request: Request, scope: Scope):
    with scoped(request.app.state.pool, *scope) as db:
        with db.pipeline():
            health_cursor = read_ready(db)
            summary_cursors = read_summary(db)
            experience_cursor = read_experiences(db)
            activity_cursor = read_activity(db)
        return {"health": health_cursor.fetchone(), "summary": summary_payload(summary_cursors),
                "experiences": experience_cursor.fetchall(),
                "statuses": {str(row["id"]): row["status"] for row in activity_cursor.fetchall()}}
