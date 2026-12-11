from unittest import TestCase
from uuid import uuid4

from brain.memory.dataset_adapter import recommendation_examples, readiness


class AdapterTests(TestCase):
    def test_deduplicates_and_rejects_conflicting_feature_labels(self):
        def example(hour, disposition):
            return {"experience_id": uuid4(), "disposition": disposition,
                    "features": {"schema": 1, "item": "coffee", "hour": hour, "persona": "business",
                                 "price": 90, "stock": 30, "preferred": True, "recent_orders": 0}}

        class Rows:
            def execute(self, _):
                return self

            def fetchall(self):
                return [example(7, "accepted"), example(7, "accepted"), example(8, "accepted"), example(8, "rejected")]

        rows = recommendation_examples(Rows(), ("demo", "fixture"))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["features"]["hour"], 7)
        self.assertEqual(rows[0]["split"], "train")
        self.assertFalse(readiness(rows)["ready"])
        self.assertEqual(recommendation_examples(Rows(), ("hotel", "hotel")), [])

    def test_candidate_readiness_requires_both_labels(self):
        self.assertFalse(readiness([{"label": 1}] * 20)["ready"])
        self.assertTrue(readiness([{"label": 1}] * 6 + [{"label": 0}] * 6)["ready"])
