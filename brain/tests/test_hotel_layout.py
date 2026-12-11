from unittest import TestCase

from pydantic import ValidationError

from brain.hotel_layout import CAPACITY, ROOMS, ROOM_FLOORS, VERSION
from brain.learning.datasets import HotelConfig, generate


class HotelLayoutTests(TestCase):
    def test_canonical_rooms_and_physical_indexes(self):
        self.assertEqual(CAPACITY, 24)
        self.assertEqual(ROOMS, tuple(str(floor * 100 + slot) for floor in range(1, 4) for slot in range(1, 9)))
        self.assertEqual([ROOM_FLOORS[room]["index"] for room in ("102", "203", "308")], [0, 1, 2])
        self.assertNotIn("1002", ROOM_FLOORS)

    def test_canonical_manifest_and_experimental_isolation(self):
        with self.assertRaises(ValidationError):
            HotelConfig(hotel_mode="canonical", rooms=32)
        canonical = generate(HotelConfig(hotel_mode="canonical", days=30))
        experimental = generate(HotelConfig(hotel_mode="experimental", rooms=32, days=30))
        legacy = generate(HotelConfig(days=30))
        self.assertEqual(canonical["config"]["hotel_layout_version"], VERSION)
        self.assertNotIn("hotel_layout_version", experimental["config"])
        self.assertNotIn("hotel_mode", legacy["config"])
        self.assertTrue(any("room 101" in row["features"]["text"] for row in canonical["tasks"]["intent"]))
        self.assertFalse(any("room 101 " in row["features"]["text"] for row in experimental["tasks"]["intent"]))
