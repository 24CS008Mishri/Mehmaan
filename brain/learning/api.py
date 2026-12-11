from typing import Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ..database import scoped
from .datasets import HotelConfig
from .queue import cancel, submit
from .storage import load_model
from ..memory.dataset_adapter import readiness, recommendation_examples

Task = Literal["intent", "recommendation", "demand", "anomaly"]


class RequestData(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Submission(RequestData):
    key: UUID
    kind: Literal["dataset", "train", "evaluation"]
    config: HotelConfig | None = None
    dataset_id: UUID | None = None
    tasks: list[Task] = Field(default_factory=list, max_length=4)
    model_id: UUID | None = None
    version: int = Field(default=1, ge=1, le=10000)
    include_feedback: bool = False

    def payload(self):
        if self.kind == "dataset" and self.config:
            return self.config.model_dump()
        if self.kind == "train" and self.dataset_id and self.tasks and len(set(self.tasks)) == len(self.tasks):
            if self.include_feedback and self.tasks != ["recommendation"]:
                raise ValueError("Feedback updates support the recommendation family")
            return {"dataset_id": str(self.dataset_id), "tasks": self.tasks}
        if self.kind == "evaluation" and self.model_id:
            return {"model_id": str(self.model_id), "version": self.version}
        raise ValueError("Complete the fields required for this job")


class Cancel(RequestData):
    job_id: UUID


class ModelChange(RequestData):
    model_id: UUID
    version: int = Field(ge=1, le=10000)
    action: Literal["approve", "activate", "reject", "rollback"]
    reason: str | None = Field(default=None, min_length=3, max_length=240)


class Inference(RequestData):
    task: Task
    features: dict[str, str | int | float | bool]


def mount(app, authorize):
    @app.get("/lab")
    def lab(request: Request, scope=Depends(authorize)):
        with scoped(request.app.state.pool, *scope) as db:
            with db.pipeline():
                jobs = db.execute("""
                  SELECT job_id,kind,status,stage,units,result,attempts,cancel_requested,created_at,updated_at
                  FROM mehmaan_core.training_jobs ORDER BY created_at DESC LIMIT 30
                """)
                datasets = db.execute("""
                  SELECT dataset_id,version,synthetic_samples,checksum,splits,lineage,generator_configuration,created_at,
                    parent_dataset_id,parent_dataset_version
                  FROM mehmaan_core.brain_datasets WHERE real_samples=0 AND generator_configuration->>'generator'='1'
                  ORDER BY created_at DESC LIMIT 20
                """)
                models = db.execute("""
                  SELECT m.model_id,m.version,m.model_task,m.algorithm,m.dataset_id,m.status,m.previous_model_id,
                    m.artifact_checksum,m.serializer,m.dependency_metadata,m.evaluation_metrics,m.created_at,r.hyperparameters,m.training_run_id,
                    (SELECT avg(p.inference_ms) FROM mehmaan_core.brain_predictions p
                       WHERE p.model_id=m.model_id AND p.model_version=m.version) AS average_latency,
                    (SELECT coalesce(jsonb_agg(report),'[]') FROM
                       (SELECT split,evaluated_at,passed,results FROM mehmaan_core.brain_evaluations e
                        WHERE e.candidate_id=m.model_id AND e.candidate_version=m.version
                        ORDER BY evaluated_at DESC LIMIT 5) report) AS history
                  FROM mehmaan_core.brain_models m JOIN mehmaan_core.brain_training_runs r ON r.run_id=m.training_run_id
                  ORDER BY m.created_at DESC LIMIT 30
                """)
            jobs, datasets, models = jobs.fetchall(), datasets.fetchall(), models.fetchall()
            feedback = readiness(recommendation_examples(db, scope))
        for row in models:
            if row["status"] in ("active", "candidate", "approved"):
                try:
                    load_model(row)
                    row["artifact_ready"] = True
                except (OSError, ValueError):
                    row["artifact_ready"] = False
        return {"jobs": jobs, "datasets": datasets, "models": models, "feedback": feedback}

    @app.post("/lab/jobs", status_code=202)
    def submit_job(body: Submission, request: Request, scope=Depends(authorize)):
        try:
            payload = body.payload()
            if body.include_feedback:
                if body.kind != "train":
                    raise ValueError("Feedback can be used only for training")
                payload["include_feedback"] = True
            return {"job_id": submit(request.app.state.pool, scope, body.key, body.kind, payload)}
        except ValueError as error:
            raise HTTPException(409, str(error)) from None

    @app.post("/lab/cancel")
    def cancel_job(body: Cancel, request: Request, scope=Depends(authorize)):
        if not cancel(request.app.state.pool, scope, body.job_id):
            raise HTTPException(404, "Active job unavailable in this scope")
        return {"cancel_requested": True}

    @app.post("/lab/models")
    def control_model(body: ModelChange, request: Request, scope=Depends(authorize)):
        from .registry import change_model
        actor = request.headers.get("x-core-actor", "")
        if len(actor) != 64 or any(character not in "0123456789abcdef" for character in actor):
            raise HTTPException(403, "An authorized staff actor is required")
        try:
            return change_model(request.app.state.pool, scope, body.model_id, body.version, body.action, actor, body.reason)
        except ValueError as error:
            raise HTTPException(409, str(error)) from None
        except OSError:
            raise HTTPException(409, "Local artifact unavailable") from None

    @app.post("/lab/predict")
    def inference(body: Inference, request: Request, scope=Depends(authorize)):
        from .registry import predict
        try:
            return predict(request.app.state.pool, scope, body.task, body.features)
        except ValueError as error:
            raise HTTPException(422, str(error)) from None
