import unittest

from brain.experiences import extract


class EvidenceTests(unittest.TestCase):
    def test_measured_consumption_is_validated(self):
        result = extract({"event_type": "inventory.consumed", "redacted_payload": {"units": 2}})
        self.assertEqual(result.labels, {"observed_consumed_units": 2})
        self.assertEqual(result.status, "validated")

    def test_mission_completion_without_duration_stays_pending(self):
        result = extract({"event_type": "mission.completed", "redacted_payload": {"units": 1}})
        self.assertEqual(result.status, "pending")
        self.assertIsNone(result.labels)

    def test_absence_of_a_label_is_preserved(self):
        result = extract({"event_type": "turn.received", "redacted_payload": {"units": 1}})
        self.assertIsNone(result.labels)
        self.assertIsNone(extract({"event_type": "order.created", "redacted_payload": {"units": 1}}))
        self.assertIsNone(extract({"event_type": "inventory.consumed", "redacted_payload": {"units": "2"}}))


if __name__ == "__main__":
    unittest.main()
