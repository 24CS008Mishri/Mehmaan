import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const port = 3031, base = 'http://127.0.0.1:' + port;
const out = process.env.PHASE4B_EVIDENCE ? resolve(process.env.PHASE4B_EVIDENCE) + sep :
  fileURLToPath(new URL('../verification/phase4b/', import.meta.url));
mkdirSync(out, { recursive: true });
const layout = JSON.parse(readFileSync(new URL('../ws/src/mehmaan_hotel/config/ground-floor.json', import.meta.url)));
const password = randomBytes(24).toString('hex');
const workerHash = createHash('sha256').update(password).digest('hex');
const env = { ...process.env, PAL_DB_PATH: join(mkdtempSync(join(tmpdir(), 'phase4b-hotel-')), 'hotel.sqlite'),
  PAL_DATABASE_URL: '', MEHMAAN_SIMULATION: 'ros102', PAL_ACCESS_MODE: 'hotel', PAL_MODE: 'demo',
  PAL_RECEPTION_PASSWORD: password, PAL_WORKER_ACCOUNTS: JSON.stringify({ worker: workerHash, relief: workerHash }),
  MEHMAAN_BRIDGE_TOKEN: randomBytes(32).toString('hex'), RESEND_API_KEY: '', SARVAM_API_KEY: '', GROQ_API_KEY: '' };
assert(process.env.ROS_LOCALHOST_ONLY === '1' && process.env.ROS_DOMAIN_ID && process.env.ROS_DOMAIN_ID !== '95');
assert(process.env.IGN_PARTITION && process.env.IGN_PARTITION !== 'mehmaan-phase2');
const servers = [];
function start(bin,args,log) {
  const fd = openSync(out + log, 'w');
  const child = spawn(bin, args, { env, stdio: ['ignore',fd,fd] });
  servers.push(child);
  return child;
}
async function until(fn) {
  for (let i = 0; i < 150; i++) { if (await fn()) return; await delay(300); }
  throw Error('Timed out waiting for isolated service');
}
let browser;
try {
  const web = start(process.execPath, ['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)], 'app.log');
  await until(async () => { assert.equal(web.exitCode,null); return (await fetch(base+'/api/pal').catch(()=>null))?.status===401; });
  const bridge = start('python3',['-u','ROS2 Simulation/phase2/bridge.py','--port',String(port)], 'bridge.log');
  browser = await chromium.launch({ args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const pages = await Promise.all(Array.from({length:5},async()=> (await browser.newContext({viewport:{width:1140,height:860}})).newPage()));
  const [reception,worker,...guests] = pages;
  for (const page of pages) page.setDefaultTimeout(240000);
  async function post(page, data) {
    const res = await page.request.post(base+'/api/pal',{data});
    assert(res.ok(),data.op+' '+res.status()); return res.json();
  }
  const manual = (page,action)=>post(page,{op:'manual',requestId:randomUUID(),action});
  const read = async(page,path='/api/pal')=>(await page.request.get(base+path)).json();
  const btn = (page,name)=>page.getByRole('button',{name,exact:true});
  await post(reception,{op:'reception-login',password});
  await post(worker,{op:'worker-login',username:'worker',password});
  const relief = await (await browser.newContext()).newPage();
  await post(relief,{op:'worker-login',username:'relief',password});
  const orders=[];
  for (const [i,room] of ['108','102','401'].entries()) {
    const guest=guests[i];
    await post(reception,{op:'add-room',room});
    const {code}=await post(reception,{op:'check-in',room,email:'fixture@example.invalid'});
    await post(guest,{op:'guest-login',code});
    const {actor:{stayId}}=await read(guest); const id=randomUUID(), now=new Date().toISOString(), attempt=randomUUID();
    assert((await manual(guest,{type:'PLACE_ORDER',order:{id,room,stayId,items:['water-bottle','water-bottle'],total:40,
      phase:'QUEUED',eta:'—',createdAt:now}})).applied);
    assert((await manual(guest,{type:'BILLING',action:{kind:'start-attempt',id:attempt,room,stayId,orderId:id,method:'online',now}})).applied);
    assert((await manual(guest,{type:'BILLING',action:{kind:'settle',id:attempt,method:'online',now}})).applied);
    orders.push({id,room,guest});
  }
  await until(async()=>{assert.equal(bridge.exitCode,null);return (await read(reception,'/api/simulation/staff')).standalone==='docked';});
  const [first,second,upper]=orders;
  const selected='/api/simulation/staff?order='+second.id;
  const before=await read(reception,selected);
  assert.equal(before.order.stage,'queued');assert.equal(before.robot.robotId,'robot_1');assert.equal(before.standalone,'docked');
  console.log('PASS three separate paid stays; idle robot available');
  await reception.goto(base+'/?tab=orders');
  for(const {id,room} of orders) {
    const row=reception.getByRole('row').filter({hasText:id});
    await row.waitFor();
    assert((await row.getByRole("cell").first().innerText()).startsWith(room));
  }
  await reception.getByText('No verified robot route.',{exact:true}).first().waitFor();
  await reception.goto(base+'/?tab=fleet');
  const dockHeading = reception.getByRole('heading',{name:'At the charging dock'});
  const pin = reception.locator('[data-robot-pin]:not([hidden])');
  await until(async () => {
    if (!(await dockHeading.isVisible()) || !(await pin.isVisible())) return false;
    await reception.screenshot({path:out+'reception-fleet.png'});
    return await dockHeading.isVisible() && await pin.isVisible();
  });
  assert((await reception.locator('body').innerText()).includes(second.id));
  console.log('PASS Reception orders and Fleet screenshot');
  await worker.goto(base);
  for (const {id} of orders) {
    if (id!==first.id) await worker.getByRole('button',{name:/Request Queue/}).click();
    await worker.getByRole('row').filter({hasText:id.slice(0,8)}).getByRole('button',{name:'Claim request'}).click();
    await worker.getByRole('heading',{name:'Prepare & Load'}).waitFor();
  }
  const card=id=>worker.getByRole('article').filter({hasText:id.slice(0,8)});
  await card(upper.id).getByText('No verified robot route.',{exact:true}).waitFor();
  assert(!(await manual(worker,{type:'ASSIGN_ORDER',id:upper.id,robotId:'robot_1',missionId:randomUUID()})).applied);
  await reception.goto(base+'/?tab=orders');
  console.log('PASS idle Fleet with queued order; unsupported upper-floor dispatch rejected');
  for (const [index,{id,room,guest}] of [first,second].entries()) {
    if (index) {
      await worker.goto(base); await worker.getByRole('button',{name:/Prepare & Load/}).click();
    }
    const takeover = {type:'ASSIGN_ORDER',id,robotId:'robot_1',missionId:randomUUID()};
    assert(!(await manual(relief,takeover)).applied);
    await btn(card(id),'Assign food robot').click();
    console.log('ASSIGN',room,id);
    if (!index) {
      await reception.getByText('Robot busy with another delivery.',{exact:true}).first().waitFor();
      assert(!(await manual(worker,{type:'ASSIGN_ORDER',id:second.id,robotId:'robot_1',missionId:randomUUID()})).applied);
      const queued = await read(second.guest,'/api/simulation/guest?order='+second.id);
      assert.equal(queued.order.stage,'queued'); assert.equal(queued.robot,null);
    }
    await card(id).getByRole('link',{name:'Open Room '+room+' simulation'}).click();
    await btn(worker,'Confirm bin loaded').waitFor();
    const assigned = await read(worker,'/api/simulation/staff?order='+id);
    assert(!(await manual(relief,{type:'CONFIRM_LOAD',id,missionId:assigned.order.mission})).applied);
    let capture;
    if (!index && process.env.PHASE4B1_CROSSING === '1') {
      const {captureCrossing} = await import('../phase4b1/capture.mjs');
      capture = await captureCrossing(reception, base, out, assigned.order.mission, servers);
    }
    await btn(worker,'Confirm bin loaded').click();
    await worker.goto('about:blank');
    await guest.goto(base+'/?tab=fleet');
    await guest.locator('a[href*="'+id+'"]').filter({hasText:'Watch delivery'}).click();
    const feedPath='/api/simulation/guest?order='+id, other=guests[1-index];
    assert.equal((await other.request.get(base+feedPath)).status(),403);
    const scoped = await read(other);
    assert(!scoped.state.orders.some(order => order.id === id));
    const own=await read(guest,feedPath);
    assert.equal(own.order.room,room); assert.equal(own.destination,room);
    await btn(guest,'Confirm items collected').waitFor();
    if (capture) {
      await capture.finish();
      assert.equal(own.lidar,undefined);
      assert.equal(await btn(guest,'LiDAR view').count(),0);
    }
    assert(!(await manual(other,{type:'CONFIRM_HANDOVER',id,missionId:own.order.mission})).applied);
    const door=guest.locator('canvas[data-destination="'+room+'"][data-pose]:not([data-pose=""])');await door.waitFor();
    const rendered = (await door.getAttribute('data-pose')).split(',').map(Number);
    const [x,y,yaw] = layout.rooms[room].handoff;
    assert(Math.hypot(rendered[0]-x,rendered[1]-y) <= .15);
    assert(Math.abs(Math.atan2(Math.sin(rendered[2]-yaw),Math.cos(rendered[2]-yaw))) <= .16 && rendered[3]>1);
    console.log('HANDOFF',room,id,own.order.mission,rendered);
    if (!index) await guest.screenshot({path:out+'room108-handoff.png'});
    await btn(guest,'Confirm items collected').click();
    await guest.getByRole('heading',{name:'Docking verified'}).waitFor();
    await guest.goto('about:blank');
    console.log('PASS authenticated mission',room,id,own.order.mission,
      'other worker denied assignment and load; other stay denied read and collection');
  }
  await reception.goto(base+'/?tab=fleet');
  await reception.locator('canvas[data-pose]:not([data-pose=""])').waitFor();
  const parked=await read(reception,selected);
  assert.equal(parked.standalone,'docked'); assert.equal(parked.robot.robotId,'robot_1');
  console.log('PASS verified dock after both deliveries',parked.robot.pose);
  const state=(await read(reception)).state;
  for(const {id,room} of orders) {
    const o=state.orders.find(o=>o.id===id);
    assert.equal(o.phase,room==='401'?'QUEUED':'DONE');assert(!o.assignment);
    if(room==='401')assert(!o.ros);
    assert.equal(Object.values(state.billing.charges).filter(c=>c.orderId===id&&c.status==='paid').length,1);
    assert.deepEqual(state.inventory.activity.filter(m=>m.orderId===id).map(m=>m.change),[-2]);
  }
  console.log('PASS order, stay, charge and stock audit',orders.map(o=>o.id));
} finally {
  await browser?.close(); for (const child of servers.reverse()) child.kill('SIGTERM');
}
