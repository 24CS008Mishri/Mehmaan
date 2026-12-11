import logging
import signal
from time import monotonic
from threading import Event
from uuid import UUID, uuid4

from psycopg.types.json import Jsonb

from ..config import Settings
from ..database import create_pool, scoped
from ..hotel_layout import VERSION
from ..memory.dataset_adapter import readiness, recommendation_examples
from .datasets import FEATURES, HotelConfig, generate, snapshot_bytes, validate
from .models import evaluate, fit
from .queue import JobStopped, checkpoint, claim, emit, fail, new_worker, own_job
from .registry import model_row, read_dataset, register, save_evaluation
from .storage import dataset_path, encoded_model, load_model, model_path, publish
from .continuous import activity, pinned_examples, record_outcomes, schedule

LOG = logging.getLogger("mehmaan.training")


def finish(db, job, result, units):
    db.execute("""
       UPDATE mehmaan_core.training_jobs SET status='completed',stage='completed',units=%s,result=%s,
          worker=NULL,lease_until=NULL,updated_at=now() WHERE job_id=%s
    """, (units, Jsonb(result), job))


def generate_job(pool, scope, job, worker, step):
    job_id = job["job_id"]
    step("generating", "dataset.generation_started")
    dataset = generate(
        HotelConfig.model_validate(job["request"]),
        lambda day, episode: step(f"generating:{day}", units=day, progress={"episode": episode}),
        lambda: step("validating"),
    )
    counts = dataset["manifest"]
    units = sum(row["count"] for row in counts.values())
    checksum = publish(dataset_path(job_id), snapshot_bytes(dataset))
    with scoped(pool, *scope) as db:
        own_job(db, job_id, worker)
        db.execute("""
            INSERT INTO mehmaan_core.brain_datasets(dataset_id,version,scope_kind,scope_id,checksum,synthetic_samples,
               feature_schema,label_schema,generator_configuration,generator_seed,splits,lineage)
            VALUES(%s,1,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (job_id, *scope, checksum, units, Jsonb({k: list(v) for k,v in FEATURES.items()}),
              Jsonb({"version": 1, "intent": "intent class", "recommendation": "explicit outcome",
                     "demand": "requested units with stockout metadata", "anomaly": "injected abnormal observation"}),
              Jsonb({"generator": 1, **job["request"], **({"hotel_layout_version": VERSION}
                     if job["request"].get("hotel_mode") == "canonical" else {})}), dataset["config"]["seed"], Jsonb(counts),
              Jsonb({"source": "synthetic", "validation_failures": 0, "safety_examples": len(dataset["safety"]),
                     "episodes": dataset["episodes"][-10:]})))
        emit(db, "dataset.generation_completed", job_id, "completed")
        finish(db, job_id, {"dataset_id": str(job_id), "counts": counts}, units)


def train_job(pool, scope, job, worker, step):
    job_id = job["job_id"]
    dataset_id = UUID(job["request"]["dataset_id"])
    step("preparing-features", "training.started")
    with scoped(pool, *scope) as db:
        dataset = read_dataset(db, dataset_id)
        parent_id = dataset_id
        continuous = job["request"].get("trigger") == "automatic"
        active = {row["model_task"]: row for row in db.execute(
            "SELECT * FROM mehmaan_core.brain_models WHERE status='active'").fetchall()} if continuous else {}
        examples = recommendation_examples(db, scope) if job["request"].get("include_feedback") else []
        if continuous:
            examples = pinned_examples(db, scope, job["request"]["example_keys"])
        versions = {row["model_task"]: row["latest"] for row in db.execute("""
            SELECT model_task,max(version) AS latest FROM mehmaan_core.brain_models GROUP BY model_task
        """).fetchall()}
    if job["request"].get("include_feedback") or continuous:
        if not readiness(examples)["ready"]:
            raise ValueError("Insufficient remaining compatible feedback")
        if continuous:
            held_out = {tuple(row["features"].values()) for row in dataset["tasks"]["recommendation"]
                        if row["split"] != "train"}
            examples = [row for row in examples if tuple(row["features"].values()) not in held_out]
            if not readiness(examples)["ready"]:
                raise ValueError("Insufficient feedback after removing held-out feature matches")
        dataset["tasks"]["recommendation"].extend(examples)
    if continuous:
        dataset_id = job_id
        dataset["manifest"] = validate(dataset["tasks"])
        dataset_checksum = publish(dataset_path(dataset_id), snapshot_bytes(dataset))
    results = []
    for task in job["request"]["tasks"]:
        step("training:" + task, units=len(results))
        bundle = fit(task, dataset)
        bundle["seed"] = dataset["config"]["seed"]
        step("evaluating:" + task, units=len(results))
        report = evaluate(task, dataset, bundle)
        if task in active:
            previous = active[task]
            try:
                comparison = evaluate(task, dataset, load_model(previous))
                report["details"]["active_comparison"] = {"model": str(previous["model_id"]),
                    "version": previous["version"], "value": comparison["candidate"], "samples": comparison["samples"]}
                report["passed"] = bool(report["passed"] and report["candidate"] >= comparison["candidate"])
            except (OSError, ValueError):
                raise ValueError("Cannot compare against the active artifact")
        if examples:
            report["details"]["explicit_feedback_train_rows"] = len(examples)
            report["details"]["evaluation_data"] = "Independent synthetic test fold"
        step("publishing:" + task, units=len(results))
        model, version = uuid4(), versions.get(task, 0) + 1
        data = encoded_model(bundle)
        checksum = publish(model_path(task, model, version), data)
        results.append((task, model, version, checksum, len(data), bundle, report))
    with scoped(pool, *scope) as db:
        own_job(db, job_id, worker)
        if continuous:
            folds = dataset["manifest"]
            db.execute("""INSERT INTO mehmaan_core.brain_datasets
                (dataset_id,version,scope_kind,scope_id,checksum,synthetic_samples,feature_schema,label_schema,
                 generator_configuration,generator_seed,splits,lineage,parent_dataset_id,parent_dataset_version)
                SELECT %s,1,scope_kind,scope_id,%s,%s,feature_schema,label_schema,
                   generator_configuration,generator_seed,%s,%s,dataset_id,version
                FROM mehmaan_core.brain_datasets WHERE dataset_id=%s AND version=1""",
                (dataset_id, dataset_checksum, sum(fold["count"] for fold in folds.values()), Jsonb(folds),
                 Jsonb({"source": "synthetic_feedback", "parent_dataset_id": str(parent_id), "parent_version": 1,
                    "eligibility": job["request"]["eligibility"], "trigger": "automatic", "feedback_rows": len(examples)}), parent_id))
            activity(db, "learning.dataset_created", job_id, f"dataset:{dataset_id}")
        for result in results:
            register(db, scope, job, dataset_id, result)
        emit(db, "training.completed", job_id, "completed")
        finish(db, job_id, {"feedback_rows": len(examples), "models": [{"task": task, "id": str(model), "version": version, "passed": report["passed"]}
                                       for task, model, version, _, _, _, report in results]}, len(results))


def evaluation_job(pool, scope, job, worker, step):
    job_id = job["job_id"]
    model, version = job["request"]["model_id"], job["request"]["version"]
    step("evaluating")
    with scoped(pool, *scope) as db:
        row = model_row(db, model, version)
        dataset = read_dataset(db, row["dataset_id"])
    task = row["model_task"]
    # A manual inspection evaluates the already-built artifact on validation.
    # The immutable original test result alone governs activation.
    report = evaluate(task, dataset, load_model(row), split="validation")
    with scoped(pool, *scope) as db:
        own_job(db, job_id, worker)
        save_evaluation(db, scope, model, version, row["dataset_id"], task, report)
        emit(db, "evaluation.completed", job_id, task)
        finish(db, job_id, report, report["samples"])


HANDLERS = {"dataset": generate_job, "train": train_job, "evaluation": evaluation_job}


def execute(pool, scope, job, worker, stop):
    stage = "starting"

    def step(name, event="training.progress", units=None, progress=None):
        nonlocal stage
        if stop.is_set():
            raise InterruptedError()
        stage = name
        checkpoint(pool, scope, job["job_id"], worker, name, event, units, progress)

    try:
        HANDLERS[job["kind"]](pool, scope, job, worker, step)
    except InterruptedError:
        LOG.info("training_worker_interrupted")
    except JobStopped:
        fail(pool, scope, job["job_id"], worker, "Cancelled at a safe stage boundary", True)
    except Exception as error:
        LOG.warning("training_job_failed stage=%s class=%s", stage, type(error).__name__)
        fail(pool, scope, job["job_id"], worker, f"{stage}: {type(error).__name__}", False)


def run():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    stop = Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stop.set())
    worker = new_worker()
    cursor = ("", "")
    outcome_tick = 0
    with create_pool(Settings.load()) as pool:
        while not stop.is_set():
            try:
                with pool.connection() as db:
                    scopes = db.execute("""
                        SELECT scope_kind,scope_id FROM mehmaan_core.worker_scopes
                        WHERE (scope_kind,scope_id)>(%s::text,%s::text)
                        ORDER BY scope_kind,scope_id LIMIT 12
                    """, cursor).fetchall()
                for row in scopes:
                    if stop.is_set():
                        break
                    cursor = (row["scope_kind"], row["scope_id"])
                    schedule(pool, cursor)
                    if cursor == ("hotel", "hotel"):
                        if monotonic() >= outcome_tick:
                            record_outcomes(pool, cursor)
                            outcome_tick = monotonic() + 30
                    job = claim(pool, cursor, worker)
                    if job:
                        execute(pool, cursor, job, worker, stop)
                if not scopes:
                    cursor = ("", "")
            except Exception as error:
                LOG.warning("training_worker_wait class=%s", type(error).__name__)
                stop.wait(5)
            stop.wait(1)


if __name__ == "__main__":
    run()
