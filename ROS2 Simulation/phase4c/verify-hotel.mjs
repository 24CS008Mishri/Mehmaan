import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const cargoRun=process.argv.includes('--cargo');
const journeyRun = cargoRun || process.argv.includes('--journey');
const activityRun = journeyRun || process.argv.includes('--activity');
const queuedRun = process.argv.includes('--queues');
const dir = mkdtempSync(join(tmpdir(),'phase4c-'));
const base = 'http://127.0.0.1:3036';
const password = randomBytes(32).toString('hex');
const env = {...process.env, PAL_DB_PATH:join(dir,'hotel.sqlite'), PAL_DATABASE_URL:'',
  MEHMAAN_SIMULATION:'ros102', PAL_ACCESS_MODE:'hotel', PAL_MODE:'demo', PAL_RECEPTION_PASSWORD:password,
  PAL_WORKER_ACCOUNTS:JSON.stringify({worker:createHash('sha256').update(password).digest('hex')}),
  MEHMAAN_BRIDGE_TOKEN:randomBytes(32).toString('hex'), RESEND_API_KEY:'', GROQ_API_KEY:'', SARVAM_API_KEY:''};
const children = [];
function start(cmd,args,name,extra={}) {
  const fd=openSync(join(dir,name+'.log'),'w');
  children.push(spawn(cmd,args,{env:{...env,...extra},stdio:['ignore',fd,fd]}));
  closeSync(fd);
}
async function until(fn) {
  const end=Date.now()+210000;
  while(Date.now()<end) { const result=await fn(); if(result)return result; await delay(400); }
  throw Error('Timed out: '+fn.toString().slice(0,160));
}
async function post(page,data) {
  const r=await page.request.post(base+'/api/pal',{data});assert(r.ok(),data.op+' '+r.status());return r.json();
}
async function read(page,path='/api/pal') {
  const r=await page.request.get(base+path);assert(r.ok(),path+' '+r.status());return r.json();
}
const manual=(page,action)=>post(page,{op:'manual',requestId:randomUUID(),action});
let browser;
console.log('Isolated evidence',dir);
try {
  start(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3036'],'app');
  await until(async()=>(await fetch(base+'/api/pal').catch(()=>null))?.status===401);
  for(const n of (activityRun?[1]:[1,2,3])) start('python3',['-u','ROS2 Simulation/phase2/bridge.py','--robot',String(n),'--port','3036'],'bridge-'+n,
    {ROS_DOMAIN_ID:String(80+n),ROS_LOCALHOST_ONLY:'1',IGN_PARTITION:'phase4c-check-'+n});
  browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const [staff,worker,...guests]=await Promise.all(Array.from({length:5},()=>browser.newPage()));
  await post(staff,{op:'reception-login',password});
  await post(worker,{op:'worker-login',username:'worker',password});
  const orders=[];
  for(const [i,guest] of (activityRun?guests.slice(0,1):guests).entries()){
    const n=i+1, robot='robot_'+n, room=n+(activityRun?'08':'01');
    await until(async()=>(await read(staff,'/api/simulation/staff?robot='+robot)).standalone==='docked');
    await post(staff,{op:'add-room',room});
    const {code}=await post(staff,{op:'check-in',room,email:'fixture@example.invalid'});
    await post(guest,{op:'guest-login',code});
    const {actor:{stayId}}=await read(guest);
    for (let batch=0;batch<(queuedRun?2:1);batch++){
    const id=randomUUID(), now=new Date().toISOString();
    const [item,total]=cargoRun?['paneer-sandwich',260]:(i+batch)%2===1?['towel',0]:['paneer-sandwich',110];
    assert((await manual(guest,{type:'PLACE_ORDER',order:{id,stayId,room,items:cargoRun?[item,item,'water-bottle','water-bottle']:[item],total,phase:'QUEUED',eta:'—',createdAt:now}})).applied);
    if(total){
      const attempt=randomUUID();
      assert((await manual(guest,{type:'BILLING',action:{kind:'start-attempt',id:attempt,room,stayId,orderId:id,method:'online',now}})).applied);
      assert((await manual(guest,{type:'BILLING',action:{kind:'settle',id:attempt,method:'online',now}})).applied);
    }
    if(journeyRun){
      await staff.goto(base+'/simulation/staff');
      await staff.locator('[data-journey="'+room+'"]').filter({hasText:cargoRun?'2 × Paneer sandwich':'1 × Paneer sandwich'}).waitFor();
      await staff.locator('[data-journey="dispatch"]').filter({hasText:room}).waitFor();
    }
    assert((await post(worker,{op:'worker-request',requestId:randomUUID(),action:{kind:'claim',type:'order',id}})).applied);
    orders.push({guest,id,room,robot,total,batch,i});
    }
  }
  if(queuedRun) for(const {robot,id} of orders.filter(o=>o.batch===1)){
    await until(async()=> (await read(staff,'/api/simulation/staff?robot='+robot)).fleet.find(r=>r.id===robot)?.pending.some(row=>row.id===id));
  }
  for(let wave=0;wave<(queuedRun?2:1);wave++){
  await Promise.all(orders.filter(o=>o.batch===wave).map(async({guest,id,room,robot,i})=>{
    const feed='/api/simulation/guest?order='+id;
    const loaded=await until(async()=>{
      const data=await read(worker,'/api/simulation/staff?order='+id);
      return data.order.stage==='load' && data;
    });
    if(activityRun){
      const view=await read(staff,'/api/simulation/staff?order='+id);
      assert(view.kitchen && view.people?.length===2 && view.order.stage==='load');
      console.log('PASS claimed food order activates kitchen; two physical actors in staff feed');
    }
    if(journeyRun)await staff.locator('[data-journey="dispatch"]').filter({hasText:'Ready to load'}).waitFor();
    const missionId=loaded.order.mission;
    assert.equal(loaded.robot.robotId,robot);
    assert.equal((await guests[(i+1)%3].request.get(base+feed)).status(),403);
    const loads = await Promise.all(Array.from({length:queuedRun?2:1},()=>manual(worker,{type:'CONFIRM_LOAD',id,missionId})));
    assert.equal(loads.filter(r=>r.applied).length,1);
    if(journeyRun)await staff.locator('[data-journey="'+room+'"]').filter({hasText:'On the way'}).waitFor();
    if(cargoRun){
      const panel=staff.locator('aside').filter({has:staff.getByLabel('Measured scan and Nav2 plan')});
      await panel.getByText(/Obstacle detected/).waitFor({timeout:90000});
      await panel.getByText(/Resuming/).waitFor({timeout:90000});
      console.log('PASS live scan panel detected an obstacle and resumed',missionId);
    }
    const atRoom=await until(async()=>{
      const data=await read(guest,feed);return data.order.stage==='collection' && data;
    });
    assert.equal(atRoom.robot.robotId,robot);assert.equal(atRoom.destination,room);assert(!atRoom.lidar);
    if(activityRun){
      assert.equal((await read(staff,'/api/simulation/staff?order='+id)).kitchen,false);
      assert.equal(atRoom.kitchen,false);
      console.log('PASS room handoff follows verified arrival; preparation has ended');
    }
    if(journeyRun)await staff.locator('[data-journey="'+room+'"]').filter({hasText:'At your door'}).waitFor();
    const collections=await Promise.all(Array.from({length:queuedRun?2:1},()=>manual(guest,{type:'CONFIRM_HANDOVER',id,missionId})));
    if(journeyRun)await staff.locator('[data-journey="'+room+'"]').filter({hasText:'Delivered'}).waitFor();
    assert.equal(collections.filter(r=>r.applied).length,1);
    await until(async()=>(await read(guest,feed)).order.stage==='docked');
    console.log('PASS automatic assignment, gated loading, collection, docking',room,robot,missionId);
  }));
  }
  await staff.goto(base+'/?tab=fleet');
  for(const {robot} of orders.filter(o=>o.batch===0)){
    const n=robot.at(-1);
    await staff.getByRole('navigation',{name:'Live robot floors'}).getByRole('button',{name:new RegExp('Robot '+n)}).click();
    await staff.locator('canvas[data-view="'+['ground','first','second'][n-1]+'"][data-pose]:not([data-pose=""])').waitFor();
    const station=await read(staff,'/api/simulation/staff?robot='+robot);
    assert(station.lidar.hits.length>0 && station.robot.robotId===robot && station.standalone==='docked');
  }
  const {state}=await read(staff);
  for(const {id,total} of orders){
    assert.equal(state.orders.find(o=>o.id===id).phase,'DONE');
    assert.equal(Object.values(state.billing.charges).filter(c=>c.orderId===id&&c.status==='paid').length,total?1:0);
    assert.deepEqual(state.inventory.activity.filter(m=>m.orderId===id).map(m=>m.change),cargoRun?[-2,-2]:[-1]);
  }
  console.log('PASS Fleet cutaways, fresh LiDAR, correct charge and stock movements');
} finally {await browser?.close();for(const child of children) child.kill('SIGTERM');}
