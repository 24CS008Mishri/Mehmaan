"""Exercise lifecycle retry and terminal failure against the disposable verifier database."""
import os
from uuid import UUID, uuid4

from brain.config import Settings
from brain.database import create_pool, scoped
from brain.worker import retry


def run():
    scope = ("hotel", "hotel")
    event_id = UUID(os.environ["CORE_FIXTURE_EVENT"])
    worker = str(uuid4())
    with create_pool(Settings.load()) as pool:
        def lease(attempt):
            with scoped(pool, *scope) as db:
                db.execute("""
                    UPDATE mehmaan_core.brain_outbox SET status='processing',lease_owner=%s,
                      lease_until=now()+interval '45 seconds',retry_count=%s WHERE event_id=%s
                """, (worker, attempt, event_id))

        for attempt, expected in [(1, "pending"), (5, "failed")]:
            lease(attempt)
            retry(pool, *scope, event_id, worker)
            with scoped(pool, *scope) as db:
                row = db.execute("SELECT status, next_attempt_at > now() AS delayed FROM mehmaan_core.brain_outbox WHERE event_id=%s",
                                 (event_id,)).fetchone()
                assert row["status"] == expected and row["delayed"]


if __name__ == "__main__":
    run()
