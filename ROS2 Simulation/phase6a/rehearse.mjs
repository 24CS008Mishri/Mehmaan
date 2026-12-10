import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {openSync,closeSync,mkdtempSync,mkdirSync,writeFileSync,appendFileSync,readFileSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright-core';

const resume=process.argv[2];
const dir=resume?realpathSync(resume):mkdtempSync(join(tmpdir(),'mehmaan-6a-ui-'));
assert(dir.startsWith(tmpdir()+'/mehmaan-6a-ui-'));
const frames=join(dir,'frames'); mkdirSync(frames,{recursive:true});
console.log('Private fixture',dir);
const url='http://127.0.0.1:3046',password=randomBytes(24).toString('hex');
const env={...process.env,PAL_ACCESS_MODE:'hotel',MEHMAAN_SIMULATION:'ros102',PAL_MODE:'demo',
  PAL_DB_PATH:join(dir,'fixture.sqlite'),PAL_DATABASE_URL:'',PAL_RECEPTION_PASSWORD:password,
  PAL_WORKER_ACCOUNTS:JSON.stringify({worker:createHash('sha256').update(password).digest('hex')}),
  GROQ_API_KEY:'',RESEND_API_KEY:'',SARVAM_API_KEY:'',MEHMAAN_BRIDGE_TOKEN:randomBytes(32).toString('hex')};
const children=[];
function launch(command,args,name,extra={}){
  const fd=openSync(join(dir,name+'.log'),'a');
  const child=spawn(command,args,{env:{...env,...extra},stdio:['ignore',fd,fd]});
  closeSync(fd); children.push(child); return child;
}
const floorEnv=n=>({ROS_DOMAIN_ID:String(70+n),IGN_PARTITION:'mehmaan-6a-'+n,ROS_LOCALHOST_ONLY:'1',IGN_IP:'127.0.0.1'});
async function until(check,ms=180000){
  const end=Date.now()+ms;
  while(Date.now()<end){const result=await check();if(result)return result;await sleep(350);}
  throw Error('Timeout '+check.toString().slice(0,160));
}
async function fixture(page,data){
  const r=await page.request.post(url+'/api/pal',{data});assert(r.ok(),data.op+' '+r.status());return r.json();
}
async function read(page,path='/api/pal'){
  const r=await page.request.get(url+path);assert(r.ok(),path+' '+r.status());return r.json();
}
const btn=(page,name)=>page.getByRole('button',{name,exact:typeof name==='string'});
let browser,recorder,monitor,keepFrames=false,frame=0,db,stage='setup';
const trace=[];
try{
  launch(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3046'],'app');
  await until(async()=>(await fetch(url+'/api/pal').catch(()=>null))?.status===401,30000);
  for(const n of [1,2,3])launch('python3',['-u','ROS2 Simulation/phase2/bridge.py','--port','3046','--robot',String(n)],'bridge-'+n,floorEnv(n));
  browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  async function page(){const p=await browser.newPage({viewport:{width:960,height:740},reducedMotion:'reduce'}); p.setDefaultTimeout(45000);return p;}
  const staff=await page(),worker=await page();
  await fixture(staff,{op:'reception-login',password});
  await fixture(worker,{op:'worker-login',username:'worker',password});
  const orders=[];
  for(const [i,room] of ['108','206','308'].entries()){
    const guest=await page(),n=i+1;
    const existing=resume?(await read(staff)).state.orders.find(o=>o.room===room):null;
    await until(async()=>(await read(staff)).state.roomDirectory.rooms.some(stay=>stay.room===room));
    const {code}=await fixture(staff,{op:resume?'guest-invite':'check-in',room,stayId:existing?.stayId,email:'fixture@example.invalid'});
    await fixture(guest,{op:'guest-login',code}); await guest.goto(url+'/?tab=menu');
    if(!resume)await until(async()=>(await read(staff,'/api/simulation/staff?robot=robot_'+n)).standalone==='docked');
    orders.push({room,n,guest,id:existing?.id,mission:existing?.ros?.mission,item:['Paneer sandwich','Coffee','Toothbrush'][i]});
  }
  db=new DatabaseSync(env.PAL_DB_PATH,{readOnly:true});
  const statements=['ros_station','ros_station_2','ros_station_3'].map(t=>db.prepare('select snapshot from '+t));
  function sample(){
    const stations=statements.map(q=>{
      const s=JSON.parse(q.get().snapshot);
      return {sim:s.sim_s,phase:s.phase,step:s.step,mission:s.mission,pose:s.pose,behavior:s.lidar?.behavior};
    });
    const row={wall:Date.now()/1000,stations};trace.push(row);appendFileSync(join(dir,'samples.ndjson'),JSON.stringify(row)+'\n');
    return stations;
  }
  monitor=setInterval(sample,400);
  await staff.goto(url+'/simulation/staff');
  await btn(staff,'Follow robot').click();await staff.locator('canvas[data-camera="follow"]').waitFor();
  const lidarToggle=btn(staff,'LiDAR view');
  if(await lidarToggle.getAttribute('aria-pressed')!=='true')await lidarToggle.click();
  if(!resume){
    const reads='**/api/simulation/staff?robot=robot_1';
    await staff.route(reads,r=>r.abort());
    await staff.locator('canvas[data-pose=""]').waitFor();
    await staff.unroute(reads);
    await staff.locator('canvas[data-camera="follow"][data-pose]:not([data-pose=""])').waitFor();
    console.log('Follow camera reacquired a fresh pose after a staff-feed interruption');
  }
  await sleep(4000);
  async function place(o){
    stage='place '+o.room;
    const {guest,item,room}=o;
    await guest.getByRole('article',{name:item,exact:true}).getByRole('button',{name:'Review order'}).click();
    await btn(guest,'Confirm order').click();
    await btn(guest,/^Pay .* now$/).click();
    await btn(guest,'Simulate successful payment').click();
    const found=await until(async()=>(await read(guest)).state.orders.find(r=>r.room===room));
    o.id=found.id;
    console.log('UI paid',room,item,o.id,'ground',sample()[0].phase);
  }
  async function load(o){
    stage='claim and load '+o.room;
    await worker.goto(url);await btn(worker,/Request Queue/).click();
    await worker.getByRole('row').filter({hasText:o.id.slice(0,8)}).getByRole('button',{name:'Claim request'}).click();
    await worker.getByRole('link',{name:'Open Room '+o.room+' simulation'}).click();
    await btn(worker,'Confirm bin loaded').waitFor();
    const feed=await read(worker,'/api/simulation/staff?order='+o.id);
    o.mission=feed.order.mission;assert.equal(feed.robot.robotId,'robot_'+o.n);
    if(o.n===1){
      launch('python3',['-u','ROS2 Simulation/phase4b1/scenarios.py','crossing','--robot','1','--observe-mission',o.mission],'crossing',floorEnv(1));
      keepFrames=true;
      recorder=(async()=>{
        while(keepFrames && frame<160){
          await staff.screenshot({type:'jpeg',quality:73,path:join(frames,String(frame).padStart(4,'0')+'.jpg')}); frame++;
          const ground=sample()[0];
          if(ground.pose?.[0]>10 && ground.phase==='NAVIGATING_TO_ROOM')break;
          await sleep(650);
        }
      })().catch(e=>console.error('capture',e.message));
    }
    await btn(worker,'Confirm bin loaded').click();
    await until(()=>sample()[o.n-1].phase==='NAVIGATING_TO_ROOM');
    console.log('UI loaded',o.room,feed.robot.robotId,o.mission);
    await worker.goto('about:blank');
  }
  if(!resume){
  await place(orders[0]);await load(orders[0]);
  for(const upstairs of orders.slice(1))await place(upstairs);
  assert.equal(sample()[0].phase,'NAVIGATING_TO_ROOM');
  await load(orders[1]);
  const floors=staff.getByRole('navigation',{name:'Live robot floors'});
  await btn(floors,/Robot 2/).click();
  await staff.locator('canvas[data-view="first"][data-pose]:not([data-pose=""])').waitFor();
  console.log('Camera Robot 2 on its floor during departure');
  await sleep(1400);
  await btn(floors,/Robot 1/).click();
  await staff.locator('canvas[data-view="ground"][data-pose]:not([data-pose=""])').waitFor();
  await btn(staff,'Follow robot').click();
  await staff.locator('canvas[data-camera="follow"]').waitFor();
  await load(orders[2]);
  }
  await Promise.all(orders.map(async o=>{
    const path='/api/simulation/guest?order='+o.id;
    for(const other of orders.filter(row=>row!==o)){
      assert.equal((await other.guest.request.get(url+path)).status(),403);
      assert(!(await read(other.guest)).state.orders.some(r=>r.id===o.id));
    }
    const current=await read(o.guest,path);o.mission=current.order.mission;
    if(!['docked','returning','securing'].includes(current.order.stage)){
    await until(async()=>(await read(o.guest,path)).order.stage==='collection',300000);
    await o.guest.goto(url+'/simulation/guest?order='+o.id);
    await o.guest.locator('canvas[data-pose]:not([data-pose=""])').waitFor();
    await btn(o.guest,'Confirm items collected').click();
    await until(async()=>['securing','returning','docked'].includes((await read(o.guest,path)).order.stage));
    console.log('UI collected',o.room,o.mission);
    await o.guest.goto('about:blank');
    }
    await until(async()=>(await read(o.guest,path)).order.stage==='docked',300000);
    await o.guest.goto('about:blank');console.log('Docked',o.room,o.mission);
  }));
  const {state}=await read(staff);
  for(const o of orders){
    const order=state.orders.find(r=>r.id===o.id);
    assert.equal(order.phase,'DONE');
    const charges=Object.values(state.billing.charges).filter(c=>c.orderId===o.id);
    assert.equal(charges.length,1);assert.equal(charges[0].status,'paid');
    assert.deepEqual(state.inventory.activity.filter(m=>m.orderId===o.id).map(m=>m.change),[-1]);
    console.log('Audit',o.room,'one paid charge; one stock deduction; both other guests denied');
  }
  await staff.goto(url+'/simulation/preview');
  await staff.locator('canvas[data-view="exterior"]').waitFor();
  await btn(staff,'Room 102 replay').click();
  await btn(staff,'Play delivery').click();
  const canvas=staff.locator('canvas[data-pose]:not([data-pose=""])');await canvas.waitFor();
  const pose=await canvas.getAttribute('data-pose');
  await staff.waitForFunction(p=>document.querySelector('canvas')?.dataset.pose!==p,pose);
  console.log('PASS exterior and independent Room 102 replay');
}catch(e){console.error('At stage',stage);throw e;}
finally{
  clearInterval(monitor);keepFrames=false;await recorder;
  if(trace.length)writeFileSync(join(dir,'trace.json'),JSON.stringify(readFileSync(join(dir,'samples.ndjson'),'utf8').trim().split('\n').map(line=>JSON.parse(line))));db?.close();
  await browser?.close();for(const child of children.reverse())child.kill('SIGTERM');
}
