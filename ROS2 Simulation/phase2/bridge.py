#!/usr/bin/env python3
"""Relay one loopback controller to the local PAL server. No browser or robot lease here."""
import argparse
import fcntl
import json
import math
import os
from pathlib import Path
import time
from urllib.request import Request, urlopen

import rclpy
from rclpy.node import Node
from rclpy.qos import DurabilityPolicy, QoSProfile
from mehmaan_hotel.srv import Mission
from std_msgs.msg import String


def changed_route(previous, current):
    """Replanning can trim the driven prefix without changing the route ahead."""
    if min(len(previous), len(current)) < 3 or math.dist(previous[-1], current[-1]) > .35:
        return False
    # Require three consecutive current samples away from the previous polyline.
    span = 0
    for x, y in current:
        closest = float("inf")
        for (ax, ay), (bx, by) in zip(previous, previous[1:]):
            dx, dy = bx-ax, by-ay
            along = min(1., max(0., ((x-ax)*dx+(y-ay)*dy) / (dx*dx+dy*dy or 1.)))
            closest = min(closest, math.hypot(x-ax-along*dx, y-ay-along*dy))
        span = span+1 if closest > .26 else 0
        if span >= 3:
            return True
    return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--robot", type=int, choices=(1,2,3), help="Use this robot's namespaced ROS station")
    parser.add_argument("--port", type=int, default=3022)
    parser.add_argument("--drop-first-start-reply", action="store_true",
                        help="Verification only: abandon the first in-flight start future.")
    args = parser.parse_args()
    token = os.environ["MEHMAAN_BRIDGE_TOKEN"]
    if len(token) < 32 or os.environ.get("ROS_LOCALHOST_ONLY") != "1":
        parser.error("Set a shared bridge token of at least 32 characters and ROS_LOCALHOST_ONLY=1.")
    lock_path = Path(os.environ.get("XDG_RUNTIME_DIR", Path.home())) / (
        ".mehmaan-bridge-" + os.environ.get("ROS_DOMAIN_ID", "0") + ".lock")
    with lock_path.open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        rclpy.init()
        node = Node("mehmaan_website_bridge")
        prefix = f"/robot_{args.robot}" if args.robot else ""
        people = []
        seen_people = -10.
        def guests(msg):
            nonlocal people, seen_people
            people = json.loads(msg.data)
            seen_people = time.monotonic()
        node.create_subscription(String, prefix+"/hotel/people", guests, 1)
        client = node.create_client(Mission, prefix+"/hotel/mission")
        node.create_subscription(String, prefix+"/hotel/mission_state", lambda msg: print("ROS", msg.data, flush=True),
                                 QoSProfile(depth=32, durability=DurabilityPolicy.TRANSIENT_LOCAL))
        def call(command, mission=""):
            future = client.call_async(Mission.Request(command=command, mission_id=mission))
            if args.drop_first_start_reply and command.startswith("start_if/"):
                args.drop_first_start_reply = False
                client.remove_pending_request(future)
                print("FAULT discarded in-flight start reply", mission, flush=True)
                return
            rclpy.spin_until_future_complete(node, future, timeout_sec=1.5)
            if not future.done():
                client.remove_pending_request(future)
                raise TimeoutError(command)
            return future.result()
        last_error = None
        encounter_at = -100.
        last_reaction = ""
        previous_plan = []
        previous_leg = None
        changed_at = -100.
        try:
            while rclpy.ok():
                try:
                    if not client.wait_for_service(timeout_sec=1):
                        raise ConnectionError("Waiting for /hotel/mission")
                    reply = call("snapshot")
                    snapshot = dict(json.loads(reply.message), mission=reply.mission_id, phase=reply.phase)
                    snapshot["automatic"] = bool(args.robot)
                    snapshot["robotId"] = f"robot_{args.robot or 1}"
                    snapshot["people"] = people if time.monotonic()-seen_people < 1.5 else []
                    diagnostics = snapshot.get("lidar")
                    if diagnostics is not None:
                        leg = (snapshot["boot"], snapshot["mission"], snapshot["phase"])
                        plan = diagnostics["path"]
                        if leg != previous_leg or not plan:
                            changed_at = -100.
                        elif plan != previous_plan and changed_route(previous_plan, plan):
                            changed_at = snapshot["sim_s"]
                        if leg != previous_leg:
                            encounter_at, last_reaction = -100., ""
                        behavior = diagnostics["behavior"]
                        if behavior in ("Waiting for the corridor to clear", "Slowing near an obstacle"):
                            encounter_at = snapshot["sim_s"]
                            last_reaction = "Stopped" if behavior.startswith("Waiting") else "Slowing"
                        if last_reaction and 0 <= snapshot["sim_s"]-encounter_at < 10:
                            diagnostics["recent"] = last_reaction
                        diagnostics["replanned"] = snapshot["sim_s"] - changed_at < 2.
                        previous_plan, previous_leg = plan, leg
                    data = json.dumps(dict(op="ros-tick", snapshot=snapshot)).encode()
                    req = Request(f"http://127.0.0.1:{args.port}/api/pal", data=data,
                                  headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
                    with urlopen(req, timeout=2) as response:
                        next_cmd = json.load(response)["next"]
                    if next_cmd:
                        print("APP", json.dumps(next_cmd), flush=True)
                        if next_cmd["robot"] != snapshot["robotId"]:
                            raise ValueError("Command belongs to another robot")
                        command = next_cmd["command"]
                        destination = next_cmd.get("destination", "102")
                        if command.startswith("start_if/"):
                            parts = command.split("/")
                            target = parts[3] if len(parts) >= 4 else "102"
                            if target != destination or target not in snapshot.get("routes", ["102"]):
                                raise ValueError("Start destination does not match a controller route")
                            if len(parts) == 5 and parts[4] not in snapshot.get("pickups", []):
                                raise ValueError("Start pickup is unsupported by the controller")
                        elif (next_cmd["mission"] != snapshot["mission"] or
                              destination != snapshot.get("destination", "102")):
                            raise ValueError("Handoff does not match the active mission and destination")
                        result = call(command, next_cmd["mission"])
                        if result:
                            print("ACK", result.accepted, result.phase, result.message, flush=True)
                    if last_error:
                        print("Bridge reconnected", flush=True)
                    last_error = None
                except (OSError, ValueError, KeyError) as error:
                    if str(error) != last_error:
                        print("Bridge unavailable:", error, flush=True)
                    last_error = str(error)
                time.sleep(.20)
        finally:
            node.destroy_node()
            rclpy.try_shutdown()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
