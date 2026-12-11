from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from .datasets import HotelConfig, generate
from .models import fit
from .registry import joblib, numpy, scipy, __version__
from .storage import encoded_model, load_model, model_path, publish, shared_key
from .continuous import item_drift
from collections import Counter
from ..memory.dataset_adapter import recommendation_evidence


class ContinuousTests(TestCase):
    def test_drift_distinguishes_insufficient_counts_from_observed_shift(self):
        self.assertIsNone(item_drift(Counter(a=29), Counter(a=50))["item_mix_distance"])
        report = item_drift(Counter(a=40, b=10), Counter(a=10, b=40))
        self.assertAlmostEqual(report["item_mix_distance"], .6)
        self.assertLess(report["p_value"], .001)

    def test_eligibility_deduplicates_and_keeps_conflicts_out(self):
        rows = []
        for index, (stock, label) in enumerate([(12, 'accepted'), (12, 'accepted'), (13, 'accepted'),
                                               (13, 'rejected'), (14, 'selected'), (15, 'rejected')]):
            rows.append({"experience_id": index, "disposition": label, "features": {"schema": 1, "item": "chai",
                "hour": 8, "persona": "business", "price": 25, "stock": stock, "preferred": True, "recent_orders": 0}})

        class DB:
            def execute(self, _query):
                return self

            def fetchall(self):
                return rows

        examples, summary = recommendation_evidence(DB(), ("demo", "scope"))
        self.assertEqual([row["label"] for row in examples], [1, 0])
        self.assertEqual((summary["duplicates"], summary["contradictory"], summary["invalid_contract"]), (1, 2, 1))
        self.assertEqual(recommendation_evidence(None, ("hotel", "hotel")), ([], {"scope_excluded": True}))

    def test_signed_filesystem_publication_and_independent_cache(self):
        model = uuid4()
        with TemporaryDirectory() as directory:
            root = Path(directory)
            env = {"MEHMAAN_ARTIFACT_ROOT": str(root / "writer"), "MEHMAAN_ARTIFACT_SHARED_ROOT": str(root / "shared"),
                   "MEHMAAN_ARTIFACT_TRUST_KEY": "test-" * 12, "MEHMAAN_ARTIFACT_SHARED_WRITER": "1",
                   "MEHMAAN_ARTIFACT_CACHE_ROOT": str(root / "cache")}
            bundle = fit("demand", generate(HotelConfig()))
            with patch.dict("os.environ", env):
                path = model_path("demand", model, 1)
                target = Path(env["MEHMAAN_ARTIFACT_SHARED_ROOT"]) / shared_key(path)
                checksum = publish(path, encoded_model(bundle))
                row = {"model_id": model, "model_task": "demand", "version": 1, "serializer": "joblib",
                       "artifact_checksum": checksum, "dependency_metadata": {"schema": 1, "scikit_learn": __version__,
                           "numpy": numpy.__version__, "scipy": scipy.__version__, "joblib": joblib.__version__}}
                sample = {"item": "chai", "weekday": 4, "occupancy": .7, "scenario": "normal", "recent_mean": 7, "last_week": 8}
                expected = bundle["estimator"].predict([sample]).tolist()
                reader = {"MEHMAAN_ARTIFACT_ROOT": str(root / "reader"), "MEHMAAN_ARTIFACT_SHARED_WRITER": "0"}
                with patch.dict("os.environ", reader):
                    self.assertFalse(model_path("demand", model, 1).exists())
                    self.assertEqual(load_model(row)["estimator"].predict([sample]).tolist(), expected)
                    self.assertEqual(load_model(row)["estimator"].predict([sample]).tolist(), expected)
                    with self.assertRaises(ValueError):
                        publish(model_path("demand", model, 1), encoded_model(bundle))
                    envelope = target.read_bytes()
                    target.write_bytes(b"not signed")
                    with patch.dict("os.environ", {"MEHMAAN_ARTIFACT_CACHE_ROOT": str(root / "empty")}):
                        with self.assertRaises(ValueError):
                            load_model(row)
                        target.unlink()
                        with self.assertRaises(FileNotFoundError):
                            load_model(row)
                        target.write_bytes(envelope)
                        with self.assertRaises(ValueError):
                            load_model({**row, "artifact_checksum": "0" * 64})
