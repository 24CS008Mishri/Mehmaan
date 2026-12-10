"""Summarize a single rehearsal using the private app trace and independent Fortress poses."""
import argparse
import bisect
import json
import math
import re
import statistics
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('worlds', type=Path)
parser.add_argument('fixture', type=Path)
parser.add_argument('output', type=Path)
args=parser.parse_args()
output=args.output
output.mkdir(exist_ok=True,parents=True)
trace=json.loads((args.fixture/'trace.json').read_text())
# Use non-overlapping wall-time windows. Require displacement on every robot.
idle=[]; moving=[]; start=trace[0]
for end in trace[1:]:
    elapsed=end['wall']-start['wall']
    if elapsed<1: continue
    a,b=start['stations'],end['stations']
    rtf=[round((v['sim']-u['sim'])/elapsed,3) for u,v in zip(a,b)]
    if all(u['phase']==v['phase']=='DOCKED' for u,v in zip(a,b)): idle.append(rtf)
    if all(u['pose'] and v['pose'] and u['mission']==v['mission'] and u['step']==v['step']=='navigating'
           and math.dist(u['pose'][:2],v['pose'][:2])>.04 for u,v in zip(a,b)): moving.append(rtf)
    start=end

def performance(rows):
    return dict(windows=len(rows),median_rtf=[round(statistics.median(col),3) for col in zip(*rows)])
result={'performance':{'docked':performance(idle),'all_three_moving':performance(moving)},'deliveries':[]}
cfg=Path(__file__).resolve().parents[1]/'ws/src/mehmaan_hotel/config'
actor=[]
ground_truth={}
mission_events=[]
for n,room in enumerate(('108','206','308'),1):
    poses=[]; heights=[]
    for line in (args.worlds/f'poses-{n}.log').read_text().splitlines():
        s,name,x,y,yaw,*z=line.split()
        sample=(float(s),float(x),float(y),float(yaw))
        if name=='delivery_robot':
            poses.append(sample)
            if z: heights.append(float(z[0]))
        else: actor.append(sample)
    if n==1: ground_truth={row[0]:row for row in poses}
    times=[row[0] for row in poses]
    layout=json.loads((cfg/('ground-floor.json' if n==1 else 'upper-gallery.json')).read_text())
    targets={'dock':layout['poses']['dock'],'room'+room:layout['rooms'][room if n==1 else room[1:]]['handoff']}
    trip={'room':room,'robot':f'robot_{n}','poses':{},'world_robot_z_range_m':[min(heights),max(heights)] if heights else None}
    for line in (args.fixture/f'bridge-{n}.log').read_text().splitlines():
        if not line.startswith('ROS {'):continue
        event=json.loads(line[4:])
        if event.get('destination')!=room:continue
        if event['event'] in ('transition','bin_open','lid_closed','nav2_result','pose_verified','mission_complete','recovery_required'):
            mission_events.append(dict(robot=n,**event))
        if event['event']!='pose_verified' or event.get('target') not in targets:continue
        t=event['sim_s'];i=bisect.bisect_left(times,t)
        pt=min(poses[max(0,i-1):i+1],key=lambda r:abs(r[0]-t))
        assert abs(pt[0]-t)<.25, (n,pt,t)
        x,y,h=targets[event['target']]
        trip['mission']=event['mission_id']
        trip['poses'][event['target']]={'sim_s':t,'truth':pt,'position_error_m':round(math.hypot(pt[1]-x,pt[2]-y),4),
            'heading_error_rad':round(abs(math.atan2(math.sin(pt[3]-h),math.cos(pt[3]-h))),4)}
    assert set(trip['poses'])==set(targets)
    lines=(args.worlds/f'contacts-{n}.log').read_text().splitlines()
    trip['contact_messages']=int(next(line.split()[-1] for line in lines if line.startswith('messages ')))
    trip['unexpected_contact_pairs']=[line for line in lines[2:] if 'stone_floor' not in line]
    trip['arrival_and_dock_pass']=all(p['position_error_m']<=.15 and p['heading_error_rad']<=.16 for p in trip['poses'].values())
    result['deliveries'].append(trip)

cross=(args.fixture/'crossing.log').read_text()
metrics=re.search(r'ENCOUNTER crossing (\w+) hit_count (\d+) clearance_lower_bound (\S+) robot_contacts (\d+)',cross)
assert metrics and metrics[1]==result['deliveries'][0]['mission']
track=[row for row in trace if row['stations'][0]['mission']==metrics[1]]
entries=[]
for sim,x,y,h in actor:
    if not entries or abs(y-entries[-1][2])>.01:entries.append([sim,x,y])
# Measure continued outbound travel after the last actor pose observation.
assert actor
depart=next((row['stations'][0] for row in track if row['stations'][0]['sim']>actor[-1][0] and
             row['stations'][0]['pose'] and row['stations'][0]['pose'][0]>8.6 and row['stations'][0]['phase']=='NAVIGATING_TO_ROOM' and
             row['stations'][0]['behavior']=='Following the Nav2 path'),None)
result['crossing']={'mission':metrics[1],'actor_waypoints':entries,'scan_hits':int(metrics[2]),
    'clearance_lower_bound_m':float(metrics[3]),'actor_contacts':int(metrics[4]),
    'stationary_wall_s':float(re.search(r'HOLD during encounter wall_s (\S+)',cross)[1]),
    'resumed_outbound':depart}
aligned=[(p,ground_truth[p[0]]) for p in actor if p[0] in ground_truth]
result['crossing']['minimum_sampled_surface_gap_m']=round(min(
    math.dist(p[1:3],r[1:3])-math.hypot(.18,.158)-.21 for p,r in aligned),4)
result['crossing']['world_samples']=[{'sim_s':p[0],'pedestrian_xy':p[1:3],'robot_xy':r[1:3]} for p,r in aligned]
events=[json.loads(line[4:]) for line in (args.fixture/'bridge-1.log').read_text().splitlines() if line.startswith('ROS {')]
result['crossing']['gate_events']=[{'sim_s':e['sim_s'],'event':e['event']} for e in events if
    e.get('mission_id')==metrics[1] and e.get('event','').startswith('lidar_stop') and actor[0][0]-.6<=e['sim_s']<=actor[-1][0]+4]
result['crossing']['pass']=bool(depart and int(metrics[2]) and float(metrics[3])>0 and int(metrics[4])==0 and
    result['crossing']['stationary_wall_s']>.5 and len(entries)>2 and entries[-1][2]-entries[0][2]>1.)
(output/'mission-events.ndjson').write_text(''.join(json.dumps(event)+'\n' for event in mission_events))
(output/'measurements.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result,indent=2))
