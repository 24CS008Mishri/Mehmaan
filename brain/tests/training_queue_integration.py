"""Exercise the persisted training queue against the scoped PostgreSQL fixture."""
from concurrent.futures import ThreadPoolExecutor
import os
from uuid import uuid4

from brain.config import Settings
from brain.database import create_pool, scoped
from brain.learning.queue import JobStopped, cancel, checkpoint, claim, fail, submit

scope = ("demo", os.environ["CORE_FIXTURE_SCOPE"])
elsewhere = ("demo", "1" * 64)
keys = [uuid4() for _ in range(4)]
workers = [uuid4() for _ in range(3)]

with create_pool(Settings(os.environ["CORE_FIXTURE_DATABASE_URL"], "unused")) as pool:
    for key in keys[:3]:
        assert submit(pool, scope, key, "dataset", {}) == key
    assert submit(pool, scope, keys[0], "dataset", {}) == keys[0]
    try:
        submit(pool, scope, keys[3], "dataset", {})
    except ValueError as error:
        assert "queue" in str(error)
    else:
        raise AssertionError("Accepted a fourth outstanding job")

    assert not cancel(pool, elsewhere, keys[1])
    assert cancel(pool, scope, keys[1])
    with ThreadPoolExecutor(2) as threads:
        claims = [threads.submit(claim, pool, scope, worker) for worker in workers[:2]]
    result = [future.result() for future in claims]
    assert sum(job is not None for job in result) == 1
    started = next(job for job in result if job)
    job = started["job_id"]
    assert job == keys[0]
    with scoped(pool, *scope) as db:
        db.execute("UPDATE mehmaan_core.training_jobs SET lease_until=now()-interval '1 second' WHERE job_id=%s", (job,))
    recovered = claim(pool, scope, workers[2])
    assert recovered["job_id"] == job and recovered["attempts"] == 2
    checkpoint(pool, scope, job, workers[2], "generating:1", units=1)
    assert cancel(pool, scope, job)
    try:
        checkpoint(pool, scope, job, workers[2], "validating")
    except JobStopped:
        fail(pool, scope, job, workers[2], "Cancelled at a safe stage boundary", True)
    else:
        raise AssertionError("Cancelled lease could checkpoint")
    with scoped(pool, *scope) as db:
        status = db.execute("SELECT status,units,worker FROM mehmaan_core.training_jobs WHERE job_id=%s", (job,)).fetchone()
        assert status == {"status": "cancelled", "units": 1, "worker": None}
