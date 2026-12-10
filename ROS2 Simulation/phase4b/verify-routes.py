#!/usr/bin/env python3
"""Verify Nav2 deliveries, stopped handoffs and obstacle recovery against Fortress."""
import argparse
import json
import math
from pathlib import Path
import runpy

import rclpy

root = Path(__file__).resolve().parents[1]
baseline = runpy.run_path(str(root / "verify-phase1.py"))
Check = baseline["Check"]
world_pose = baseline["world_pose"]
world_service = baseline["world_service"]
layout = json.loads((root / "ws/src/mehmaan_hotel/config/ground-floor.json").read_text())
scene = runpy.run_path(str(root / "ws/src/mehmaan_hotel/launch/scene.py"))
slabs, walls = scene["corridor_geometry"](layout)


def clearance(room, pose):
    x, y, _ = pose
    assert any(left <= x <= right and bottom <= y <= top for left, bottom, right, top in slabs)
    rectangles = [(*start, *end) for start, end in walls] + list(layout["fixtures"].values())
    distances = [
        math.hypot(max(min(x1, x2) - x, x - max(x1, x2), 0),
                   max(min(y1, y2) - y, y - max(y1, y2), 0))
        for x1, y1, x2, y2 in rectangles
    ]
    # Subtract the circumscribed footprint radius so the bound holds at any yaw.
    gap = min(distances) - math.hypot(.18, .158)
    print("CLEARANCE", room, round(gap, 4), flush=True)
    assert gap > .15
    door_x, door_y, _ = layout["rooms"][room]["door"]
    assert math.hypot(door_x - x, door_y - y) >= layout["rooms"][room]["clearance_m"]


def block(check, mission):
    geometry = "<geometry><box><size>.18 1.82 .90</size></box></geometry>"
    sdf = ('<sdf version="1.8"><model name="gallery_barrier"><static>true</static>'
           '<pose>7.70 6.80 .45 0 0 0</pose><link name="bar">'
           f'<collision name="wall">{geometry}</collision><visual name="panel">{geometry}</visual>'
           '</link></model></sdf>')
    print("OBSTACLE insert gallery barrier", world_pose(), flush=True)
    world_service("/world/hotel_ground/create", "EntityFactory", "sdf: " + json.dumps(sdf))
    try:
        outcome = check.event(mission, "recovery_required", timeout=210)
        assert outcome["event"] == "recovery_required"
        held = check.stationary(1.2)
        print("OBSTACLE held before barrier", held, flush=True)
        assert held[0] < 7.7
    finally:
        world_service("/world/hotel_ground/remove", "Entity", 'name: "gallery_barrier" type: MODEL')
    print("OBSTACLE removed; retry same mission", mission, flush=True)
    check.spin_for(2)
    check.send("retry", mission)


def verify(check, room, obstacle):
    target = "room" + room
    check.layout["poses"][target] = layout["rooms"][room]["handoff"]
    start = len(check.reports)
    mission = check.send("start/" + room).mission_id

    def event(name, where):
        actual = check.event(mission, name, where, timeout=240, after=start)
        assert actual["event"] == name and actual["destination"] == room, actual

    event("bin_open", "loading")
    check.send("collect", mission, False)
    check.send("start/" + ("101" if room == "108" else "108"), accepted=False)
    check.stationary(1.)
    check.send("load", mission)
    if obstacle:
        event("lid_closed", target)
        block(check, mission)
        start = len(check.reports)
    event("bin_open", target)
    clearance(room, check.stationary(1.5))
    check.measure(mission, target)
    check.send("collect", mission)
    event("mission_complete", "dock")
    check.measure(mission, "dock")
    succeeded = {r.get("target") for r in check.reports if r.get("mission_id") == mission
                 and r.get("event") == "nav2_result" and r.get("status") == 4}
    assert {"loading", target, "dock"} <= succeeded
    print("PASS", room, mission, flush=True)


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("rooms", nargs="+", choices=layout["rooms"])
    args.add_argument("--block-room")
    opts = args.parse_args()
    rclpy.init(args=[])
    check = Check()
    try:
        assert check.client.wait_for_service(timeout_sec=30)
        check.until(lambda: "(ready)" in check.send("status").message, 45)
        check.send("start/201", accepted=False)
        for room in opts.rooms:
            verify(check, room, opts.block_room == room)
    finally:
        check.destroy_node()
        rclpy.shutdown()
