#!/usr/bin/env python3
"""Opt-in Fortress encounters. Only the hotel mission service commands the robot."""
import argparse
import json
import math
import os
from pathlib import Path
import runpy
import subprocess
import threading
import time

import rclpy
from geometry_msgs.msg import Twist
from nav_msgs.msg import Path as NavPath
from rclpy.qos import qos_profile_sensor_data
from sensor_msgs.msg import LaserScan

root = Path(__file__).resolve().parents[1]
base = runpy.run_path(str(root / 'phase4b/verify-routes.py'))
world = '/world/hotel_ground/'
actor = 'gallery_visitor'


def stream(topic, callback):
    process = subprocess.Popen(['stdbuf','-oL','ign','topic','-e','--json-output','-t',topic],
                               stdout=subprocess.PIPE, text=True)
    def read():
        for line in process.stdout:
            callback(json.loads(line))
    threading.Thread(target=read, daemon=True).start()
    return process


def shape(name, geometry, pos, color):
    material = f'<material><ambient>{color} 1</ambient><diffuse>{color} 1</diffuse></material>'
    return (f'<visual name="{name}"><pose>{pos} 0 0 0</pose><geometry>{geometry}</geometry>{material}</visual>')


class Encounter(base['Check']):
    def __init__(self, kind):
        super().__init__()
        self.kind = kind
        self.xy = None
        self.station = 8.
        self.sweep = None
        self.actor_y = None
        self.clearances = []
        self.floor_contacts = 0
        self.other_contacts = set()
        self.scans = []
        self.contact_messages = self.contacts = self.hits = 0
        self.cmd = (0., 0.)
        self.samples = []
        self.paths = []
        self.scan_time = None
        self.streams = [stream(world+'dynamic_pose/info',self.truth)]
        topics = subprocess.check_output(['ign','topic','-l'], text=True).splitlines()
        for topic in topics:
            if '/model/delivery_robot/' in topic and topic.endswith('/contact'):
                self.streams.append(stream(topic,self.contacts_received))
        self.create_subscription(Twist,'/hotel/cmd_vel',self.velocity,10)
        self.create_subscription(LaserScan,'/scan',self.scan,qos_profile_sensor_data)
        self.create_subscription(NavPath,'/plan',self.plan,10)

    def truth(self, msg):
        for p in msg.get('pose',[]):
            if p['name'] != 'delivery_robot':
                continue
            pos,q = p['position'],p['orientation']
            x,y = pos.get('x',0.),pos.get('y',0.)
            a = 2*math.atan2(q.get('z',0.),q.get('w',1.))
            self.xy = (x,y,a)
            if self.actor_y is not None:
                # Lower bound using a circumscribed robot footprint and actor bounding box.
                dx=max(0.,abs(x-self.station)-self.half_x)
                low,high=self.sweep or (self.actor_y,self.actor_y)
                dy=max(0.,low-y-self.half_y,y-high-self.half_y)
                self.clearances.append(math.hypot(dx,dy)-math.hypot(.18,.158))

    def velocity(self,msg):
        self.cmd = (msg.linear.x,msg.angular.z)
        if self.xy:
            self.samples.append((time.monotonic(),*self.xy,*self.cmd))

    def scan(self,msg):
        self.scan_time=msg.header.stamp.sec+msg.header.stamp.nanosec*1e-9
        self.scans.append((self.scan_time,time.monotonic(),self.cmd))
        if not self.xy or self.actor_y is None:
            return
        x,y,yaw=self.xy
        for i,d in enumerate(msg.ranges):
            if not math.isfinite(d): continue
            a=yaw+msg.angle_min+i*msg.angle_increment
            if abs(x+d*math.cos(a)-self.station)<self.half_x+.045 and abs(y+d*math.sin(a)-self.actor_y)<self.half_y+.045:
                self.hits+=1

    def plan(self,msg):
        # Compare the lateral coordinate of actual paths at one fixed map cross-section.
        for a,b in zip(msg.poses,msg.poses[1:]):
            u,v=a.pose.position,b.pose.position
            if u.x <= self.station < v.x and min(u.y,v.y)>5.9:
                self.paths.append(u.y+(v.y-u.y)*(self.station-u.x)/(v.x-u.x))
                break

    def contacts_received(self,msg):
        self.contact_messages+=1
        for pair in msg.get('contact',[]):
            if actor in str(pair): self.contacts+=1
            elif 'stone_floor' in str(pair): self.floor_contacts+=1
            else:
                names=tuple(sorted(pair.get(k,{}).get('name','') for k in ['collision1','collision2']))
                self.other_contacts.add(names)

    def spawn(self):
        person=self.kind=='crossing'
        self.half_x,self.half_y=(.21,.21) if person else (.32,.88 if self.kind=='block' else .30)
        self.actor_y=6.8 if self.kind=='block' else 6.05
        geom=('<cylinder><radius>.21</radius><length>.91</length></cylinder>' if person else
              f'<box><size>.64 {2*self.half_y} .90</size></box>')
        body=shape('coat' if person else 'cases',geom,'0 0 .49','.17 .37 .39')
        if person: body+=shape('head','<sphere><radius>.15</radius></sphere>','0 0 1.12','.65 .42 .28')
        else:
            for wx in [-.22,.22]:
                for wy in [-self.half_y+.08,self.half_y-.08]:
                    body+=shape('wheel_'+str(wx)+'_'+str(wy),'<sphere><radius>.075</radius></sphere>',f'{wx} {wy} .075','.12 .13 .13')
            body+=shape('handle','<box><size>.06 .5 .35</size></box>','.28 0 1.0','.6 .5 .32')
        sdf=(f'<sdf version="1.8"><model name="{actor}"><static>true</static><pose>{self.station} {self.actor_y} 0 0 0 0</pose>'
             f'<link name="body">{body}<collision name="solid"><pose>0 0 .49 0 0 0</pose><geometry>{geom}</geometry></collision>'
             '</link></model></sdf>')

        base['world_service'](world+'create','EntityFactory','sdf: '+json.dumps(sdf))

    def move(self,y):
        self.sweep=sorted((self.actor_y,y))
        base['world_service'](world+'set_pose','Pose',f'name:"{actor}" position {{x:{self.station} y:{y}}} orientation {{w:1}}')
        self.actor_y=y
        self.sweep=None

    def encounter(self,mission):
        if self.kind=='clear':
            return
        if self.kind=='stale':
            self.until(lambda: self.xy and self.xy[0]>1 and self.cmd[0]>.2)
            print('STALE begin',mission,self.scan_time,self.xy,self.cmd,flush=True)
            def pause(value):
                subprocess.run(['ros2','param','set','/hotel_robot_io','pause_scan',value],check=True)
            try:
                pause('true')
                self.spin_for(1.3)
                start=len(self.samples)
                self.stationary(2.)
                assert len(self.samples)>start and all(abs(v)+abs(w)<.001 for *_,v,w in self.samples[start:])
                print('STALE verified',self.scan_time,self.xy,self.cmd,flush=True)
            finally:
                pause('false')
            return
        self.until(lambda: self.xy and self.xy[0]> (6.75 if self.kind=='crossing' else 4.9) and self.xy[1]>6)
        snapshot = self.send('status')
        if snapshot.mission_id != mission or snapshot.phase != 'NAVIGATING_TO_ROOM' or snapshot.message.split()[0] != 'navigating':
            raise RuntimeError('Expected the same outbound Room 108 mission before spawning the actor')
        encounter_start=len(self.samples)
        self.spawn()
        try:
            if self.kind=='crossing':
                for y in [6.25,6.45,6.65,6.8]: self.move(y)
                self.spin_for(3.)
                for y in [7.,7.2,7.4,7.65]: self.move(y)
            elif self.kind=='cart':
                for y in [6.16,6.26,6.36]: self.move(y)
                self.until(lambda: self.xy[0]>9.0,90)
            else:
                self.event(mission,'recovery_required',timeout=180)
                self.stationary(1.)
        finally:
            base['world_service'](world+'remove','Entity',f'name:"{actor}" type:MODEL')
            self.actor_y=None
        # Report the longest near-stationary interval observed during the encounter.
        stopped_at=None
        dwell=0.
        at_rest=None
        for t,x,y,a,v,w in self.samples[encounter_start:]:
            if abs(v)>.01 or abs(w)>.03 or (at_rest and math.dist((x,y),at_rest)>.012):
                stopped_at=at_rest=None
            elif stopped_at is None:
                stopped_at,at_rest=t,(x,y)
            else:
                dwell=max(dwell,t-stopped_at)
        print('HOLD during encounter wall_s',round(dwell,3),flush=True)
        print('ENCOUNTER',self.kind,mission,'hit_count',self.hits,'clearance_lower_bound',min(self.clearances),
              'robot_contacts',self.contacts,'contact_messages',self.contact_messages,
              'path_y_range', (min(self.paths),max(self.paths)) if self.paths else None, flush=True)
        if self.kind=='block':
            self.spin_for(2.)
            self.send('retry',mission)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('kind',choices=['clear','crossing','cart','block','stale'])
    parser.add_argument('--robot',type=int,choices=(1,2,3),help='Robot number in an isolated Phase 4C launch')
    parser.add_argument('--observe-mission',help='Run the actor only during this website mission')
    args=parser.parse_args()
    if (os.environ.get('ROS_LOCALHOST_ONLY') != '1' or
            (not os.environ.get('IGN_PARTITION') or os.environ['IGN_PARTITION'].startswith('mehmaan-phase2')) or
            os.environ.get('ROS_DOMAIN_ID') in (None, '', '95')):
        parser.error('An isolated loopback ROS domain and Gazebo partition are required')
    if args.observe_mission and args.kind != 'crossing':
        parser.error('--observe-mission is for the pedestrian crossing only')
    room = f'{args.robot or 1}08'
    target = 'room'+room
    remaps = []
    if args.robot:
        prefix = f'/robot_{args.robot}'
        remaps = ['--ros-args']
        for topic in ('/hotel/mission','/hotel/mission_state','/hotel/cmd_vel','/scan'):
            remaps.extend(['-r',topic+':='+prefix+topic])
        if args.robot > 1:
            world = f'/world/hotel_floor_{args.robot}/'
    rclpy.init(args=remaps)
    c=Encounter(args.kind)
    try:
        assert c.client.wait_for_service(timeout_sec=20)
        if args.observe_mission:
            mission=args.observe_mission
        else:
            c.until(lambda:'(ready)' in c.send('status').message,40)
            mission=c.send('start/'+room).mission_id
            c.event(mission,'bin_open','loading')
            c.send('load',mission)
        c.encounter(mission)
        if not args.observe_mission:
            outcome=c.event(mission,'bin_open',target,timeout=180,
                            after=max([i+1 for i,r in enumerate(c.reports) if args.kind=='block' and
                                       r.get('mission_id')==mission and r.get('event')=='recovery_required'] or [0]))
            if args.kind=='stale' and outcome['event']=='recovery_required':
                after=len(c.reports)
                c.spin_for(2)
                c.send('retry',mission)
                outcome=c.event(mission,'bin_open',target,timeout=180,after=after)
            assert outcome['event']=='bin_open',outcome
            layout = base['layout']
            key = '108'
            if args.robot in (2,3):
                layout = json.loads((root/'ws/src/mehmaan_hotel/config/upper-gallery.json').read_text())
                key = '08'
                c.layout['poses'].update(layout['poses'])
            c.layout['poses'][target]=layout['rooms'][key]['handoff']
            c.measure(mission,target)
            c.send('collect',mission)
            assert c.event(mission,'mission_complete','dock',timeout=180)['event']=='mission_complete'
            c.measure(mission,'dock')
        print('OTHER CONTACT PAIRS', sorted(c.other_contacts),flush=True)
        print('CONTACTS messages',c.contact_messages,'floor',c.floor_contacts,'actor',c.contacts,flush=True)
        print('SCAN sim_s, wall_s, gated_twist',[(round(s,3),round(t-c.samples[0][0],3),v) for s,t,v in c.scans[::8]],flush=True)
        print('MOTION',[(round(t-c.samples[0][0],2),round(x,3),round(y,3),round(v,3),round(w,3))
                        for t,x,y,a,v,w in c.samples[::4]],flush=True)
    finally:
        for proc in c.streams: proc.terminate()
        c.destroy_node()
        rclpy.shutdown()
