from unittest import TestCase

from pydantic import ValidationError

from brain.hotel_layout import ROOMS
from brain.simulation import ScenarioConfig, compare, workload


class SimulationTests(TestCase):
    def test_same_seed_and_workload_reproduce_the_same_comparison(self):
        config = ScenarioConfig(scenario="shortage", occupied_rooms=22, inventory=3)
        result = compare(config)
        self.assertEqual(result, compare(config))
        self.assertNotEqual(result["workload_digest"], compare(config.model_copy(update={"seed": 43}))["workload_digest"])
        for policy in ("baseline", "assisted"):
            metrics = result[policy]
            self.assertEqual(set(metrics["room_status"]), set(ROOMS))
            self.assertEqual(metrics["requests"], metrics["completed"] + metrics["unfulfilled"])
            self.assertEqual(config.inventory + metrics["inventory_received"],
                             metrics["inventory_used"] + metrics["inventory_remaining"])
            state = result["initial_rooms"].copy()
            for event in metrics["timeline"]:
                state[event["room"]] = event["status"]
            self.assertEqual(state, metrics["room_status"])
        self.assertEqual(result["baseline"]["requests"], result["assisted"]["requests"])

    def test_robot_outage_uses_workers_when_available(self):
        config = ScenarioConfig(scenario="robot-unavailable", robots=0, inventory=200, workers=4)
        for key in ("baseline", "assisted"):
            result = compare(config)[key]
            self.assertEqual(result["robot_deliveries"], 0)
            self.assertGreater(result["human_deliveries"], 0)
        result = compare(config.model_copy(update={"workers": 0}))
        self.assertEqual(result["assisted"]["completed"], 0)
        self.assertIsNone(result["assisted"]["worker_utilization"])

    def test_burst_and_checkout_presets_change_the_shared_workload(self):
        config = ScenarioConfig(occupied_rooms=24)
        _, burst = workload(config.model_copy(update={"scenario": "simultaneous-orders"}))
        self.assertTrue(all(event.minute % 60 == 10 for event in burst if event.kind in ("food", "service")))
        _, rush = workload(config.model_copy(update={"scenario": "checkout-rush"}))
        self.assertEqual(sum(event.kind == "checkout" and event.minute == 0 for event in rush), 5)

    def test_rejects_invalid_bounds_and_unknown_inputs(self):
        for invalid in ({"occupied_rooms": 25}, {"hours": 0}, {"workers": "3"}, {"robots": 4},
                        {"demand_multiplier": float("nan")}, {"product": "coffee"}):
            with self.assertRaises(ValidationError):
                ScenarioConfig.model_validate(invalid)
