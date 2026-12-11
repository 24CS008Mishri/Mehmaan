"""Staff controls for scoped learning and failed cleanup recovery."""
from typing import Literal
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict

from ..database import scoped
from .continuous import activity, eligibility, monitoring
from .queue import lock_scope


class Control(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["pause", "resume", "recover_cleanup"]
    event_id: UUID | None = None


def staff(request):
    actor = request.headers.get("x-core-actor", "")
    if len(actor) != 64 or any(value not in "0123456789abcdef" for value in actor):
        raise HTTPException(403, "Authorized staff required")
    return actor


def mount(app, authorize):
    @app.get("/governance")
    def report(request: Request, scope=Depends(authorize)):
        with scoped(request.app.state.pool, *scope) as db:
            _, eligible = eligibility(db, scope)
            settings = db.execute("SELECT enabled,next_check,decision FROM mehmaan_core.learning_controls").fetchone()
            audit = db.execute("SELECT * FROM mehmaan_core.governance_audit_view()").fetchall()
            cleanup = db.execute("""SELECT q.event_id,q.status,q.retry_count,q.committed_at
                FROM mehmaan_core.brain_outbox q JOIN mehmaan_core.closed_memory_stays s ON s.cleanup_event=q.event_id
                WHERE q.status='failed' ORDER BY q.committed_at DESC LIMIT 30""").fetchall()
            return {"settings": settings, "eligibility": eligible, "audit": audit, "cleanup": cleanup,
                "monitoring": monitoring(db), "scheduler_scope": scope[0]}

    @app.post("/governance")
    def command(body: Control, request: Request, scope=Depends(authorize)):
        actor = staff(request)
        with scoped(request.app.state.pool, *scope) as db:
            lock_scope(db, scope)
            trace = uuid4()
            if body.action == "recover_cleanup":
                if scope != ("hotel", "hotel") or not body.event_id:
                    raise HTTPException(403, "Hotel cleanup recovery requires a closed-stay job")
                row = db.execute("""UPDATE mehmaan_core.brain_outbox q
                    SET status='pending',retry_count=0,next_attempt_at=now()
                    WHERE q.event_id=%s AND q.status='failed' AND EXISTS(
                        SELECT 1 FROM mehmaan_core.closed_memory_stays s WHERE s.cleanup_event=q.event_id)
                    RETURNING q.event_id""", (body.event_id,)).fetchone()
                if not row:
                    raise HTTPException(409, "This cleanup job is no longer eligible for recovery")
                resource, event, state = str(body.event_id), "memory.cleanup_retried", {"status": "pending"}
            else:
                enabled = body.action == "resume"
                if body.event_id or scope[0] != "demo":
                    raise HTTPException(409, "Automatic training currently accepts isolated synthetic feedback only")
                changed = db.execute("""INSERT INTO mehmaan_core.learning_controls(scope_kind,scope_id,enabled)
                    VALUES(%s,%s,%s) ON CONFLICT(scope_kind,scope_id) DO UPDATE
                    SET enabled=EXCLUDED.enabled,next_check=now() WHERE learning_controls.enabled<>EXCLUDED.enabled
                    RETURNING enabled""", (*scope, enabled)).fetchone()
                if not changed:
                    return {"enabled": enabled}
                resource, event, state = "automatic-learning", "learning.resumed" if enabled else "learning.paused", {"enabled": enabled}
            db.execute("""INSERT INTO mehmaan_core.brain_governance_audit
                (audit_id,scope_kind,scope_id,authorized_actor_ref,action,resource_ref,reason,new_state)
                VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""", (trace, *scope, actor, body.action, resource,
                "Authorized staff governance action", Jsonb(state)))
            activity(db, event, trace, str(trace))
            return state
