from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from pydantic import ValidationError

from .datasets import HotelConfig, TASKS, generate, snapshot_bytes, validate
from .models import evaluate, fit
from .registry import checked_input
from .storage import encoded_model, publish, verified_bytes


class LearningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dataset = generate(HotelConfig())

    def test_reproducible_snapshot_and_independent_groups(self):
        saved = snapshot_bytes(self.dataset)
        self.assertEqual(saved, snapshot_bytes(generate(HotelConfig())))
        self.assertEqual(saved, snapshot_bytes(generate(HotelConfig(languages={"gu": 25, "hinglish": 25, "hi": 25, "en": 25}))))
        self.assertNotEqual(saved, snapshot_bytes(generate(HotelConfig(seed=13))))
        for task in TASKS:
            rows = self.dataset["tasks"][task]
            train, validation, test = ({row["group"] for row in rows if row["split"] == name}
                                       for name in ("train", "validation", "test"))
            self.assertFalse(train & validation or train & test or validation & test)
            if task == "demand":
                self.assertLess(max(train), min(validation))
                self.assertLess(max(validation), min(test))
                self.assertTrue(all(row["label"] == row["consumed"] + row["unmet"] for row in rows))

    def test_rejects_invalid_settings_records_and_real_provenance(self):
        with self.assertRaises(ValidationError):
            HotelConfig(days=400)
        for change in ({"source": "real"}, {"features": {"text": "extra", "phone": "redacted"}},
                       {"label": "unauthorized"}, {"split": "test"}):
            tasks = deepcopy(self.dataset["tasks"])
            tasks["intent"][0].update(change)
            with self.assertRaises(ValueError):
                validate(tasks)
        with self.assertRaises(ValueError):
            checked_input("intent", {"text": "a" * 301})

    def test_trains_against_independent_baselines_and_serializes(self):
        for task in TASKS:
            with self.subTest(task=task):
                bundle = fit(task, self.dataset)
                report = evaluate(task, self.dataset, bundle)
                self.assertEqual(report["samples"], self.dataset["manifest"][task]["splits"]["test"])
                self.assertEqual(report["source"], "synthetic")
                self.assertGreater(len(encoded_model(bundle)), 200)
                json.dumps(report, allow_nan=False)

    def test_inferior_model_fails_gate(self):
        bundle = fit("demand", self.dataset)
        base = bundle["estimator"]

        class InferiorForecast:
            def predict(self, values):
                return base.predict(values) + 200

        bundle["estimator"] = InferiorForecast()
        self.assertFalse(evaluate("demand", self.dataset, bundle)["passed"])

    def test_immutable_artifact_and_checksum(self):
        with TemporaryDirectory() as root:
            path = Path(root) / "nested" / "artifact.bin"
            data = encoded_model(fit("anomaly", self.dataset))
            checksum = publish(path, data)
            self.assertEqual(verified_bytes(path, checksum), data)
            self.assertEqual(publish(path, data), checksum)
            with self.assertRaises(ValueError):
                publish(path, b"changed")
            path.write_bytes(b"corrupted")
            with self.assertRaises(ValueError):
                verified_bytes(path, checksum)


if __name__ == "__main__":
    unittest.main()
