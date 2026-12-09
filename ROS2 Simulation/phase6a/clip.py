"""Compose sampled staff frames with a ground-truth inset for the pedestrian crossing."""
import bisect
import json
import math
import sys
from pathlib import Path
import subprocess

from PIL import Image,ImageDraw,ImageFont

fixture,worlds,out=map(Path,sys.argv[1:])
trace=json.loads((fixture/'trace.json').read_text())
frames=sorted((fixture/'frames').glob('*.jpg'))
walls=[r['wall'] for r in trace]
sims=[r['stations'][0]['sim'] for r in trace]
capture=[p.stat().st_mtime for p in frames]
def nearest(seq,t):
    i=bisect.bisect_left(seq,t)
    return min(range(max(0,i-1),min(len(seq),i+1)),key=lambda j:abs(seq[j]-t))
samples={}
for line in (worlds/'poses-1.log').read_text().splitlines():
    sim,name,x,y,*_=line.split()
    samples.setdefault(name,[]).append(tuple(map(float,(sim,x,y))))
person=samples['gallery_visitor']; robot=samples['delivery_robot']
assert person and frames
times={k:[r[0] for r in v] for k,v in samples.items()}
entry,exit_time=person[0][0],person[-1][0]
depart=next(r['wall'] for r in trace if r['stations'][1]['phase']=='NAVIGATING_TO_ROOM')
font_dir=Path('/usr/share/fonts/truetype/dejavu')
def font(size,bold=False):return ImageFont.truetype(str(font_dir/('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf')),size)
# MP4 encoding is unnecessary for the installed browser. Pipe JPEGs to its WebM encoder.
encoder=Path(__file__).resolve().parents[1]/'.browsers/ffmpeg-1013/ffmpeg-linux'
process=subprocess.Popen([str(encoder),'-loglevel','error','-y','-f','image2pipe','-c:v','mjpeg','-framerate','8','-i','pipe:0','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-b:v','950k',str(out)],stdin=subprocess.PIPE)
def panel(wall,sim,crossing):
    frame=Image.open(frames[nearest(capture,wall)]).convert('RGB')
    canvas=Image.new('RGB',(960,616),'#152c2a'); canvas.paste(frame.resize((720,555)),(0,0))
    d=ImageDraw.Draw(canvas)
    def label(x,y,s,size=15,ink='#e9e4d7',bold=False):d.text((x,y),s,font=font(size,bold),fill=ink)
    label(738,24,'MEHMAAN',21,bold=True)
    label(738,55,'PHASE 6A  /  LIVE RUN',13,'#d2b98a')
    if crossing:
        label(738,130,'Room 108 corridor',18,bold=True)
        label(738,162,'Gazebo world poses',13)
        def point(row):return (745+(row[1]-5.8)*51,260-(row[2]-6.8)*42)
        d.rounded_rectangle((733,221,948,302),radius=3,fill='#334e4c')
        rr=robot[nearest(times['delivery_robot'],sim)]
        x,y=point(rr); d.ellipse((x-8,y-8,x+8,y+8),fill='#94e2d4')
        if entry<=sim<=exit_time:
            pr=person[nearest(times['gallery_visitor'],sim)];x,y=point(pr)
            d.ellipse((x-7,y-7,x+7,y+7),fill='#f3b16e')
        label(740,327,'● Robot 1',15,'#94e2d4');label(740,354,'● Pedestrian',15,'#f3b16e')
        label(740,401,'Ground sim %.1f s'%sim,15)
        before=robot[nearest(times['delivery_robot'],sim-.45)]
        speed=math.dist(rr[1:],before[1:])/max(.001,rr[0]-before[0])
        label(740,430,'Measured %.2f m/s'%speed,15)
        behavior=trace[nearest(sims,sim)]['stations'][0]['behavior'] or ''
        if 'Waiting for the corridor' in behavior:label(740,464,'Yielding',16,'#f3b16e',True)
        elif 'Following' in behavior:label(740,464,'Following Nav2 path',15,'#94e2d4')
    else:
        label(738,130,'Staff camera',18,bold=True);label(738,173,'Floor-local departure',15)
        label(738,204,'Fleet and LiDAR',15)
        station=trace[nearest(walls,wall)]['stations'][1]
        label(738,278,'Robot 2  /  Room 206',16,bold=True)
        label(738,311,'Second-floor telemetry',13)
        if station['pose']:
            x,y,_=station['pose']
            label(738,346,'x %.2f m  y %.2f m'%(x,y),14)
        label(738,382,station['phase'].replace('_',' ').title(),14,'#94e2d4')
    label(24,571,'Three-floor rehearsal',20,bold=True);label(285,575,'Sampled staff viewport   /   Accelerated playback',15)
    canvas.save(process.stdin,format='JPEG',quality=82)
try:
    for i in range(34):
        wall=max(capture[0],depart-8)+i*.52
        panel(wall,sims[nearest(walls,wall)],False)
    for i in range(72):
        sim=entry-2 + (exit_time-entry+7)*i/71
        wall=walls[nearest(sims,sim)]
        panel(wall,sim,True)
finally:
    process.stdin.close()
    if process.wait():raise RuntimeError('WebM encoder failed')
