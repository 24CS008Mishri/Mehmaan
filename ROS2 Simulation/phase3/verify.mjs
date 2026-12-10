import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, openSync, closeSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const sim=fileURLToPath(new URL('../',import.meta.url)), repo=join(sim,'..');
const out=process.env.PHASE3_EVIDENCE||join(sim,'verification/phase3'), temp=mkdtempSync(join(tmpdir(),'mehmaan-gallery-'));
const port=process.env.PAL_TEST_PORT||'3023', base='http://127.0.0.1:'+port;
mkdirSync(out,{recursive:true});
const env={...process.env,MEHMAAN_SIMULATION:'ros102',PAL_ACCESS_MODE:'demo',PAL_MODE:'demo',PAL_DATABASE_URL:'',
  PAL_DB_PATH:join(temp,'pal.sqlite'),MEHMAAN_BRIDGE_TOKEN:randomBytes(32).toString('hex'),SARVAM_API_KEY:'',GROQ_API_KEY:''};
function launch(cmd,args,name,append=false){
  const fd=openSync(join(out,name),append?'a':'w');
  try{return spawn(cmd,args,{cwd:repo,env,stdio:['ignore',fd,fd]});}finally{closeSync(fd);}
}
async function stop(child){
  if(!child||child.exitCode!==null||child.signalCode!==null)return;
  const ended=new Promise(r=>child.once('exit',r));child.kill();await ended;
}
const server=launch(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',port],'website.log');
const startBridge=(append=false)=>launch('python3',['-u',join(sim,'phase2/bridge.py'),'--port',port],'bridge.log',append);
async function until(fn,label,timeout=120000){
  const start=Date.now();
  while(Date.now()-start<timeout){const val=await fn();if(val)return val;await sleep(250);}
  throw Error('Timed out: '+label);
}
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const link=(p,name)=>p.getByRole('link',{name,exact:true});
const capture=(p,name)=>p.screenshot({path:join(out,name+'.png'),timeout:20000});
const readPose=p=>p.locator('canvas[data-pose]').getAttribute('data-pose');
const desktop={width:1280,height:830},mobile={width:390,height:844};
let browser,bridge;
const samples=[],accessChecks=[],errors=[],workers=[];
try{
  await until(async()=>(await fetch(base).catch(()=>null))?.ok,'server',20000);
  bridge=startBridge();
  browser=await chromium.launch({args:['--use-gl=angle','--use-angle='+ (process.env.PHASE3_ANGLE || 'vulkan'),'--enable-gpu','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
  const ctx=await browser.newContext({viewport:desktop}),other=await browser.newContext();
  const p=await ctx.newPage();
  p.on('worker',w=>workers.push(w.url()));p.on('pageerror',e=>errors.push(e.message));
  p.on('response',async r=>{
    if(!r.url().includes('/api/simulation/')||!r.ok())return;
    try{const s=await r.json();samples.push({at:Date.now(),role:s.role,order:s.order?.id,mission:s.order?.mission,
      stage:s.order?.stage,link:s.link,robot:s.robot});}catch{/* navigating */}
  });
  const feed=async(role,who=ctx,order='')=>{const r=await who.request.get(base+'/api/simulation/'+role+order);return {code:r.status(),data:await r.json()};};
  await p.goto(base);await p.getByText('Room 102',{exact:true}).first().waitFor();
  await link(p,'Simulation').click();await p.waitForSelector('canvas[data-camera="door"]');
  console.log('Renderer',await p.locator('canvas').evaluate(c=>{const g=c.getContext('webgl2');const info=g.getExtension('WEBGL_debug_renderer_info');return info?g.getParameter(info.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER);}));
  assert.equal((await feed('guest')).data.order,null);assert.equal((await feed('staff')).code,403);
  assert.equal((await ctx.request.get(base+'/simulation/staff')).status(),404);
  await p.goto(base);await button(p,'Type instead').click();await p.getByLabel('Type your request').fill('Two water bottles');
  await button(p,'Send').click();await p.getByLabel('VAANI captions').getByText(/₹40/).waitFor();await button(p,'Confirm').click();
  await button(p,'Add to room bill').click();await p.getByLabel('VAANI captions').getByText(/Added ₹40/).waitFor();
  await link(p,'My Fleet').click();await link(p,'Watch delivery').click();
  await p.getByRole('heading',{name:'Order received'}).waitFor();assert.equal((await feed('guest')).data.robot,null);
  await p.goto(base);await button(p,'Staff').click();await p.getByRole('link',{name:/^Order Queue/}).click();
  await button(p,'Assign food robot').click({timeout:60000});await link(p,'Open simulation').click();
  await p.waitForSelector('canvas[data-camera="overview"]');await p.getByRole('heading',{name:'Ready to load'}).waitFor({timeout:90000});
  const scoped=(await feed('staff')).data, mission=scoped.order.mission,id=scoped.order.id;
  assert(scoped.robot.lid>1.20);assert.equal(scoped.robot.robotId,'robot_1');
  console.log('ORDER',id,'MISSION',mission);
  await other.request.get(base+'/api/pal');
  for(const role of ['guest','staff']){
    if(role==='staff')await other.request.post(base+'/api/pal',{data:{op:'local-role',role}});
    for(const q of ['', '?order='+id]){
      const reply=await feed(role,other,q);
      assert.equal(reply.code,200);assert.equal(reply.data.robot,null);assert.equal(reply.data.order,null);
      accessChecks.push({request:role+(q?'?order=<other-session-order>':''),session:'unrelated',
        status:reply.code,response:{...reply.data,actor:'[omitted]'}});
      assert(!JSON.stringify(reply.data).includes(mission));assert(!JSON.stringify(reply.data).includes(id));
    }
  }
  const outsider=await other.newPage();await outsider.goto(base+'/simulation/staff?order='+id);
  await outsider.getByRole('heading',{name:'Awaiting an order'}).waitFor();assert(!(await outsider.locator('body').innerText()).includes(id));
  await outsider.close();
  const independent=(name,x,y)=>{
    const raw=execFileSync('ign',['model','-m','delivery_robot','--pose'],{encoding:'utf8',timeout:15000});
    const [,xyz,angles]=/Pose[^\n]*:\s*\[([^\]]+)\]\s*\[([^\]]+)\]/.exec(raw);
    const pose=[...xyz.trim().split(/\s*\|\s*|\s+/).map(Number).slice(0,2),Number(angles.trim().split(/\s*\|\s*|\s+/).at(-1))];
    console.log('GAZEBO',name,mission,pose,'goal error m',Math.hypot(pose[0]-x,pose[1]-y));
    assert(Math.hypot(pose[0]-x,pose[1]-y)<.15);return pose;
  };
  async function compare(name,x,y) {
    const truth=independent(name,x,y);const rendered=(await readPose(p)).split(',').map(Number);
    const distance=Math.hypot(truth[0]-rendered[0],truth[1]-rendered[1]);
    const delta=truth[2]-rendered[2],yaw=Math.abs(Math.atan2(Math.sin(delta),Math.cos(delta)));
    console.log('RENDERED',name,rendered,'position / heading delta',distance,yaw);
    assert(distance<.15&&yaw<.16);
  }
  await compare('loading',.12,.04);await capture(p,'staff-desktop');
  await p.setViewportSize(mobile);await sleep(400);await capture(p,'staff-mobile');
  assert(await button(p,'Confirm bin loaded').isVisible());
  await p.setViewportSize(desktop);await button(p,'Follow robot').click();await p.waitForSelector('canvas[data-camera="follow"]');
  await stop(bridge);await p.getByText('Bridge offline',{exact:true}).waitFor();
  const frozen=await readPose(p);await sleep(1100);assert.equal(await readPose(p),frozen);assert(await button(p,'Confirm bin loaded').isDisabled());
  bridge=startBridge(true);await p.getByText('Connected',{exact:true}).waitFor({timeout:15000});
  assert.equal((await feed('staff')).data.order.mission,mission);
  console.log('PASS bridge outage froze the measured transform and disabled confirmation; same mission reconnected');
  let n=0;
  const frame=()=>p.screenshot({path:join(temp,String(n++).padStart(4,'0')+'.jpg'),type:'jpeg',quality:70,timeout:20000});
  await frame();
  await button(p,'Confirm bin loaded').click();
  await until(async()=>{const s=(await feed('staff')).data;return s.order.stage==='outbound'&&s.robot.pose[0]>.48;},'motion');
  await frame();
  const before=(await feed('staff')).data.robot;await p.reload();await p.waitForSelector('canvas[data-pose]:not([data-pose=""])');
  const after=(await feed('staff')).data;assert.equal(after.order.mission,mission);assert(after.robot.sequence>before.sequence);
  assert(after.robot.pose[0]>.45);
  const resumed=await until(async()=>{
    const drawn=(await readPose(p)).split(',').map(Number), now=(await feed('staff')).data.robot;
    return drawn.length===4 && drawn[0]>.45 && Math.hypot(drawn[0]-now.pose[0],drawn[1]-now.pose[1])<.30 && {drawn, sample:now.pose};
  },'rendered pose catching the live feed after reload');
  console.log('RELOAD',mission,before.pose,'resumed',resumed);
  await frame();
  await p.goto(base);await button(p,'Guest').click();await link(p,'My Fleet').click();await link(p,'Watch delivery').click();
  await p.waitForSelector('canvas[data-camera="door"]');
  assert.equal((await feed('staff')).code,403);assert.equal((await ctx.request.get(base+'/simulation/staff')).status(),404);
  await button(p,'Follow robot').click();
  await until(async()=>{await frame();return (await feed('guest')).data.order.stage==='collection';},'room approach');
  await button(p,'Room view').click();
  await p.getByRole('heading',{name:'At your door'}).waitFor({timeout:120000});
  await compare('room',5.42,4.10);
  const guest=(await feed('guest')).data;assert.equal(guest.order.id,id);assert.equal(guest.order.mission,mission);
  accessChecks.push({request:'guest',session:'owner',status:200,response:{...guest,actor:'[omitted]'}},
    {request:'staff',session:'owner acting as guest',...await feed('staff')});
  assert(guest.robot.lid>1.20);assert(!('state' in guest));assert(!('boot' in guest.robot));
  await capture(p,'guest-desktop');await p.setViewportSize(mobile);await sleep(400);await capture(p,'guest-mobile');
  const actionBox=await button(p,'Confirm items collected').boundingBox();assert(actionBox.y+actionBox.height<=mobile.height);
  await p.setViewportSize(desktop);await button(p,'Follow robot').click();await p.waitForSelector('canvas[data-camera="follow"]');
  await capture(p,'guest-handoff');await frame();await button(p,'Confirm items collected').click();
  await until(async()=>{const s=(await feed('guest')).data;return s.order.stage==='returning' && s.robot.pose[0]<5.13;},'return in motion');
  await stop(bridge);await p.getByText('Bridge offline',{exact:true}).waitFor();
  const held=await readPose(p);await sleep(1050);assert.equal(await readPose(p),held);
  await frame();bridge=startBridge(true);await p.getByText('Connected',{exact:true}).waitFor();
  const reconciled=(await feed('guest')).data;
  assert.equal(reconciled.order.mission,mission);
  console.log('RETURN RECONNECT',mission,'frozen',held,'fresh',reconciled.robot?.pose);
  await until(async()=>{await frame();return (await feed('guest')).data.order.stage==='docked';},'return');
  await p.getByRole('heading',{name:'Docking verified'}).waitFor({timeout:120000});
  await p.waitForSelector('canvas[data-camera="door"][data-pose=""]');assert.equal((await feed('guest')).data.robot,null);
  independent('dock',-.88,-.40);
  await frame();
  // Replay captured pixels at four frames per second. Never synthesize intermediate robot poses.
  execFileSync('python3',['-c',`from PIL import Image
from pathlib import Path
import sys
frames=[]
for file in sorted(Path(sys.argv[1]).glob('*.jpg')):
 im=Image.open(file).convert('RGB');im.thumbnail((800,540));frames.append(im)
frames[0].save(sys.argv[2],save_all=True,append_images=frames[1:],duration=250,loop=0,quality=69,method=2)`,temp,join(out,'delivery.webp')]);
  console.log('Captured sequence frames',n);
  const alt=await ctx.newPage();await alt.emulateMedia({reducedMotion:'reduce'});
  await alt.addInitScript(()=>{const real=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(kind,...rest){return kind.startsWith('webgl')?null:real.call(this,kind,...rest);};});
  await alt.goto(base+'/simulation/guest');await alt.getByText(/3D view unavailable/).waitFor();await alt.getByRole('heading',{name:'Docking verified'}).waitFor();
  assert.deepEqual(errors,[]);assert.deepEqual(workers,[]);
  console.log('PASS guest/staff scope, live handoff and return, static room after docking, WebGL fallback, zero physics workers');
}finally{
  writeFileSync(join(out,'access.json'),JSON.stringify(accessChecks,null,2)+'\n');
  writeFileSync(join(out,'samples.jsonl'),samples.map(s=>JSON.stringify(s)).join('\n')+'\n');
  await browser?.close();await stop(bridge);await stop(server);
}
