#!/usr/bin/env python3
"""Localize against the occupied cells using lidar endpoints and wheel odometry."""

from math import cos, sin
from pathlib import Path

from geometry_msgs.msg import TransformStamped
from nav_msgs.msg import OccupancyGrid
import numpy as np
import rclpy
from rclpy.duration import Duration
from rclpy.executors import ExternalShutdownException
from rclpy.node import Node
from rclpy.qos import DurabilityPolicy, QoSProfile, qos_profile_sensor_data
from rclpy.time import Time
from scipy.ndimage import distance_transform_edt, map_coordinates
from sensor_msgs.msg import LaserScan
from tf2_ros import Buffer, TransformBroadcaster, TransformException, TransformListener
import yaml


def yaw(q):
    return np.arctan2(2*(q.w*q.z+q.x*q.y), 1-2*(q.y*q.y+q.z*q.z))


def grid_offsets(xy_step, angle_step, extent):
    axis = np.arange(-extent,extent+1)
    return np.stack(np.meshgrid(axis*xy_step,axis*xy_step,axis*angle_step),axis=-1).reshape(-1,3)


class MapLocalizer(Node):
    def __init__(self):
        super().__init__("hotel_map_localizer")
        path = self.declare_parameter("layout", "").value
        self.dock = np.asarray(yaml.safe_load(Path(path).read_text())["poses"]["dock"])
        self.correction = self.dock.copy()
        self.field = None
        self.resolution = None
        self.origin = None
        self.scan = None
        self.last_scan = -1
        self.score = None
        self.last_match = None
        self.offsets = (grid_offsets(.065,.045,2), grid_offsets(.019,.013,2),
                        grid_offsets(.006,.004,1))
        self.buffer = Buffer()
        self.listener = TransformListener(self.buffer,self)
        self.broadcaster = TransformBroadcaster(self)
        self.create_subscription(OccupancyGrid,"/map",self.receive_map,
                                 QoSProfile(depth=1,durability=DurabilityPolicy.TRANSIENT_LOCAL))
        self.create_subscription(LaserScan,"/scan",self.receive_scan,qos_profile_sensor_data)
        self.create_timer(.10,self.update)
        self.create_timer(5.,self.report)

    def receive_map(self,msg):
        self.resolution = msg.info.resolution
        self.origin = np.array([msg.info.origin.position.x,msg.info.origin.position.y])
        grid = np.asarray(msg.data).reshape(msg.info.height,msg.info.width)
        free = grid == 0
        signed = distance_transform_edt(free) - distance_transform_edt(~free)
        self.field = signed*self.resolution - np.sign(signed)*self.resolution/2
        self.get_logger().info("Loaded occupancy distance field for lidar scan matching")

    def receive_scan(self,msg):
        self.scan = msg

    def match(self, pose, endpoints):
        for offsets in self.offsets:
            candidates = pose + offsets
            x,y,a = candidates.T
            c,s = np.cos(a)[:,None],np.sin(a)[:,None]
            px,py = endpoints
            col = (x[:,None]+c*px-s*py-self.origin[0])/self.resolution-.5
            row = (y[:,None]+s*px+c*py-self.origin[1])/self.resolution-.5
            distance = abs(map_coordinates(self.field,[row,col],order=1,mode="constant",cval=.35))
            # Cap outlier contributions from the lid, temporary barriers and unmodelled trim.
            score = np.minimum(distance,.15).mean(axis=1)
            penalty = np.square(offsets).sum(axis=1)*.055
            best = np.argmin(score+penalty)
            pose = candidates[best]
        return pose, score[best]

    def update(self):
        if self.field is None or self.scan is None:
            return
        scan = self.scan
        stamp = Time.from_msg(scan.header.stamp)
        if stamp.nanoseconds <= self.last_scan:
            return
        try:
            odom = self.buffer.lookup_transform("odom","base_link",stamp).transform
        except TransformException:
            return
        self.last_scan = stamp.nanoseconds
        index = np.arange(0,len(scan.ranges),4)
        ranges = np.asarray(scan.ranges)[index]
        mask = np.isfinite(ranges) & (ranges > .32) & (ranges < scan.range_max-.02)
        if np.count_nonzero(mask) < 40:
            return
        ranges = ranges[mask]
        angles = scan.angle_min+index[mask]*scan.angle_increment
        endpoints = np.array([ranges*np.cos(angles),ranges*np.sin(angles)])
        x,y = odom.translation.x,odom.translation.y
        theta = self.correction[2]
        pose = np.array([self.correction[0]+cos(theta)*x-sin(theta)*y,
                         self.correction[1]+sin(theta)*x+cos(theta)*y,
                         theta+yaw(odom.rotation)])
        pose, self.score = self.match(pose,endpoints)
        if self.score < .092:
            theta = pose[2]-yaw(odom.rotation)
            self.correction = np.array([pose[0]-cos(theta)*x+sin(theta)*y,
                                        pose[1]-sin(theta)*x-cos(theta)*y,theta])
            self.last_match = stamp
        # Keep brief occlusions traversable on wheel odometry. Stale matching lets
        # map TF time out, which stops goal acceptance and costmap updates.
        if self.last_match is None or (stamp-self.last_match).nanoseconds > 2_000_000_000:
            return
        transform = TransformStamped()
        # Nav2 transforms newer odometry between lidar updates.
        transform.header.stamp = (stamp + Duration(seconds=.22)).to_msg()
        transform.header.frame_id,transform.child_frame_id = "map","odom"
        transform.transform.translation.x,transform.transform.translation.y = self.correction[:2]
        transform.transform.rotation.z = sin(self.correction[2]/2)
        transform.transform.rotation.w = cos(self.correction[2]/2)
        self.broadcaster.sendTransform(transform)

    def report(self):
        if self.score is not None:
            self.get_logger().info(f"Capped lidar wall residual {self.score:.4f} m")


def main():
    rclpy.init()
    node = MapLocalizer()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):
        pass
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == "__main__":
    main()
