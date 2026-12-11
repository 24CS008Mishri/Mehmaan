import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bridgeTick, deliveryAction, hotelScope, queueOverview } from '../phase2/server';
import { closeDatabase, withDatabase } from '../../lib/pal/database';
import { currentStay } from '../../lib/billing';

const dir = mkdtempSync(join(tmpdir(),'mehmaan-queue-'));
const token = 'e'.repeat(32);
const worker = {role:'worker', id:'worker',workerId:'worker'} as const;
const request = new Request('http://localhost/api/pal',{headers:{host:'localhost',authorization:'Bearer '+token}});
const boot = 'a'.repeat(32);
const base = {robotId:'robot_1',automatic:true,boot,sample:1,sim_s:1,routes:['101','102'],mission:'',
  phase:'DOCKED',step:'idle',ready:true,fresh:true,handoff:false,lid:0,battery:100,facts:{}};
async function tick(sample:number, override:Record<string,unknown>={}) {
  const res=await bridgeTick(request,{...base,sample,sim_s:sample,...override});
  expect(res.status).toBe(200);
  return (await res.json()).next;
}
const state = ()=>withDatabase(d=>d.state,false);

beforeAll(()=>{
  for(const [k,v] of Object.entries({PAL_DB_PATH:join(dir,'test.sqlite'),PAL_DATABASE_URL:'',PAL_ACCESS_MODE:'hotel',
    MEHMAAN_SIMULATION:'ros102',MEHMAAN_BRIDGE_TOKEN:token,PAL_WORKER_ACCOUNTS:JSON.stringify({worker:'a'.repeat(64)})}))vi.stubEnv(k,v);
});
afterAll(async()=>{await closeDatabase();vi.unstubAllEnvs();rmSync(dir,{recursive:true,force:true});});

it('keeps FCFS through low charge, concurrent ticks, failed navigation and a controller reboot',async()=>{
  await withDatabase(doc=>{
    const stay = currentStay(undefined,'101');
    doc.state.billing={stays:{'101':stay},charges:{},attempts:{}};
    doc.state.orders=['z-first','a-second'].map(id=>({id,room:'101',stayId:stay.id,items:['towel'],total:0,
      phase:'QUEUED',eta:'—',claimedBy:'worker',createdAt:'2026-01-01T00:00:00Z'}));
  });
  await tick(1,{battery:24});
  expect((await state()).orders.every(o=>!o.assignment)).toBe(true);
  await Promise.all([tick(2),tick(2)]);
  const [first,second]=(await state()).orders;
  expect(first.assignment?.robotId).toBe('robot_1');
  expect(second.assignment).toBeUndefined();
  const mission=first.ros!.mission;
  expect(await tick(3,{ready:false,fresh:false})).toBeNull();
  expect((await tick(4)).mission).toBe(mission);
  const failed={mission,destination:'101',phase:'RECOVERY_REQUIRED',step:'halted',ready:false,
    failure_reason:'Nav2 rejected the goal',failure_serial:1};
  expect(await tick(5,failed)).toBeNull();
  expect((await tick(10,failed)).command).toBe('retry_if/1');
  expect(await tick(11,{...failed,failure_serial:2})).toBeNull();
  expect((await tick(17,{...failed,failure_serial:2})).command).toBe('retry_if/2');
  expect(await tick(18,{...failed,failure_serial:3})).toBeNull();
  expect((await state()).orders[0].ros?.retryCount).toBe(2);
  await tick(1,{boot:'b'.repeat(32)});
  await tick(30,failed); // Late packet from the retired controller.
  const rebooted=await state();
  expect(rebooted.orders[0].assignment?.id).toBe(mission);
  expect(queueOverview(rebooted,'robot_1').pending.map(o=>o.id)).toEqual(['a-second']);
  const action={type:'RECOVER_ORDER',id:first.id,missionId:mission} as const;
  expect(deliveryAction(rebooted,{...worker,workerId:'other'},action,hotelScope)).toBe(rebooted);
  await withDatabase(doc=>{doc.state=deliveryAction(doc.state,worker,action,hotelScope)!;});
  expect((await state()).orders.every(o=>!o.assignment)).toBe(true);
  await tick(2,{boot:'b'.repeat(32)});
  expect((await state()).orders[0].assignment?.id).not.toBe(mission);
  const resumed=(await state()).orders[0].assignment!.id;
  // Simulate a crash after PAL persisted guest confirmation but before ROS acknowledged it.
  await withDatabase(doc=>{
    const o=doc.state.orders[0];
    o.phase='ARRIVED';
    o.assignment!.phase='ARRIVED';
    o.ros!.requestedCollection='confirmed-guest';
    o.ros!.stage='securing';
    o.ros!.startIssued=true;
  });
  await tick(1,{boot:'c'.repeat(32)});
  await withDatabase(doc=>{
    const recover={...action,missionId:resumed};
    expect(deliveryAction(doc.state,worker,recover,hotelScope)).toBe(doc.state);
    doc.state=deliveryAction(doc.state,worker,{...recover,delivered:true},hotelScope)!;
    expect(doc.state.orders[0].phase).toBe('DONE');
    expect(doc.state.orders[0].handedOverBy).toBe('confirmed-guest');
  });
  await tick(2,{boot:'c'.repeat(32)});
  expect((await state()).orders[1].assignment?.robotId).toBe('robot_1');
});
