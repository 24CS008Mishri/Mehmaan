"""Read-only scan/traffic observer for a floor. Run in the robot's ROS domain."""
import argparse
import json
import math
import time

import rclpy
from rclpy.node import Node
from std_msgs.msg import String
from mehmaan_hotel.srv import Mission

parser = argparse.ArgumentParser()
parser.add_argument("robot", type=int, choices=(1, 2, 3))
parser.add_argument("--seconds", type=int, default=120)
args = parser.parse_args()
rclpy.init()
node = Node("traffic_observer")
traffic = []
prefix = f"/robot_{args.robot}/hotel"
node.create_subscription(String, prefix+"/people", lambda m: traffic.__setitem__(slice(None),json.loads(m.data)), 1)
client = node.create_client(Mission, prefix+"/mission")
deadline = time.monotonic()+args.seconds
hits = holds = 0
closest = math.inf
while time.monotonic()<deadline:
    future = client.call_async(Mission.Request(command="snapshot"))
    rclpy.spin_until_future_complete(node,future,timeout_sec=1)
    if not future.done(): continue
    s=json.loads(future.result().message)
    scan=s.get("lidar",{})
    if scan.get("pose") and s.get("fresh"):
        x,y,a=scan["pose"]
        for name,px,py,heading,_ in traffic:
            distance=math.hypot(px-x,py-y)
            if distance>3: continue
            closest=min(closest,distance)
            matched=0
            for dx,dy in scan["hits"]:
                wx=x+dx*math.cos(a)-dy*math.sin(a)-px
                wy=y+dx*math.sin(a)+dy*math.cos(a)-py
                if abs(wx*math.cos(heading)+wy*math.sin(heading)) < (.47 if name=="service_cart" else .23) and abs(-wx*math.sin(heading)+wy*math.cos(heading)) < .26:
                    matched+=1
            hits+=matched
            if matched and scan["behavior"]=="Waiting for the corridor to clear":holds+=1
    time.sleep(.20)
print("scan hits within actor bounds:",hits,"yield samples with actor visible:",holds,"closest centre separation (m):",round(closest,3))
node.destroy_node()
rclpy.shutdown()
