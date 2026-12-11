"""VAANI memory gateway. Subject and scope are provided by authenticated PAL."""
import re
from typing import Literal
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from .repository import event, experience, find, list_memories, retrieved, save, source, subject_transaction
from ..learning.registry import predict

DAY = 86400
KEY = r"^[a-z0-9][a-z0-9_-]{0,63}$"
DIGEST = r"^[a-f0-9]{64}$"
LOCALES = ("en-IN", "hi-IN", "gu-IN", "hi-IN-x-hinglish")


class Option(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=KEY)
    price: int = Field(ge=0, le=100000000)
    stock: int = Field(gt=0, le=1000000)
    prediction: UUID | None = None
    version: int | None = Field(default=None, ge=1)
    score: float | None = Field(default=None, ge=0, le=1)


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["list", "consent", "preference", "delete", "retrieve", "exposure", "feedback", "observe",
                "preview", "teach", "delivered", "knowledge"]
    enabled: bool | None = None
    context: UUID | None = None
    key: str | None = Field(default=None, pattern=KEY)
    value: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,64}$")
    id: UUID | None = None
    locale: Literal["en-IN", "hi-IN", "gu-IN", "hi-IN-x-hinglish"] = "en-IN"
    phrase: str | None = Field(default=None, pattern=DIGEST)
    canonical: str | None = Field(default=None, pattern=r"^[a-z0-9_-]+:[1-9][0-9]?$", max_length=68)
    initial: str | None = Field(default=None, pattern=r"^[a-z0-9_-]+:[1-9][0-9]?$", max_length=68)
    model_version: int | None = Field(default=None, ge=1)
    disposition: Literal["accepted", "rejected", "selected", "misunderstood", "amended", "confirmed"] | None = None
    options: list[Option] = Field(default_factory=list, max_length=12)
    shown: list[str] = Field(default_factory=list, max_length=4)
    fallback: Literal["persona unavailable", "model unavailable", "shadow", "incompatible features", "baseline"] | None = None
    recommendation: bool = False


class LinguisticEvidence(BaseModel):
    """Text-free labels for reviewed evidence. A label alone cannot authorize fitting."""
    model_config = ConfigDict(extra="forbid")
    schema_version: Literal[1] = 1
    reason: Literal["misinterpretation", "changed_choice", "unavailable_product", "missing_context", "transcription_error", "confirmed"]
    intent: Literal["order"] = "order"
    item: str = Field(pattern=KEY)
    quantity: int = Field(ge=1, le=99)


def correction_evidence(canonical, reason):
    item, quantity = canonical.split(":", 1)
    return LinguisticEvidence(reason=reason, item=item, quantity=int(quantity)).model_dump()


def require(ok, status=422, detail="Incomplete memory request"):
    if not ok:
        raise HTTPException(status, detail)


def snapshot(rows, sandbox, context=None):
    token = str(context) if context else None
    visible = [row for row in rows if not (row["key"] and row["key"].startswith("offer-")) or
               row["content"].get("context") == token]
    return {"memories": [{**row, "content": {key: value for key, value in row["content"].items() if key != "context"}}
                         for row in visible], "sandbox": sandbox,
            "enabled": any(row["key"] == "consent" for row in rows)}


def preference(db, scope, subject, body, basis, ttl):
    require(body.key in ("item", "language") and body.value and
            (body.key == "item" or body.value in LOCALES))
    key = "preference-" + body.key
    previous = find(db, subject, key)
    if previous and previous["content"]["value"] == body.value:
        return previous
    name = "preference.corrected" if previous else "preference.confirmed"
    trace = event(db, name)
    return save(db, scope, subject, key, "preference", {"kind": body.key, "value": body.value},
                {"basis": "Explicitly selected by the guest" if not basis.startswith("sandbox")
                 else "Explicitly selected in the teaching sandbox"}, basis, ttl, trace)


def exposure(db, scope, subject, body, basis):
    require(body.id and body.shown and len(set(body.shown)) == len(body.shown) and
            len({option.id for option in body.options}) == len(body.options) and
            set(body.shown) <= {option.id for option in body.options})
    key = "offer-" + body.id.hex
    if existing := find(db, subject, key):
        return existing
    trace = event(db, "recommendation.generated", body.id)
    return save(db, scope, subject, key, "episodic", {
        "eligible": [item.model_dump(mode="json", exclude_none=True) for item in body.options],
        "shown": body.shown, "schema": 1, "fallback": body.fallback, "delivered": False,
        "context": str(body.context) if body.context else None,
        "constraints": ["PAL catalog, availability and requested quantity", "Unrestricted single-category request"]
    }, {"basis": "VAANI recommendation", "generated": str(trace)}, basis, 600, trace)


def delivered(db, subject, identifier, context):
    require(identifier)
    record = find(db, subject, "offer-" + identifier.hex)
    require(record and record["content"].get("context") == (str(context) if context else None), 404, "Recommendation unavailable")
    if not record["content"]["delivered"]:
        trace = event(db, "recommendation.exposed", identifier)
        db.execute("""
          UPDATE mehmaan_core.brain_memories SET
            structured_content=jsonb_set(structured_content,'{delivered}','true'),
            evidence_event_id=%s,updated_at=now(),version=version+1 WHERE memory_id=%s
        """, (trace, record["id"]))
    return {"delivered": True}


def feedback(db, scope, subject, body, basis, ttl):
    require(body.id and body.value and body.disposition in ("accepted", "rejected", "selected"))
    record = find(db, subject, "offer-" + body.id.hex)
    require(record and record["content"].get("context") == (str(body.context) if body.context else None)
            and record["content"]["delivered"] and body.value in record["content"]["shown"], 404, "Recommendation unavailable")
    key = "feedback-" + body.id.hex + "-" + body.value
    # Long catalog IDs are allowed by PAL, but are kept out of the memory key.
    from hashlib import sha256
    key = "feedback-" + sha256(key.encode()).hexdigest()
    if previous := find(db, subject, key):
        return previous
    label = "rejected" if body.disposition == "rejected" else "accepted"
    trace = event(db, "recommendation." + label, body.id)
    item = next(option for option in record["content"]["eligible"] if option["id"] == body.value)
    prediction = item.get("prediction") if scope[0] == "demo" else None
    identifier = uuid4()
    db.execute("""
        INSERT INTO mehmaan_core.brain_feedback(feedback_id,scope_kind,scope_id,source,prediction_id,event_id,
          disposition,validation_status,occurred_at)
        VALUES(%s,%s,%s,%s,%s,%s,%s,'validated',now())
    """, (identifier, *scope, source(scope), prediction, trace, label))
    features = None
    if prediction:
        reference = db.execute("""
            SELECT input_features FROM mehmaan_core.brain_predictions
            WHERE prediction_id=%s AND source='synthetic' AND input_features->>'item'=%s
        """, (prediction, body.value)).fetchone()
        if reference:
            features = reference["input_features"]
    eligible = bool(features and body.disposition in ("accepted", "rejected"))
    result = experience(db, scope, trace, "recommendation_feedback", features or {"schema": 1},
                        {"disposition": body.disposition}, {"eligible_for_fitting": eligible,
                         "reason": "Development candidate only" if eligible else "No compatible reviewed feature and explicit label pair"})
    return save(db, scope, subject, key, "episodic", {"item": body.value, "disposition": body.disposition},
                {"basis": "Response to a specific shown option", "feedback": str(identifier),
                 "experience": str(result), "exposure": str(record["id"])}, basis, ttl, trace)


def correction_key(body):
    return f"correction-{body.locale}-{body.phrase}"


def teach(db, scope, subject, body, basis, ttl):
    require(body.id and body.canonical and body.disposition in ("misunderstood", "amended", "confirmed"))
    observed = find(db, subject, "preview-" + body.id.hex)
    require(observed and observed["content"].get("context") == (str(body.context) if body.context else None),
            404, "Preview expired or unavailable")
    original = observed["content"]
    key = f"correction-{original['locale']}-{original['phrase']}"
    if body.disposition == "amended":
        save(db, scope, subject, "amendment-" + body.id.hex, "episodic",
             {"initial": original.get("initial"), "updated": body.canonical},
             {"basis": "Guest or teacher changed their choice", "linguistic": correction_evidence(body.canonical, "changed_choice")}, basis, 600)
        return {"status": "amendment", "eligible": False}
    if body.disposition != "misunderstood" or original.get("initial") == body.canonical:
        return {"status": "confirmed", "eligible": False}
    if previous := find(db, subject, key):
        require(previous["content"]["canonical"] == body.canonical, 409, "Conflicting example. Delete the earlier correction to replace it.")
        return {"status": "validated", "memory": previous, "eligible": False}
    trace = event(db, "interpretation.corrected", body.id)
    evidence = correction_evidence(body.canonical, "misinterpretation")
    result = experience(db, scope, trace, "interpretation_correction", {"locale": original["locale"]},
                        evidence, {"eligible_for_fitting": False, "reason": "Exact phrase digest is not a text training input"})
    db.execute("""
        INSERT INTO mehmaan_core.brain_feedback(feedback_id,scope_kind,scope_id,source,event_id,disposition,
          correction,validation_status,occurred_at)
        VALUES(%s,%s,%s,%s,%s,'corrected',%s,'validated',now())
    """, (uuid4(), *scope, source(scope), trace, Jsonb({"intent": "order"})))
    memory = save(db, scope, subject, key, "procedural",
                  {"canonical": body.canonical, "initial": original.get("initial"), "locale": original["locale"],
                   "model_version": original.get("model_version")},
                  {"basis": "Explicit correction with PAL-validated catalog item and quantity",
                   "experience": str(result)}, basis, ttl, trace)
    return {"status": "validated", "memory": memory, "eligible": False}


def mount(app, authorize):
    @app.post("/vaani/memory")
    def memory(body: Command, request: Request, scope=Depends(authorize)):
        subject = request.headers.get("x-core-subject", "")
        audience = request.headers.get("x-core-audience")
        sandbox = audience == "teaching"
        require(re.fullmatch(DIGEST, subject) and (audience == "guest" or sandbox and scope[0] == "demo"), 403)
        basis = "sandbox_explicit" if sandbox else "explicit_stay_opt_in"
        ttl = DAY if sandbox or scope[0] == "demo" else 7 * DAY
        with subject_transaction(request.app.state.pool, scope, subject) as db:
            consent = find(db, subject, "consent")
            if body.op == "list":
                return snapshot(list_memories(db, subject), sandbox, body.context)
            if body.op == "consent":
                require(not sandbox and body.enabled is not None)
                if body.enabled:
                    save(db, scope, subject, "consent", "consent", {"enabled": True},
                         {"basis": "Guest opted in"}, basis, ttl)
                else:
                    if db.execute("DELETE FROM mehmaan_core.brain_memories WHERE guest_ref=%s", (subject,)).rowcount:
                        event(db, "memory.deleted")
                return snapshot(list_memories(db, subject), sandbox, body.context)
            if body.op == "retrieve":
                if not (sandbox or consent):
                    return {"enabled": False}
                preferred = (find(db, subject, "preference-item") or find(db, subject, "observed-item")) if body.recommendation else None
                correction = find(db, subject, correction_key(body)) if body.phrase else None
                return {"enabled": True,
                        "preference": retrieved(db, preferred, "Exact catalog preference for recommendation", body.id) if preferred else None,
                        "correction": retrieved(db, correction, "Exact normalized phrase and locale", body.id) if correction else None}
            require(sandbox or consent, 409, "Enable stay personalization to use guest memory")
            if body.op == "delete":
                require(body.id)
                deleted = db.execute("""
                    DELETE FROM mehmaan_core.brain_memories WHERE guest_ref=%s AND memory_id=%s
                      AND memory_type IN ('preference','procedural')
                """, (subject, body.id)).rowcount
                require(deleted, 404, "Memory unavailable")
                event(db, "memory.deleted")
                return snapshot(list_memories(db, subject), sandbox, body.context)
            if body.op == "preference":
                return preference(db, scope, subject, body, basis, ttl)
            if body.op == "knowledge":
                require(body.key in ("checkin", "checkout", "facilities", "dining", "transport"))
                key = "knowledge-" + body.key
                record = find(db, subject, key) or save(db, scope, subject, key, "semantic",
                    {"reference": "property-guide", "topic": body.key, "guide_schema": 1},
                    {"basis": "Authoritative property guide lookup"}, basis, ttl)
                return retrieved(db, record, "Structured hotel guide topic matched", body.id)
            if body.op == "exposure":
                return exposure(db, scope, subject, body, basis)
            if body.op == "delivered":
                return delivered(db, subject, body.id, body.context)
            if body.op == "feedback":
                return feedback(db, scope, subject, body, basis, ttl)
            if body.op == "preview":
                require(body.id and body.phrase)
                return save(db, scope, subject, "preview-" + body.id.hex, "conversation",
                            {"phrase": body.phrase, "locale": body.locale, "initial": body.initial,
                             "context": str(body.context) if body.context else None,
                             "model_version": body.model_version}, {"basis": "PAL interpretation preview"}, basis, 600)
            if body.op == "teach":
                return teach(db, scope, subject, body, basis, ttl)
            require(body.op == "observe" and body.id and body.value)
            order = save(db, scope, subject, "order-" + body.id.hex, "episodic", {"item": body.value},
                         {"basis": "Confirmed PAL order"}, basis, ttl)
            recent = db.execute("""
                SELECT memory_id,structured_content->>'item' AS item FROM mehmaan_core.brain_memories
                WHERE guest_ref=%s AND memory_key LIKE 'order-%%' AND expires_at>now()
                ORDER BY created_at DESC,memory_id LIMIT 3
            """, (subject,)).fetchall()
            if len(recent) == 3 and len({row["item"] for row in recent}) == 1:
                save(db, scope, subject, "observed-item", "preference",
                     {"kind": "item", "value": recent[0]["item"], "observed": True},
                     {"basis": "Three consecutive confirmed orders", "orders": [str(row["memory_id"]) for row in recent]},
                     basis, min(ttl, DAY))
            elif db.execute("DELETE FROM mehmaan_core.brain_memories WHERE guest_ref=%s AND memory_key='observed-item'",
                            (subject,)).rowcount:
                event(db, "memory.deleted")
            return order

    @app.post("/vaani/predict")
    def predict_for_vaani(body: Prediction, request: Request, scope=Depends(authorize)):
        require(scope[0] == "demo" or body.task == "intent", 403)
        subject = request.headers.get("x-core-subject", "")
        if scope[0] == "hotel":
            require(re.fullmatch(DIGEST, subject) and request.headers.get("x-core-audience") == "guest", 403)
        try:
            return predict(request.app.state.pool, scope, body.task, body.features, vaani=True,
                           subject=subject if scope[0] == "hotel" else None)
        except ValueError as error:
            raise HTTPException(422, str(error)) from None


class Prediction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task: Literal["intent", "recommendation"]
    features: dict[str, str | int | bool] = Field(max_length=7)
