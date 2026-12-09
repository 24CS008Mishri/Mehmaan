import * as T from 'three';
import type {Journey} from '../phase3/types';
import {doorForRoom, groundFloor, upperGallery, hasDeliveryRoute} from '../phase4b/routes';

export function journeyScene(host:HTMLElement, levels:T.Group[], pitch:number, redraw:()=>void = ()=>{}){
  const cards=new Map<string,{el:HTMLDivElement;point:T.Vector3}>();
  const passes:T.Mesh<T.BoxGeometry,T.MeshStandardMaterial>[]=[];
  const rings=new Map<string,T.Mesh<T.RingGeometry,T.MeshBasicMaterial>>();
  const lifetime=10_000;
  const events=new Map<string,{status:string;since:number}>();
  let timer:ReturnType<typeof setTimeout>|undefined;
  let nextDraw=0;
  let orders:Journey[]=[];
  function update(rows:Journey[]){
    if(!passes.length)setup();
    for(const row of rows){
      if(events.get(row.id)?.status===row.status)continue;
      const key='mehmaan.journey.'+row.id;
      let since=row.collected ?? (row.status==='At your door'?row.arrived:undefined) ?? Date.now();
      try{
        const saved=JSON.parse(sessionStorage.getItem(key)??'null');
        if(saved?.status===row.status && Number.isFinite(saved.since))since=saved.since;
        sessionStorage.setItem(key,JSON.stringify({status:row.status,since}));
      }catch{ /* Storage can be disabled in private browsing. */ }
      events.set(row.id,{status:row.status,since});
    }
    orders=rows;
  }
  const projected=new T.Vector3();
  function setup(){
    levels.forEach((level,f)=>{
      const layout=f===0?groundFloor:upperGallery;
      const [x,y]=layout.poses.loading;
      const counter=new T.Mesh(new T.BoxGeometry(.86,.76,.35),new T.MeshStandardMaterial({color:0x624532}));
      counter.position.set(x,.38,-y-.65);level.add(counter);
      const pass=new T.Mesh(new T.BoxGeometry(.92,.075,.39),new T.MeshStandardMaterial({color:0xffe8ad,emissive:0x806742}));
      pass.position.copy(counter.position);pass.position.y=.79;level.add(pass);passes.push(pass);
      for(let i=1;i<=8;i++){
        const room=String((f+1)*100+i);
        if(!hasDeliveryRoute(room))continue;
        const [dx,dy,yaw]=doorForRoom(room);
        const ring=new T.Mesh(new T.RingGeometry(.24,.51,36),new T.MeshBasicMaterial({color:0x70ffc1,transparent:true,depthWrite:false}));
        ring.rotation.x=-Math.PI/2;ring.position.set(dx,.028,-dy);ring.visible=false;
        const plaque=new T.Mesh(new T.BoxGeometry(.31,.035,.07),new T.MeshBasicMaterial({color:0x82efbb}));
        plaque.position.set(.23*Math.cos(yaw),.23*Math.sin(yaw),1.05);
        plaque.rotation.z=yaw;ring.add(plaque);
        level.add(ring);rings.set(room,ring);
      }
    });
  }
  function draw(floor:number,camera:T.Camera,reduced:boolean){
    if(!passes.length)return;
    const now=Date.now(),groups=new Map<string,Journey[]>(),used=new Set<string>();
    const placed:{el:HTMLDivElement;sx:number;sy:number}[]=[];
    let wake=Infinity;
    for(const row of orders){
      if(Number(row.room[0])!==floor+1 || (row.collected && now-row.collected>=lifetime))continue;
      groups.set(row.room,[...groups.get(row.room)??[],row]);
    }
    function card(key:string,title:string,body:string,x:number,y:number,z:number,color:string,opacity=1){
      used.add(key);
      let c=cards.get(key);
      if(!c){
        const el=document.createElement('div');el.dataset.journey=key;
        el.style.cssText='position:absolute;pointer-events:none;transform:translate(-50%,-100%);border-radius:7px;background:#102422ee;color:#fff8e8;padding:5px 8px;font:600 11px/1.35 system-ui;white-space:pre-line;max-width:220px;box-shadow:0 3px 10px #0d1f1d4d;border:1px solid #fff8e824;border-top:2.5px solid;z-index:1;backdrop-filter:blur(4px)';
        host.append(el);c={el,point:new T.Vector3()};cards.set(key,c);
      }
      projected.copy(c.point.set(x,floor*pitch+y,-z)).project(camera);
      const behind=projected.z>1;
      const nx=behind?-projected.x:projected.x, ny=behind?-projected.y:projected.y;
      const offscreen=behind||Math.abs(nx)>.94||Math.abs(ny)>.90;
      const arrow=offscreen?(ny>.35?'↑':ny<-.35?'↓':'')+(nx<-.35?'←':nx>.35?'→':''):'';
      const text=(arrow?arrow+' ':'')+title+'\n'+body;
      if(c.el.textContent!==text)c.el.textContent=text;
      const sx=T.MathUtils.clamp(50+50*nx,9,91), sy=T.MathUtils.clamp(50-50*ny,13,89);
      c.el.hidden=false;c.el.dataset.offscreen=offscreen?'1':'0';
      c.el.style.borderColor=color;c.el.style.opacity=String(opacity*(offscreen?.88:1));
      placed.push({el:c.el,sx,sy});
    }
    for(const [room,ring] of rings){
      const rows=groups.get(room);ring.visible=!!rows;
      if(!rows)continue;
      const age=now-Math.max(...rows.map(r=>r.collected??r.arrived??r.created));
      const pulse=!reduced && age>=0 && age<1200?1-age/1200:0;
      const opacity=Math.max(...rows.map(r=>r.collected?T.MathUtils.clamp((lifetime-now+r.collected)/2500,0,1):1));
      ring.scale.set(1+pulse*.35,1+pulse*.35,1);ring.material.opacity=(.32+pulse*.6)*opacity;
      const color=rows.every(r=>r.status==='Cancelled')?'#a4a7a4':'#74e4ac';ring.material.color.set(color);
      const visible=rows.filter(r=>{
        const end=events.get(r.id)!.since+lifetime;
        if(now>=end)return false;
        wake=Math.min(wake,end);
        return true;
      });
      if(visible.length){
        const title=visible.length>1?`Room ${room} · ${visible.length} orders`:`Room ${room}`;
        card(room,title,visible.map(r=>r.status+' · '+r.items).join('\n'),ring.position.x,1.9,-ring.position.z,color,opacity);
      }
    }
    if(floor>=0){
      const pass=passes[floor];
      const waiting=[...groups.values()].flat().filter(r=>now-r.created>=1000 && !['Delivered','On the way','At your door','Cancelled'].includes(r.status));
      const state=(r:Journey)=>now-r.created<2500 && r.status.startsWith('Order confirmed')?'Order received':r.status;
      const statuses=waiting.map(state);
      const color=statuses.includes('Ready to load')?'#50dad1':statuses.includes('Preparing')?'#ecaa53':statuses.includes('Order received')?'#ffe379':'#a7c1ed';
      pass.material.emissive.set(waiting.length?color:'#806742');
      const passSince=waiting.length?Math.max(...waiting.map(r=>events.get(r.id)?.since??r.created)):0;
      const passPulse=!reduced&&waiting.length&&now-passSince>=0&&now-passSince<1200?1-(now-passSince)/1200:0;
      pass.material.emissiveIntensity=waiting.length?1+passPulse*.9:.55;
      for(const rows of groups.values())for(const r of rows){
        if(now<r.created+1000)wake=Math.min(wake,r.created+1000);
        else if(now<r.created+2500)wake=Math.min(wake,r.created+2500);
      }
      const visible=waiting.filter(r=>{
        const end=Math.max(r.created+1000,events.get(r.id)!.since)+lifetime;
        if(now>=end)return false;
        wake=Math.min(wake,end);
        return true;
      });
      if(visible.length)card('dispatch','Kitchen / Dispatch',visible.map(r=>r.room+' · '+state(r)).join('\n'),pass.position.x,1.35,-pass.position.z,color);
    }
    placed.sort((a,b)=>a.sy-b.sy);
    for(let i=0;i<placed.length;i++)for(let j=i+1;j<placed.length;j++){
      if(Math.abs(placed[i].sx-placed[j].sx)<18 && placed[j].sy-placed[i].sy<11){
        placed[j].sy=Math.min(89,placed[i].sy+11);
      }
    }
    for(const p of placed){p.el.style.left=p.sx+'%';p.el.style.top=p.sy+'%';}
    if(wake!==nextDraw){
      clearTimeout(timer);nextDraw=wake;
      if(Number.isFinite(wake))timer=setTimeout(()=>{nextDraw=0;redraw();},Math.max(0,wake-Date.now()));
    }
    for(const [k,c] of cards)if(!used.has(k)){c.el.remove();cards.delete(k);}
  }
  return {update,draw,dispose(){clearTimeout(timer);for(const c of cards.values())c.el.remove();}};
}
