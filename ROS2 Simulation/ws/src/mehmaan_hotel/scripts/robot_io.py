#!/usr/bin/env python3
"""Publish the wheel-odometry TF and give the simulated scan its ROS frame."""

import rclpy
from geometry_msgs.msg import TransformStamped
from nav_msgs.msg import Odometry
from rclpy.executors import ExternalShutdownException
from rclpy.node import Node
from rclpy.qos import qos_profile_sensor_data
from sensor_msgs.msg import LaserScan
from tf2_ros import StaticTransformBroadcaster, TransformBroadcaster


class RobotIO(Node):
    def __init__(self):
        super().__init__("hotel_robot_io")
        self.declare_parameter("pause_scan", False)
        self.odom = self.create_publisher(Odometry, "/odom", 10)
        self.scan = self.create_publisher(LaserScan, "/scan", qos_profile_sensor_data)
        self.tf = TransformBroadcaster(self)
        self.static_tf = StaticTransformBroadcaster(self)
        laser = TransformStamped()
        laser.header.stamp = self.get_clock().now().to_msg()
        laser.header.frame_id = "base_link"
        laser.child_frame_id = "laser"
        laser.transform.translation.z = 0.28
        laser.transform.rotation.w = 1.
        self.static_tf.sendTransform(laser)
        self.create_subscription(Odometry, "/hotel/wheel_odom", self.wheel_odom, qos_profile_sensor_data)
        self.create_subscription(LaserScan, "/hotel/scan_raw", self.laser_scan, qos_profile_sensor_data)

    def wheel_odom(self, msg):
        msg.header.frame_id = "odom"
        msg.child_frame_id = "base_link"
        transform = TransformStamped(header=msg.header, child_frame_id=msg.child_frame_id)
        transform.transform.translation.x = msg.pose.pose.position.x
        transform.transform.translation.y = msg.pose.pose.position.y
        transform.transform.rotation = msg.pose.pose.orientation
        self.tf.sendTransform(transform)
        self.odom.publish(msg)

    def laser_scan(self, msg):
        if self.get_parameter("pause_scan").value:
            return
        msg.header.frame_id = "laser"
        self.scan.publish(msg)


def main():
    rclpy.init()
    node = RobotIO()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):
        pass
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == "__main__":
    main()
