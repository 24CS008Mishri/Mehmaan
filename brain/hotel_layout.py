"""Canonical room and physical floor identities shared with the web application."""
import json
from pathlib import Path
from typing import TypedDict


class Floor(TypedDict):
    id: str
    index: int
    name: str
    height: float
    rooms: list[str]
    geometry: str
    corridor: str
    robot: str


ROOT = Path(__file__).resolve().parents[1]
LAYOUT = json.loads((ROOT / "config/hotel/mehmaan-layout.json").read_text(encoding="utf-8"))
FLOORS: tuple[Floor, ...] = tuple(LAYOUT["floors"])
ROOMS = tuple(room for floor in FLOORS for room in floor["rooms"])
CAPACITY = len(ROOMS)
VERSION = int(LAYOUT["version"])
ROOM_FLOORS = {room: floor for floor in FLOORS for room in floor["rooms"]}

if (len(FLOORS) != 3 or CAPACITY != 24 or len(ROOM_FLOORS) != CAPACITY
        or any(floor["index"] != index or floor["rooms"] !=
               [str(100 * (index + 1) + slot) for slot in range(1, 9)]
               for index, floor in enumerate(FLOORS))):
    raise ValueError("Invalid MEHMAAN hotel layout")
