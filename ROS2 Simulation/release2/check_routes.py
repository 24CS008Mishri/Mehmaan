"""Read-only Nav2 path and encounter coverage check for one running floor."""
import argparse
import json
import math
from pathlib import Path
import rclpy
from rclpy.action import ActionClient
from geometry_msgs.msg import PoseStamped
from nav2_msgs.action import ComputePathToPose

parser=argparse.ArgumentParser()
parser.add_argument('floor',type=int,choices=(1,2,3))
floor=parser.parse_args().floor
root=Path(__file__).resolve().parents[1]
layout=json.loads((root/'ws/src/mehmaan_hotel/config'/('ground-floor.json' if floor==1 else 'upper-gallery.json')).read_text())
loading=layout['poses']['loading']
def pose(coords):
    x,y,a=coords
    msg=PoseStamped()
    msg.header.frame_id='map'
    msg.pose.position.x=float(x)
    msg.pose.position.y=float(y)
    msg.pose.orientation.z=math.sin(a/2)
    msg.pose.orientation.w=math.cos(a/2)
    return msg
rclpy.init()
node=rclpy.create_node('release_route_audit')
client=ActionClient(node,ComputePathToPose,'/compute_path_to_pose')
try:
    assert client.wait_for_server(timeout_sec=15)
    for key,room in layout['rooms'].items():
        goal=ComputePathToPose.Goal(start=pose(loading),goal=pose(room['handoff']),use_start=True,planner_id='GridBased')
        sent=client.send_goal_async(goal)
        rclpy.spin_until_future_complete(node,sent,timeout_sec=10)
        result=sent.result().get_result_async()
        rclpy.spin_until_future_complete(node,result,timeout_sec=10)
        assert result.result().status==4,key
        path=result.result().result.path.poses
        points=[m.pose.position for m in path[::max(1,(len(path)+119)//120)]]
        x=loading[0]+1.65
        y=next(a.y+(b.y-a.y)*(x-a.x)/(b.x-a.x) for a,b in zip(points,points[1:]) if a.x<=x<b.x)
        assert abs(y-loading[1])<.55 and math.dist((x,y),room['handoff'][:2])>.75,key
        assert room['recess_width_m']>.36
        print(f'{floor}{key[-2:]}  crossing ({x:.2f}, {y:.2f})')
finally:
    node.destroy_node()
    rclpy.shutdown()
