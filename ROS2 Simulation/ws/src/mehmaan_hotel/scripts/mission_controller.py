#!/usr/bin/env python3
"""Coordinate a Room 102 mission using pose, odometry and measured lid state."""

from math import atan2, cos, hypot, isfinite, sin
import json
import numpy as np
from scipy.ndimage import distance_transform_edt
from pathlib import Path
import re
from uuid import uuid4

from action_msgs.msg import GoalStatus
from geometry_msgs.msg import PoseStamped, Twist
from lifecycle_msgs.msg import State
from lifecycle_msgs.srv import GetState
from mehmaan_hotel.srv import Mission
from nav2_msgs.action import NavigateToPose
from nav_msgs.msg import OccupancyGrid, Odometry, Path as NavPath
import rclpy
from rclpy.action import ActionClient
from rclpy.executors import ExternalShutdownException
from rclpy.node import Node
from rclpy.qos import DurabilityPolicy, QoSProfile, qos_profile_sensor_data
from rclpy.time import Time
from sensor_msgs.msg import JointState, LaserScan
from std_msgs.msg import Float64, String
from tf2_ros import Buffer, TransformException, TransformListener
import yaml


def seconds(stamp):
    return stamp.sec + stamp.nanosec * 1e-9


def yaw(q):
    return atan2(2*(q.w*q.z + q.x*q.y), 1-2*(q.y*q.y + q.z*q.z))


class HotelMission(Node):
    def __init__(self):
        super().__init__("hotel_mission")
        path = self.declare_parameter("layout", "").value
        layout = yaml.safe_load(Path(path).read_text())
        self.poses, self.tolerances = layout["poses"], layout["tolerances"]
        self.rooms = {key: row["handoff"] for key, row in layout.get("rooms", {}).items()}
        if not self.rooms:
            self.rooms = {"102": self.poses["room102"]}
        self.poses.update({"room" + room: pose for room, pose in self.rooms.items()})
        self.destination = None
        self.pickup = "loading"
        self.phase, self.step = "DOCKED", "idle"
        self.mission_id = ""
        self.boot = uuid4().hex
        self.sample = 0
        self.battery = max(0., min(100., self.declare_parameter("initial_charge_percent", 100.).value))
        self.failure_serial = 0
        self.failure_reason = ""
        self.facts = {}
        self.target = None
        self.lid_target = 0.
        self.lid_sample = None
        self.odom = None
        self.scan_stamp = -100.
        self.field = None
        self.last_cluster = None
        self.yield_until = -100.
        self.create_subscription(OccupancyGrid, "/map", self.reference_map,
                                 QoSProfile(depth=1, durability=DurabilityPolicy.TRANSIENT_LOCAL))
        self.hits = []
        self.encounter = self.create_publisher(String, "/hotel/encounter", 1)
        self.encounter_mission = None
        self.plan = []
        self.plan_stamp = -100.
        self.scan_pose = None
        self.motion_state = "Idle"
        self.create_subscription(NavPath, "/plan", self.receive_plan, 1)
        self.forward_clearance = float("inf")
        self.rear_clearance = float("inf")
        self.obstacle_hold = False
        self.command = None
        self.command_time = -100.
        self.goal = None
        self.pending_goal = False
        self.cancel_pending = False
        self.deadline = None
        self.settled_since = None
        self.returning_without_delivery = False
        self.tf = Buffer()
        self.tf_listener = TransformListener(self.tf, self)
        self.nav_active = False
        self.lifecycle_query = None
        self.lifecycle = self.create_client(GetState, "/bt_navigator/get_state")
        self.create_timer(.5, self.update_nav_lifecycle)
        self.nav = ActionClient(self, NavigateToPose, "/navigate_to_pose")
        self.drive = self.create_publisher(Twist, "/hotel/cmd_vel", 10)
        self.lid = self.create_publisher(Float64, "/hotel/lid_target", 10)
        self.state = self.create_publisher(String, "/hotel/mission_state",
                                          QoSProfile(depth=1, durability=DurabilityPolicy.TRANSIENT_LOCAL))
        self.create_subscription(JointState, "/hotel/lid_joints", self.joint_state, qos_profile_sensor_data)
        self.create_subscription(Odometry, "/odom", self.wheel_odom, qos_profile_sensor_data)
        self.create_subscription(LaserScan, "/scan", self.scan_received, qos_profile_sensor_data)
        self.create_subscription(Twist, "/hotel/nav_cmd_vel", self.nav_command, 10)
        self.create_service(Mission, "/hotel/mission", self.request)
        self.create_timer(.05, self.tick)
        self.log("initialized", localization="lidar_to_occupancy_grid")

    def now(self):
        return self.get_clock().now().nanoseconds * 1e-9

    def log(self, event, **fields):
        record = dict(event=event, mission_id=self.mission_id, destination=self.destination, phase=self.phase,
                      step=self.step, sim_s=round(self.now(), 3), **fields)
        if event in ("load_confirmed", "collection_confirmed", "mission_complete", "mission_returned"):
            self.facts[event] = True
        if event == "pose_verified":
            self.facts["pose_" + fields["target"]] = [fields["position_error_m"], fields["heading_error_rad"]]
        if event == "nav2_result":
            self.facts["nav_" + fields["target"]] = fields["status"]
        line = json.dumps(record, sort_keys=True)
        self.get_logger().info(line)
        self.state.publish(String(data=line))

    def joint_state(self, msg):
        if "lid_hinge" in msg.name:
            index = msg.name.index("lid_hinge")
            if index < len(msg.position):
                self.lid_sample = (seconds(msg.header.stamp), msg.position[index])

    def wheel_odom(self, msg):
        if self.odom is not None:
            dt = seconds(msg.header.stamp) - seconds(self.odom.header.stamp)
            if 0 < dt < 1:
                speed = msg.twist.twist
                if self.phase == "DOCKED" and self.step == "idle" and self.battery < 100 and self.stopped() and self.within(self.pose_error("dock")):
                    self.battery = min(100., self.battery + dt * .25)
                else:
                    drain = .06 * hypot(speed.linear.x, speed.linear.y) + .012 * abs(speed.angular.z)
                    self.battery = max(0., self.battery - dt * drain)
        self.odom = msg

    def reference_map(self, msg):
        self.grid_origin = msg.info.origin.position
        self.cell = msg.info.resolution
        occupied = np.asarray(msg.data).reshape(msg.info.height, msg.info.width) != 0
        self.field = distance_transform_edt(~occupied) * self.cell

    def crossing_motion(self):
        # Only unmodelled returns in the forward approach sector contribute.
        if self.field is None or not self.scan_pose or self.step != "navigating":
            self.last_cluster = None
            return
        px, py, yaw = self.scan_pose
        candidates = []
        for x,y in self.hits:
            if not .2 < x < 1.65 or abs(y) > .72:
                continue
            wx, wy = px+x*cos(yaw)-y*sin(yaw), py+x*sin(yaw)+y*cos(yaw)
            col, row = int((wx-self.grid_origin.x)/self.cell), int((wy-self.grid_origin.y)/self.cell)
            if (0 <= row < self.field.shape[0] and 0 <= col < self.field.shape[1]
                    and self.field[row,col] > .14):
                candidates.append((wx,wy))
        if len(candidates) < 2:
            self.last_cluster = None
            return
        x,y = np.median(candidates, axis=0)
        if self.last_cluster:
            old_x, old_y, t = self.last_cluster
            dt = self.scan_stamp-t
            if 0 < dt < .35 and abs(-(x-old_x)*sin(yaw)+(y-old_y)*cos(yaw)) > .035:
                self.yield_until = self.scan_stamp + 2.
        self.last_cluster = (x,y,self.scan_stamp)

    def receive_plan(self, msg):
        if msg.header.frame_id == "map" and self.step == "navigating":
            stride = max(1, (len(msg.poses) + 119) // 120)
            self.plan = [[p.pose.position.x, p.pose.position.y] for p in msg.poses[::stride]]
            self.plan_stamp = seconds(msg.header.stamp)
            if self.phase != "NAVIGATING_TO_ROOM" or self.encounter_mission == self.mission_id:
                return
            # All floor routes leave dispatch through this shared straight segment.
            station = self.poses["loading"][0] + 1.65
            for a,b in zip(self.plan,self.plan[1:]):
                if a[0] <= station < b[0]:
                    y = a[1]+(b[1]-a[1])*(station-a[0])/(b[0]-a[0])
                    if abs(y-self.poses["loading"][1]) < .55:
                        self.encounter.publish(String(data=f"{self.mission_id} {station} {y}"))
                        self.encounter_mission = self.mission_id
                        break

    def scan_received(self, msg):
        if (len(msg.ranges) < 32 or not isfinite(msg.angle_increment) or msg.angle_increment <= 0 or
                not any(msg.range_min <= r <= msg.range_max for r in msg.ranges)):
            self.scan_stamp = -100.
            self.hits = []
            return
        self.hits = []
        self.scan_pose = self.map_pose(Time.from_msg(msg.header.stamp))
        self.scan_stamp = seconds(msg.header.stamp)
        front = rear = float("inf")
        for index, distance in enumerate(msg.ranges):
            if index % 8 == 0 and isfinite(distance) and msg.range_min <= distance <= msg.range_max:
                angle = msg.angle_min + index * msg.angle_increment
                self.hits.append([round(distance*cos(angle), 3), round(distance*sin(angle), 3)])
            if not isfinite(distance) or not msg.range_min <= distance < .75:
                continue
            angle = msg.angle_min + index*msg.angle_increment
            x, y = distance*cos(angle), distance*sin(angle)
            if abs(y) < .205:
                if x > 0:
                    front = min(front, x)
                else:
                    rear = min(rear, -x)
        self.forward_clearance, self.rear_clearance = front, rear
        self.crossing_motion()

    def obstacle_blocks(self, forward_speed):
        # May rotate in place or back away. Block translation into occupied
        # space before the 0.18 m body reaches a lidar return.
        if forward_speed > .012:
            return self.forward_clearance < .42
        if forward_speed < -.012:
            return self.rear_clearance < .42
        return False

    def nav_command(self, msg):
        self.command, self.command_time = msg, self.now()

    def at_lid(self, target):
        return (self.lid_sample is not None and 0 <= self.now()-self.lid_sample[0] < .5
                and abs(self.lid_sample[1]-target) <= .045)

    def map_pose(self, stamp=None):
        try:
            transform = self.tf.lookup_transform("map", "base_link", stamp or Time())
        except TransformException:
            return None
        if abs(self.now()-seconds(transform.header.stamp)) > 1.5:
            return None
        p = transform.transform.translation
        angle = yaw(transform.transform.rotation)
        return [p.x, p.y, angle]

    def pose_error(self, target):
        pose = self.map_pose()
        if pose is None:
            return None
        px, py, angle = pose
        x, y, heading = self.poses[target]
        delta = angle-heading
        return hypot(px-x,py-y), abs(atan2(sin(delta),cos(delta)))

    def update_nav_lifecycle(self):
        if not self.lifecycle.service_is_ready():
            self.nav_active = False
        elif self.lifecycle_query is None:
            self.lifecycle_query = self.lifecycle.call_async(GetState.Request())
            self.lifecycle_query.add_done_callback(self.nav_lifecycle_result)

    def nav_lifecycle_result(self, future):
        self.lifecycle_query = None
        self.nav_active = future.result().current_state.id == State.PRIMARY_STATE_ACTIVE

    def ready(self):
        return (self.pose_error("dock") is not None and self.nav_active and self.nav.server_is_ready()
                and 0 <= self.now()-self.scan_stamp < .6 and self.stopped())

    def stopped(self):
        if self.odom is None or not 0 <= self.now()-seconds(self.odom.header.stamp) < .5:
            return False
        twist = self.odom.twist.twist
        return (hypot(twist.linear.x, twist.linear.y) <= self.tolerances["linear_stop_mps"]
                and abs(twist.angular.z) <= self.tolerances["angular_stop_radps"])

    def within(self, error):
        return (error is not None and error[0] <= self.tolerances["position_m"]
                and error[1] <= self.tolerances["heading_rad"])

    def transition(self, phase, step, timeout=None):
        self.phase, self.step = phase, step
        self.settled_since = None
        self.deadline = self.now()+timeout if timeout else None
        self.log("transition")

    def prepare_nav(self, target, phase):
        self.target, self.lid_target = target, 0.
        self.transition(phase, "closing", 8.)

    def request(self, req, res):
        command, requested_id = req.command, req.mission_id
        reason = None
        if command == "status":
            res.accepted = True
            res.message = self.step + (" (ready)" if self.ready() and self.at_lid(0.) else "")
        elif command == "snapshot":
            self.sample += 1
            pose = self.map_pose()
            fresh = (self.lid_sample is not None and 0 <= self.now()-self.lid_sample[0] < .5
                     and self.odom is not None and 0 <= self.now()-seconds(self.odom.header.stamp) < .5
                     and 0 <= self.now()-self.scan_stamp < .6 and pose is not None)
            res.accepted = True
            res.message = json.dumps(dict(boot=self.boot, sample=self.sample, sim_s=self.now(),
                battery=round(self.battery, 2), failure_serial=self.failure_serial, failure_reason=self.failure_reason,
                lidar=dict(hits=self.hits, pose=self.scan_pose, stamp=self.scan_stamp,
                    path=self.plan if self.step == "navigating" and 0 <= self.now()-self.plan_stamp < 2 else [],
                    behavior=self.motion_state),
                step=self.step, destination=self.destination, routes=list(self.rooms), pickup=self.pickup,
                pickups=[goal for goal in ("loading", "housekeeping") if goal in self.poses],
                fresh=fresh, pose=pose if fresh else None, lid=self.lid_sample[1] if fresh else None,
                ready=self.ready() and self.at_lid(0.) and self.within(self.pose_error("dock")),
                handoff=self.step == "waiting" and self.stopped() and self.at_lid(1.25)
                    and self.within(self.pose_error(self.target)), facts=self.facts))
        elif command.split("/")[0] in ("start", "start_if"):
            parts = command.split("/")
            keyed = parts[0] == "start_if"
            # Legacy bare start and keyed start have the single historical destination.
            legacy_size = 3 if keyed else 1
            room = parts[legacy_size] if len(parts) > legacy_size else "102"
            pickup = parts[legacy_size + 1] if len(parts) == legacy_size + 2 else "loading"
            if len(parts) not in (legacy_size, legacy_size + 1, legacy_size + 2) or room not in self.rooms:
                reason = "unsupported destination or malformed start"
            elif pickup not in ("loading", "housekeeping") or pickup not in self.poses:
                reason = "unsupported pickup"
            elif keyed and (parts[1:3] != [self.boot, self.mission_id] or
                            not re.fullmatch(r"[0-9a-f]{32}", requested_id) or requested_id == self.mission_id):
                reason = "stale controller or mission"
            elif (not keyed and requested_id) or self.phase != "DOCKED" or self.step != "idle":
                reason = "dock is unavailable"
            elif self.battery < 25:
                reason = "charging at dock until 25%"
            elif not self.ready() or not self.at_lid(0.) or not self.within(self.pose_error("dock")):
                reason = "waiting for verified idle dock"
            else:
                self.start_mission(requested_id if keyed else uuid4().hex, room, pickup)
        elif not self.mission_id or requested_id != self.mission_id:
            reason = "mission_id is missing or stale"
        elif command == "service_battery" and self.phase == "RECOVERY_REQUIRED" and self.battery <= 5:
            if self.stopped() and self.at_lid(0.) and self.goal is None and not self.pending_goal and not self.cancel_pending:
                self.battery = 100.
                self.log("battery_replaced")
            else:
                reason = "battery service requires a stationary robot, closed lid and terminated goal"
        elif command == "load" and (self.phase, self.step) == ("WAITING_FOR_LOAD", "waiting"):
            if self.stopped() and self.at_lid(1.25) and self.within(self.pose_error(self.pickup)):
                self.log("load_confirmed", lid_rad=self.lid_sample[1])
                self.prepare_nav("room" + self.destination, "NAVIGATING_TO_ROOM")
            else:
                reason = "loading requires a stopped robot at the loading pose with the lid open"
        elif command == "collect" and (self.phase, self.step) == ("WAITING_FOR_COLLECTION", "waiting"):
            if self.stopped() and self.at_lid(1.25) and self.within(self.pose_error("room" + self.destination)):
                self.log("collection_confirmed", lid_rad=self.lid_sample[1])
                self.prepare_nav("dock", "RETURNING_TO_DOCK")
            else:
                reason = "collection requires a stopped robot at the room pose with the lid open"
        elif (command in ("retry", "return") or command == f"retry_if/{self.failure_serial}") and self.phase == "RECOVERY_REQUIRED":
            if self.pending_goal or self.goal is not None or self.cancel_pending:
                reason = "waiting for the previous Nav2 goal to terminate"
            elif self.battery <= 5:
                reason = "critical battery requires service"
            elif command == "return":
                self.returning_without_delivery = self.returning_without_delivery or self.target != "dock"
                self.prepare_nav("dock", "RETURNING_TO_DOCK")
            else:
                phase = {self.pickup:"DOCKED", "room" + self.destination:"NAVIGATING_TO_ROOM", "dock":"RETURNING_TO_DOCK"}[self.target]
                self.prepare_nav(self.target, phase)
        else:
            reason = "command is not valid in this phase"
        if reason:
            self.log("command_rejected", command=command, requested_id=requested_id, reason=reason)
            res.message = reason
        elif command not in ("status", "snapshot"):
            res.accepted, res.message = True, self.step
        res.phase, res.mission_id = self.phase, self.mission_id
        return res

    def start_mission(self, mission_id, room, pickup="loading"):
        self.destination = room
        self.pickup = pickup
        self.mission_id = mission_id
        self.facts = {}
        self.returning_without_delivery = False
        self.log("mission_started", room=room)
        self.prepare_nav(self.pickup, "DOCKED")

    def tick(self):
        now = self.now()
        if self.battery <= 5 and self.step not in ("idle", "halted"):
            self.fail("Critical battery. Service robot before resuming.")
        self.lid.publish(Float64(data=self.lid_target))
        permit = (self.step == "navigating" and self.goal is not None and self.at_lid(0.)
                  and self.pose_error(self.target) is not None
                  and 0 <= now-self.scan_stamp < .6 and 0 <= now-self.command_time < .35)
        blocked = permit and (now < self.yield_until or self.obstacle_blocks(self.command.linear.x))
        if blocked != self.obstacle_hold:
            self.obstacle_hold = blocked
            self.log("lidar_stop" if blocked else "lidar_stop_released", target=self.target,
                     front_clearance_m=round(self.forward_clearance,3) if isfinite(self.forward_clearance) else None)
        output = Twist()
        self.motion_state = "Holding position"
        if not 0 <= now-self.scan_stamp < .6:
            self.motion_state = "Scan stale · stopped"
        elif blocked:
            self.motion_state = "Waiting for the corridor to clear"
        elif permit:
            output.linear.x = self.command.linear.x
            output.angular.z = self.command.angular.z
            clearance = self.forward_clearance if output.linear.x > 0 else self.rear_clearance
            if abs(output.linear.x) > .012 and clearance < .72:
                output.linear.x *= .55
                output.angular.z *= .55
                self.motion_state = "Slowing near an obstacle"
            elif abs(output.linear.x) + abs(output.angular.z) > .01:
                self.motion_state = "Following the Nav2 path"
        self.drive.publish(output)
        if self.deadline is not None and now >= self.deadline:
            self.fail(f"{self.step} timed out")
        elif self.step == "closing" and self.at_lid(0.) and self.ready():
            self.send_goal()
        elif self.step == "settling":
            self.check_arrival(now)
        elif self.step == "opening" and self.at_lid(1.25) and self.stopped():
            self.transition(self.phase, "waiting")
            self.log("bin_open", target=self.target, lid_rad=self.lid_sample[1])

    def send_goal(self):
        x,y,heading = self.poses[self.target]
        pose = PoseStamped()
        pose.header.frame_id, pose.header.stamp = "map", self.get_clock().now().to_msg()
        pose.pose.position.x, pose.pose.position.y = float(x), float(y)
        pose.pose.orientation.z, pose.pose.orientation.w = sin(heading/2), cos(heading/2)
        self.transition(self.phase, "navigating", 150.)
        self.log("lid_closed", target=self.target, lid_rad=self.lid_sample[1])
        self.pending_goal = True
        self.command_time = -100.
        self.nav.send_goal_async(NavigateToPose.Goal(pose=pose)).add_done_callback(self.goal_response)

    def goal_response(self, future):
        self.pending_goal = False
        self.goal = future.result()
        if not self.goal.accepted:
            self.goal = None
            if self.step == "navigating":
                self.fail("Nav2 rejected the goal")
            return
        self.goal.get_result_async().add_done_callback(self.goal_result)
        if self.step != "navigating":
            self.cancel_goal()

    def goal_result(self, future):
        self.goal = None
        status = future.result().status
        self.log("nav2_result", status=status, target=self.target)
        if self.step != "navigating":
            return
        if status == GoalStatus.STATUS_SUCCEEDED:
            self.transition(self.phase, "settling", 8.)
        else:
            self.fail(f"Nav2 goal ended with status {status}")

    def cancel_goal(self):
        self.cancel_pending = True
        def cancelled(_future):
            self.cancel_pending = False
        self.goal.cancel_goal_async().add_done_callback(cancelled)

    def check_arrival(self, now):
        error = self.pose_error(self.target)
        if not self.stopped() or not self.within(error):
            self.settled_since = None
            return
        if self.settled_since is None:
            self.settled_since = now
            return
        if now-self.settled_since < self.tolerances["settle_s"]:
            return
        self.log("pose_verified", target=self.target, position_error_m=round(error[0],5),
                 heading_error_rad=round(error[1],5))
        if self.target == "dock":
            self.transition("DOCKED", "idle")
            self.log("mission_returned" if self.returning_without_delivery else "mission_complete", target="dock")
        else:
            self.lid_target = 1.25
            phase = "WAITING_FOR_LOAD" if self.target == self.pickup else "WAITING_FOR_COLLECTION"
            self.transition(phase, "opening", 8.)

    def fail(self, reason):
        self.failure_serial += 1
        self.failure_reason = reason
        if self.goal is not None:
            self.cancel_goal()
        self.drive.publish(Twist())
        self.lid_target = 0.
        self.transition("RECOVERY_REQUIRED", "halted")
        self.log("recovery_required", reason=reason, target=self.target, pose_error=self.pose_error(self.target))


def main():
    rclpy.init()
    node = HotelMission()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):
        pass
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == "__main__":
    main()
