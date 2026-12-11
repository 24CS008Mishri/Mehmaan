'use client';
import { floorNames, robots, type RobotId } from '../phase4b/routes';
import LidarView from '../phase4b1/LidarView';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CameraMode, Snapshot } from './types';
import styles from './simulation.module.css';
import hotelStyles from '../phase4a/preview.module.css';

const copy = {
  queued:['Order received','Your order is waiting for a robot assignment.'],
  dispatch:['Assignment reserved','The robot is preparing to leave its dock.'],
  loading:['Approaching the loading bay','The bin will open when the robot stops at reception.'],
  load:['Ready to load','Place the order in the open bin at reception.'],
  departing:['Securing the order','The lid is closing before departure.'],
  outbound:['On the way','The delivery robot is travelling to the guest door.'],
  collection:['At your door','Take your items from the open bin.'],
  securing:['Collection acknowledged','The robot is securing its bin for the return trip.'],
  returning:['Returning to the dock','The delivery robot is on its way back to its dock.'],
  docked:['Docking verified','This delivery is complete.'],
  recovery:['Recovery required','Reception needs to inspect the robot.'],
};
export default function Simulation({initial,selected,embedded=false,viewButtons,initialMode='overview'}:{initial:Snapshot;selected:string|null;embedded?:boolean;viewButtons?:ReactNode;initialMode?:'overview'|'follow'|'lidar'}){
  const [data,setData]=useState(initial), [denied,setDenied]=useState(false),[fallback,setFallback]=useState(false);
  const [sending,setSending]=useState(false),[message,setMessage]=useState('');
  const staff=initial.role==='staff', home=staff?'overview':'door';
  const [lidar,setLidar]=useState(initialMode==='lidar' || initial.lidarAllowed);
  const [camera,setCamera]=useState<CameraMode>(initialMode==='follow' && initial.robot && initial.link==='ready' ? 'follow' : home);
  const host=useRef<HTMLDivElement>(null), engine=useRef<ReturnType<typeof import('../phase4b/live-viewer').createViewer>|null>(null);
  const current=useRef(initial);
  const desiredCamera=useRef(camera);
  const [floor,setFloor]=useState<RobotId>(initial.floorRobot ?? 'robot_1');
  const endpoint='/api/simulation/'+initial.role+(selected?'?order='+encodeURIComponent(selected):'?robot='+floor);
  function switchFloor(next: RobotId) {
    if (next === floor) return;
    const pending: Snapshot = {...initial, floorRobot:next, robot:null, lidar:undefined, order:null,
      standalone:undefined, destination:undefined, corridorWait:false, link:'unverified'};
    current.current=pending;
    setData(pending); engine.current?.update(pending); setCamera(home); desiredCamera.current=home;
    setFloor(next);
  }
  useEffect(()=>{
    let live=true, timer:ReturnType<typeof setTimeout>;
    const stop=new AbortController();
    async function poll(){
      try{
        const res=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.any([stop.signal,AbortSignal.timeout(1700)])});
        if(!live)return;
        if(res.status===403){setDenied(true);return;}
        if(!res.ok)throw Error();
        const next:Snapshot=await res.json();if(!live)return;
        if(next.actor!==initial.actor){setDenied(true);return;}
        current.current=next;setData(next);engine.current?.update(next);
      }catch{
        if(!live)return;
        const offline:Snapshot={...current.current,link:'offline', robot:null, standalone:undefined, fleet:undefined, inspection:undefined};
        current.current=offline;setData(offline);engine.current?.update(offline);
      }
      if(live)timer=setTimeout(poll,300);
    }
    void poll();return()=>{live=false;clearTimeout(timer);stop.abort();};
  },[endpoint,home,initial.actor]);
  useEffect(()=>{
    const el=host.current;if(!el||denied)return;
    let live=true;
    const lost=(event:Event)=>{event.preventDefault();setFallback(true);};
    el.addEventListener('webglcontextlost',lost,true);
    void import('../phase4b/live-viewer').then(({createViewer})=>{
      if(!live)return;
      try{engine.current=createViewer(el,initial.role);engine.current.update(current.current);engine.current.cameraMode(desiredCamera.current);}
      catch{setFallback(true);}
    }).catch(()=>{if(live)setFallback(true);});
    return()=>{live=false;el.removeEventListener('webglcontextlost',lost,true);engine.current?.dispose();engine.current=null;};
  },[initial.role,denied]);
  const back=staff?'/?tab=queue':'/?tab=fleet';
  if(denied)return <main className={styles.wrap}><h1>Session changed</h1><Link href="/" prefetch={false}>Return to Mehmaan</Link></main>;
  const order=data.order, stage=order?.stage;
  const showDock = data.standalone==='docked' && (!selected || !stage || stage==='queued');
  const station=data.fleet?.find(r=>r.id===data.floorRobot);
  const [title,detail]=showDock && (station?.battery ?? 100)<25 ? ['Charging at the dock','Dispatch resumes at 25% charge.'] : showDock?['At the charging dock','The robot is ready for a delivery.']:
    data.standalone==='running'?['Standalone mission','Showing the current ROS controller pose.']:stage?copy[stage]:['Awaiting an order',staff?'Orders for this session will appear here.':'Your delivery will appear here when you place an order.'];
  const destination = data.destination;
  const live=data.link==='ready';
  const status=live?'Connected':data.link==='busy'?'Robot reserved':data.link==='offline'?'Bridge offline':'Awaiting sensors';
  const action=data.inspection?'RECOVER_ORDER':staff && data.canLoad && stage==='load'?'CONFIRM_LOAD':!staff && stage==='collection'?'CONFIRM_HANDOVER':null;
  async function confirm(){
    if(!action||!order?.mission||!live||(!data.robot && action!=='RECOVER_ORDER'))return;
    if(action==='RECOVER_ORDER' && !window.confirm(data.inspection==='collected' ? 'The guest confirmed collection. Have you inspected the docked bin and verified handoff?' : 'Confirm that the guest did not collect this order and that all items are accounted for at the dock. Return it to its floor queue?'))return;
    setSending(true);setMessage('');
    try{
      const r=await fetch('/api/pal',{method:'POST',headers:{'Content-Type':'application/json','X-Mehmaan-Actor':initial.actor},
        body:JSON.stringify({op:'manual',requestId:crypto.randomUUID(),action:{type:action,id:order.id,missionId:order.mission,...(action==='RECOVER_ORDER'?{delivered:data.inspection==='collected'}:{})}})});
      const result=await r.json();if(!result.applied)setMessage('The handoff has changed. Check the current delivery status.');
    }catch{setMessage('Connection lost. Check the current delivery status.');}finally{setSending(false);}
  }
  function setMode(mode:CameraMode){desiredCamera.current=mode;setCamera(mode);engine.current?.cameraMode(mode);}
  return <section className={embedded ? styles.embedded : styles.wrap}>
    {!embedded && <header className={styles.header}><Link href="/" prefetch={false} className={styles.brand}>Mehmaan</Link><a className={styles.back} href={back}>← {staff?'Order queue':'My Fleet'}</a></header>}
    <div className={styles.intro}><div><span className={styles.kicker}>{staff?'Staff operations':'Guest services'} / Simulation</span>
      <h1>{staff?floorNames[data.floorRobot ?? 'robot_1']:`Room ${destination ?? ''}`}</h1></div><span className={styles.signal} data-live={live}>{status}</span></div>
    {data.lidarAllowed && !selected && <nav className={styles.floors} aria-label="Live robot floors">
      {robots.map(id=>{const robot=data.fleet?.find(r=>r.id===id);return <button type="button" key={id} aria-pressed={floor===id} onClick={()=>switchFloor(id)}>
        <strong>Robot {id.slice(-1)}</strong> {floorNames[id]} · {id.slice(-1)}01–{id.slice(-1)}08
        <small>{robot ? robot.label+' · '+robot.pending.length+' pending' : 'Awaiting update'}</small>
      </button>;})}
    </nav>}
    <section className={styles.stage+' '+hotelStyles.stage} aria-label="Live hotel view">
      <div className={styles.canvas+' '+hotelStyles.canvas} ref={host}/>
      {fallback && <div className={styles.fallback}>3D view unavailable · Live delivery status below</div>}
      {(!fallback || viewButtons) && <div className={styles.camera} role="group" aria-label="Camera mode">
        {viewButtons}
        {!fallback && <>
        {data.lidarAllowed && <button aria-pressed={lidar} onClick={()=>setLidar(!lidar)}>LiDAR view</button>}
        <button aria-pressed={camera===home} onClick={()=>setMode(home)}>{staff?'Overview':'Room view'}</button>
        <button aria-pressed={camera==='follow'} disabled={!data.robot||!live} onClick={()=>setMode('follow')}>Follow robot</button>
        <button aria-pressed={camera==='onboard'} disabled={!data.robot||!live} onClick={()=>setMode('onboard')}>Robot POV</button></>}</div>}
      {(staff || camera==='follow') && <span className={styles.caption}>{camera==='follow'?'Robot '+(data.floorRobot ?? 'robot_1').slice(-1):destination ? 'Room ' + destination : floorNames[data.floorRobot ?? 'robot_1']+' gallery'}</span>}
      {staff && lidar && <LidarView lidar={live ? data.lidar : undefined} recovery={live ? station?.active?.reason : undefined} />}
    </section>
    {station && <section className={styles.queue} aria-label="Floor dispatch queue">
      <header><strong>{floorNames[data.floorRobot!]} dispatch</strong><span>{station.battery == null ? 'Battery unavailable' : Math.round(station.battery)+'% charge'}</span></header>
      {live && <p className={styles.activity} aria-label="Hotel activity">
        {data.kitchen && <span>Saffron Court preparing orders</span>}
        {data.people?.map(([actor,,,,walking])=><span key={actor}>{actor==='gallery_guest'?(walking?'Guest crossing':'Guest at corridor edge'):
          ((data.floorRobot==='robot_1'?'Luggage cart':'Linen cart')+(walking?' in transit':' paused'))}</span>)}
      </p>}
      <p>{station.active ? 'Active · Room '+station.active.room+' · '+(station.active.reason ?? (station.active.stage ? copy[station.active.stage][0] : station.label)) : station.label}</p>
      {station.pending.length ? <ol>{station.pending.map(row=><li key={row.id}><b>Room {row.room}</b> <span>{row.items}</span>
        {row.pickup && <span>{row.pickup}</span>}<span>{row.reason}</span>
        {row.readyAt && <small>Ready since {new Date(row.readyAt).toLocaleTimeString()}</small>}<small>#{row.id.slice(-8)}</small></li>)}</ol> : <p>No pending orders</p>}
    </section>}
    <section className={styles.ticket} aria-label="Delivery status"><div className={styles.block}><span className={styles.kicker}>Delivery status</span>
      <h2>{title}</h2><p>{live?(data.corridorWait ? 'Waiting for the corridor to clear.' : stage==='outbound' && order ? 'The delivery robot is travelling to Room ' + order.room + '.' : detail):data.link==='offline'?'Live telemetry is stale or missing. Waiting for a verified pose.':data.link==='busy'?'The delivery robot is reserved.': 'Waiting for verified telemetry to resume.'}</p></div>
      {live && !data.robot && <p>No verified robot pose available.</p>}
      {order && <div className={styles.order}><strong>Room {order.room} · {order.items}</strong><small>Order {order.id}
        {order.pickup && data.floorRobot && ` · ${order.pickup === 'housekeeping' ? 'HK' : 'FB'}-${data.floorRobot.slice(-1)}`}</small></div>}
      {action && <button className={styles.action} disabled={!live||(!data.robot && action!=='RECOVER_ORDER')||sending} onClick={()=>void confirm()}>{action==='RECOVER_ORDER'?(data.inspection==='collected'?'Verify collected delivery':'Inspect and requeue'):staff?'Confirm bin loaded':'Confirm items collected'}</button>}
    </section>{message&&<p role="status">{message}</p>}
  </section>;
}
