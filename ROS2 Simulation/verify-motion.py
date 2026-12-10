"""Verify ROS odometry and Gazebo's independently queried physical model pose."""

import math
import re
import subprocess
import time

import rclpy
from geometry_msgs.msg import Twist
from nav_msgs.msg import Odometry


def model_position(label):
    command = ["ign", "model", "-m", "phase0_robot", "--pose"]
    print(f"$ {' '.join(command)} ({label})")
    result = subprocess.run(command, capture_output=True, text=True, timeout=15)
    print(result.stdout.rstrip())
    if result.stderr:
        print(result.stderr.rstrip())
    result.check_returncode()
    match = re.search(r"Pose[^\n]*:\s*\[([^\]]+)\]", result.stdout)
    if not match:
        raise RuntimeError("Gazebo did not report the test robot's model position.")
    x, y, z = match[1].replace("|", " ").split()
    return float(x), float(y), float(z)


def verify(node):
    samples = []
    node.create_subscription(Odometry, "/phase0/odom", samples.append, 10)
    velocity = node.create_publisher(Twist, "/phase0/cmd_vel", 10)

    def publish_for(command, seconds):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            velocity.publish(command)
            tick = time.monotonic() + 0.05
            while (remaining := tick - time.monotonic()) > 0:
                rclpy.spin_once(node, timeout_sec=remaining)

    deadline = time.monotonic() + 30
    while not samples or not velocity.get_subscription_count():
        if time.monotonic() >= deadline:
            raise RuntimeError("Timed out waiting for bridged odometry or a cmd_vel subscriber.")
        rclpy.spin_once(node, timeout_sec=0.1)

    stop = Twist()
    publish_for(stop, 0.5)
    before = model_position("before ROS velocity command")
    odom_before = samples[-1]
    command = Twist()
    command.linear.x = 0.25
    print("Publishing geometry_msgs/msg/Twist on /phase0/cmd_vel at 20 Hz: linear.x=0.25 m/s for 3 s")
    try:
        publish_for(command, 3)
    finally:
        publish_for(stop, 0.7)
    after = model_position("after ROS velocity command and stop")
    rclpy.spin_once(node, timeout_sec=0.2)
    odom_after = samples[-1]
    start = odom_before.pose.pose.position
    end = odom_after.pose.pose.position
    gazebo_delta = math.dist(before[:2], after[:2])
    odom_delta = math.hypot(end.x - start.x, end.y - start.y)
    print(f"ROS odometry xy: ({start.x:.6f}, {start.y:.6f}) -> ({end.x:.6f}, {end.y:.6f}) m")
    print(f"Gazebo ground-truth XY displacement: {gazebo_delta:.6f} m")
    print(f"ROS odometry XY displacement: {odom_delta:.6f} m")
    if (
        not math.isfinite(gazebo_delta)
        or not math.isfinite(odom_delta)
        or after[0] - before[0] < 0.2
        or end.x - start.x < 0.2
        or odom_before.header.stamp == odom_after.header.stamp
        or odom_after.header.frame_id != "odom"
        or odom_after.child_frame_id != "base_link"
    ):
        raise RuntimeError("Expected at least 0.2 m forward in both Gazebo pose and fresh ROS odometry.")
    print("PASS: ROS command moved the Gazebo robot and updated bridged odometry.")


if __name__ == "__main__":
    rclpy.init()
    smoke_node = rclpy.create_node("mehmaan_phase0_smoke")
    try:
        verify(smoke_node)
    finally:
        smoke_node.destroy_node()
        rclpy.shutdown()
