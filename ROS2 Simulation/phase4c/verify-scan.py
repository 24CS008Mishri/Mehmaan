"""Briefly pause robot 2's scan during motion in the isolated acceptance run."""
import os
import time
import rclpy
from geometry_msgs.msg import Twist
from nav_msgs.msg import Odometry
from rcl_interfaces.srv import SetParameters
from rclpy.node import Node
from rclpy.parameter import Parameter

assert os.environ['ROS_DOMAIN_ID']=='82' and os.environ['IGN_PARTITION']=='phase4c-check-2'
rclpy.init()
node=Node('scan_loss_verifier')
cmd=[]
velocity=[]
node.create_subscription(Twist,'/robot_2/hotel/cmd_vel',lambda m:cmd.append((m.linear.x,m.angular.z)),10)
node.create_subscription(Odometry,'/odom',lambda m:velocity.append((m.twist.twist.linear.x,m.twist.twist.angular.z)),10)
client=node.create_client(SetParameters,'/hotel_robot_io/set_parameters')
def until(condition,timeout):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        if condition():return
        rclpy.spin_once(node,timeout_sec=.05)
    raise TimeoutError()
def pause(value):
    p=Parameter('pause_scan',value=value).to_parameter_msg()
    future=client.call_async(SetParameters.Request(parameters=[p]))
    until(future.done,5)
    assert future.result().results[0].successful
try:
    until(lambda: cmd and abs(cmd[-1][0])>.18,90)
    print('Moving before scan interruption',cmd[-1],flush=True)
    pause(True)
    until(lambda:cmd[-1]==(0.,0.) and velocity and abs(velocity[-1][0])<.01,5)
    start=time.monotonic();cmd.clear();velocity.clear()
    until(lambda:time.monotonic()-start>1.2,3)
    assert cmd and all(v==(0.,0.) for v in cmd)
    assert velocity and max(abs(x)+abs(w) for x,w in velocity)<.025
    print('PASS stale scan hold',len(cmd),'zero twists',len(velocity),'stationary odometry samples')
finally:
    pause(False)
    node.destroy_node()
    rclpy.shutdown()
