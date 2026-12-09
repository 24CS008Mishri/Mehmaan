"""Check all eight Nav2 door and return paths and one physical round trip per floor."""
import argparse
import json
import math
import os
from pathlib import Path
import runpy

import rclpy
from geometry_msgs.msg import PoseStamped
from nav2_msgs.action import ComputePathToPose
from rclpy.action import ActionClient

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('number', type=int, choices=(1,2,3))
args = parser.parse_args()
n = args.number
assert os.environ['IGN_PARTITION'].startswith('phase4c-check-')
prefix = f'/robot_{n}/hotel'
rclpy.init(args=['--ros-args','-r',f'/hotel/mission:={prefix}/mission','-r',
                 f'/hotel/mission_state:={prefix}/mission_state'])
check = runpy.run_path(str(root/'verify-phase1.py'))['Check']()
config = root/'ws/src/mehmaan_hotel/config'
floor = json.loads((config/('ground-floor.json' if n==1 else 'upper-gallery.json')).read_text())
rooms = {k if n==1 else str(n)+k:v['handoff'] for k,v in floor['rooms'].items()}
check.layout['poses'].update(floor['poses'])
planner = ActionClient(check, ComputePathToPose, '/compute_path_to_pose')
def pose(values):
    x,y,a = values
    p = PoseStamped()
    p.header.frame_id = 'map'
    p.pose.position.x, p.pose.position.y = float(x),float(y)
    p.pose.orientation.z, p.pose.orientation.w = math.sin(a/2),math.cos(a/2)
    return p

try:
    assert check.client.wait_for_service(timeout_sec=60)
    check.until(lambda:'(ready)' in check.send('status').message,90)
    assert planner.wait_for_server(timeout_sec=20)
    for room,door in rooms.items():
        for start,end in [(floor['poses']['loading'],door),(door,floor['poses']['dock'])]:
            goal=ComputePathToPose.Goal(start=pose(start),goal=pose(end),use_start=True,planner_id='GridBased')
            req=planner.send_goal_async(goal)
            check.until(req.done,10)
            assert req.result().accepted
            result=req.result().get_result_async()
            check.until(result.done,20)
            assert result.result().status==4 and len(result.result().result.path.poses)>1,room
        print('PASS Nav2 round-trip plan', room, flush=True)
    foreign = '201' if n==1 else '101'
    check.send('start/'+foreign,accepted=False)
    room=f'{n}08'
    check.layout['poses']['room'+room]=rooms[room]
    mid=check.send('start/'+room).mission_id
    for event,target,cmd in [('bin_open','loading','load'),('bin_open','room'+room,'collect'),('mission_complete','dock',None)]:
        actual=check.event(mid,event,target,timeout=240)
        assert actual['event']==event,actual
        if cmd: check.stationary(.7)
        check.measure(mid,target)
        if cmd: check.send(cmd,mid)
    print('PASS physical mission',room,mid,flush=True)
finally:
    check.destroy_node()
    rclpy.shutdown()
