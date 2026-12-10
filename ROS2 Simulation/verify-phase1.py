#!/usr/bin/env python3
"""Exercise the actual service, Nav2, and Fortress model from a separate ROS node."""

import argparse
import json
import math
from pathlib import Path
import re
import subprocess
import time

from mehmaan_hotel.srv import Mission
from nav_msgs.msg import Odometry
import rclpy
from rclpy.node import Node
from rclpy.qos import DurabilityPolicy, QoSProfile, qos_profile_sensor_data
from std_msgs.msg import String
import yaml


def ign(*args):
    command = ["ign", *args]
    print("$", " ".join(command), flush=True)
    output = subprocess.check_output(command, text=True, timeout=12)
    print(output.strip(), flush=True)
    return output


def world_pose():
    output = ign("model", "-m", "delivery_robot", "--pose")
    position, rotation = re.search(r"Pose[^\n]*:\s*\[([^\]]+)\]\s*\[([^\]]+)\]", output).groups()
    x, y, _ = map(float, position.replace("|", " ").split())
    _, _, yaw = map(float, rotation.replace("|", " ").split())
    return x, y, yaw


def world_service(service, request_type, request):
    output = ign("service", "-s", service, "--reqtype", f"ignition.msgs.{request_type}",
                 "--reptype", "ignition.msgs.Boolean", "--timeout", "4500", "--req", request)
    assert "data: true" in output, output


def camera(x,y,z,yaw,pitch):
    # ZYX rotation with no roll.
    a, b = yaw/2, pitch/2
    rotation = (-math.sin(a)*math.sin(b), math.cos(a)*math.sin(b),
                math.sin(a)*math.cos(b), math.cos(a)*math.cos(b))
    q = " ".join(f"{key}:{value}" for key, value in zip("xyzw",rotation))
    world_service("/gui/move_to/pose", "GUICamera", f"pose {{ position {{x:{x} y:{y} z:{z}}} orientation {{{q}}} }}")


class Check(Node):
    def __init__(self):
        super().__init__("phase1_verifier")
        self.reports = []
        self.odom = None
        self.client = self.create_client(Mission, "/hotel/mission")
        self.create_subscription(String, "/hotel/mission_state", self.record,
                                 QoSProfile(depth=20, durability=DurabilityPolicy.TRANSIENT_LOCAL))
        self.create_subscription(Odometry, "/odom", self.wheel, qos_profile_sensor_data)
        self.layout = yaml.safe_load((Path(__file__).resolve().parent /
            "ws/src/mehmaan_hotel/config/layout.yaml").read_text())

    def wheel(self, msg):
        self.odom = msg

    def record(self,msg):
        record = json.loads(msg.data)
        self.reports.append(record)
        print(msg.data, flush=True)

    def until(self,predicate,timeout=100):
        deadline = time.monotonic()+timeout
        while time.monotonic() < deadline:
            result = predicate()
            if result:
                return result
            rclpy.spin_once(self, timeout_sec=.1)
        raise RuntimeError("Timed out. Latest mission event: " + repr(self.reports[-1:]))

    def spin_for(self,duration):
        deadline = time.monotonic()+duration
        while time.monotonic()<deadline:
            rclpy.spin_once(self, timeout_sec=.1)

    def send(self,command,mission_id="",accepted=True):
        if command != "status":
            print(f"SERVICE {command} {mission_id}", flush=True)
        request = Mission.Request(command=command, mission_id=mission_id)
        future = self.client.call_async(request)
        self.until(future.done, 6)
        result = future.result()
        if command != "status" or "(ready)" in result.message:
            print(f"RESPONSE {result}", flush=True)
        assert result.accepted == accepted, result
        return result

    def event(self,mission_id,event,target=None,timeout=115,after=0):
        return self.until(lambda: next((record for record in self.reports[after:]
            if record["mission_id"] == mission_id
            and record["event"] in ("recovery_required", event)
            and (target is None or record.get("target") == target)), None), timeout)

    def stationary(self, duration=3):
        start = world_pose()
        self.spin_for(duration)
        end = world_pose()
        drift = math.dist(start[:2],end[:2])
        turn = abs(math.remainder(start[2]-end[2],2*math.pi))
        print(f"HOLD duration_wall_s={duration} position_drift_m={drift:.6f} yaw_drift_rad={turn:.6f}", flush=True)
        assert drift < .012 and turn < .025, (start,end)
        return end

    def measure(self,mission_id,target):
        actual = world_pose()
        goal = self.layout["poses"][target]
        position_error = math.dist(actual[:2],goal[:2])
        yaw_error = abs(math.remainder(actual[2]-goal[2],2*math.pi))
        print(f"GROUND_TRUTH {mission_id} {target} position_error_m={position_error:.6f} "
              f"heading_error_rad={yaw_error:.6f}", flush=True)
        assert position_error <= self.layout["tolerances"]["position_m"], (actual,goal)
        assert yaw_error <= self.layout["tolerances"]["heading_rad"], (actual,goal)

    def obstacle(self, mission_id):
        assert self.odom
        # Across the full straight corridor, ahead of the loading bay.
        sdf = ("<sdf version='1.8'><model name='temporary_barrier'><static>true</static>"
               "<pose>1.85 0 .45 0 0 0</pose><link name='barrier'>"
               "<collision name='collision'><geometry><box><size>.18 2.39 .9</size></box></geometry></collision>"
               "<visual name='visual'><geometry><box><size>.18 2.39 .9</size></box></geometry></visual>"
               "</link></model></sdf>")
        print("OBSTACLE before insertion", flush=True)
        world_pose()
        world_service("/world/hotel_ground/create","EntityFactory","sdf: "+json.dumps(sdf))
        try:
            self.spin_for(4)
            print("OBSTACLE during blockage", flush=True)
            pose = self.stationary(4)
            assert pose[0] < 1.55, pose
            print("OBSTACLE held until Nav2 reports a failed goal", flush=True)
            outcome = self.event(mission_id, "recovery_required", timeout=95)
            assert outcome["event"] == "recovery_required", outcome
            assert any(record.get("event") == "nav2_result" and record.get("status") == 6
                       and record.get("mission_id") == mission_id for record in self.reports), outcome
        finally:
            world_service("/world/hotel_ground/remove","Entity",'name: "temporary_barrier" type: MODEL')
        print("OBSTACLE removed", flush=True)
        self.spin_for(1.5)

    def screenshot(self,target,directory):
        if target=="loading":
            camera(-1.15,-.97,1.72,.60,.64)
        else:
            camera(4.18,3.20,1.42,.48,.43)
        self.spin_for(2)
        directory.mkdir(parents=True, exist_ok=True)
        destination = directory/f"{target}.png"
        before = set(directory.glob("*.png"))
        world_service("/gui/screenshot", "StringMsg", "data: "+json.dumps(str(directory)))
        created = self.until(lambda: next((path for path in directory.glob("*.png")
            if path not in before and path.stat().st_size > 0), None), 10)
        self.spin_for(.5)
        created.replace(destination)
        print(f"SCREENSHOT {destination}", flush=True)

    def run(self,count,obstacle,screenshots):
        assert self.client.wait_for_service(timeout_sec=30)
        def readiness():
            if self.odom is None:
                return False
            response = self.send("status")
            if "(ready)" in response.message and response.phase == "DOCKED":
                return True
            self.spin_for(.25)
            return False

        self.until(readiness, 30)
        previous_id = None
        for index in range(count):
            mission_id = self.send("start").mission_id
            assert mission_id != previous_id
            load_event = self.event(mission_id,"bin_open","loading")
            assert load_event["event"] == "bin_open", load_event
            self.send("collect",mission_id,False)
            if previous_id:
                self.send("load",previous_id,False)
            self.stationary()
            if screenshots:
                self.screenshot("loading",screenshots)
            self.send("load",mission_id)
            if obstacle and index == 1:
                event = self.event(mission_id,"lid_closed","room102")
                assert event["event"]=="lid_closed", event
                self.spin_for(1.6)
                self.obstacle(mission_id)
            result = self.event(mission_id,"bin_open","room102")
            if result["event"]=="recovery_required" and obstacle and index==1:
                after=len(self.reports)
                self.send("retry",mission_id)
                result=self.event(mission_id,"bin_open","room102",after=after)
            assert result["event"]=="bin_open", result
            self.stationary()
            self.measure(mission_id,"room102")
            if screenshots:
                self.screenshot("room102",screenshots)
            self.send("collect",mission_id)
            result=self.event(mission_id,"mission_complete","dock")
            assert result["event"]=="mission_complete", result
            self.measure(mission_id,"dock")
            previous_id=mission_id
            print(f"PASS mission {index+1}/{count}: {mission_id}", flush=True)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--missions", type=int, default=3)
    parser.add_argument("--obstacle", action="store_true")
    parser.add_argument("--screenshots", type=Path)
    args=parser.parse_args()
    rclpy.init(args=[])
    check=Check()
    try:
        check.run(args.missions,args.obstacle,args.screenshots.resolve() if args.screenshots else None)
    finally:
        check.destroy_node()
        rclpy.shutdown()


if __name__=="__main__":
    main()
