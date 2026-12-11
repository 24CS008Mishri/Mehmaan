"""Exercised by the disposable PostgreSQL suite using a restricted fixture role."""
import os
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

from brain.config import Settings
from brain.database import create_pool, scoped
from brain.worker import claim, process


scope = os.environ["CORE_FIXTURE_SCOPE"]
event = UUID(os.environ["CORE_FIXTURE_EVENT"])
with create_pool(Settings(os.environ["CORE_FIXTURE_DATABASE_URL"], "unused")) as pool:
    with ThreadPoolExecutor(max_workers=2) as threads:
        first = threads.submit(claim, pool, "demo", scope, "first")
        second = threads.submit(claim, pool, "demo", scope, "second")
        assignments = [first.result(), second.result()]
    assert sorted(len(batch) for batch in assignments) == [0, 1]
    abandoned = "first" if assignments[0] else "second"
    with scoped(pool, "demo", scope) as connection:
        connection.execute("UPDATE mehmaan_core.brain_outbox SET lease_until=now()-interval '1 second' WHERE event_id=%s", (event,))
    assert claim(pool, "demo", scope, "recovered") == [{"event_id": event}]
    assert process(pool, "demo", scope, event, abandoned) is False
    assert process(pool, "demo", scope, event, "recovered") is True
    assert process(pool, "demo", scope, event, "recovered") is False
    with scoped(pool, "demo", scope) as connection:
        row = connection.execute("SELECT count(*) AS total FROM mehmaan_core.brain_experiences").fetchone()
        assert row["total"] == 1
