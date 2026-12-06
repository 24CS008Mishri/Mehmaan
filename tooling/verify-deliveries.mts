import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { interpret, rooms } from '../workflows/requests.ts';
import { DRIVE_SPEED_MPS, Engine, TICK_HZ, type Paths } from '../workflows/robotics/delivery-controller.ts';
import { MjSim } from '../workflows/robotics/mujoco-adapter.ts';

for (const [text, item, room] of [
  ['Please send a towel to room 1002', 'towel', '1002'],
  ['कमरा २०१३ में पानी भेजिए।', 'water', '2013'],
  ['રૂમ ૩૦૧૪ માં સાબુ મોકલો.', 'soap', '3014'],
  ['Room 3005 mein kambal bhej do', 'blanket', '3005'],
]) {
  const request = interpret(text);
  assert.deepEqual(request.items, [item]);
  assert.equal(request.room, room);
}
assert.deepEqual(interpret('What time is breakfast?').items, []);
assert.equal(interpret('The towels are dirty in room 2013').isComplaint, true);
assert.equal(interpret('Send a towel to room 9999').invalidRoom, true);
assert.equal(interpret('Send a towel to room 42').invalidRoom, true);
assert.equal(interpret('રૂમ ૩૦૦૫').isRoomOnly, true);
assert.equal(interpret('Room number 2013.').isRoomOnly, true);

const root = new URL('../public/', import.meta.url);
const { default: loadMujoco } = await import(new URL('mujoco/mujoco.js', root).href);
const mj = await loadMujoco();
mj.FS.mkdir('/hotel-world');
for (const file of ['guest-corridor.xml', 'room-service-robot.xml']) {
  mj.FS.writeFile('/hotel-world/' + file, readFileSync(new URL('hotel-world/' + file, root), 'utf8'));
}
const paths: Paths = JSON.parse(readFileSync(new URL('hotel-world/room-routes.json', root), 'utf8'));
assert.deepEqual(Object.keys(paths).sort(), [...rooms].sort());
function makeRobot(id: string) {
  const model = mj.MjModel.from_xml_path('/hotel-world/guest-corridor.xml');
  const data = new mj.MjData(model);
  mj.mj_resetDataKeyframe(model, data, 0);
  mj.mj_forward(model, data);
  const sim = new MjSim(mj, model, data);
  const engine = new Engine(sim, paths, DRIVE_SPEED_MPS, id);
  const stepsPerTick = Math.round(1 / TICK_HZ / model.opt.timestep);
  function tick(confirmed = false) {
    for (let step = 0; step < stepsPerTick; step++) sim.step();
    engine.tick(data.time, confirmed);
  }
  return { sim, engine, tick, time: () => data.time };
}

const { sim, engine, tick: stepRobot } = makeRobot('robot_1');

assert.throws(() => engine.handle({ cmd: 'dispatch', task_id: 'invalid', room: '9999' }, 0));
for (const room of rooms) engine.handle({ cmd: 'dispatch', task_id: 'delivery-' + room, room, items: ['towel'] }, 0);

for (const room of rooms) {
  assert.ok(sim.hasRoomDoor(room), `Missing door for ${room}`);
  let sawArrival = false;
  let sawRoomCamera = false;
  const task = engine.tasks['delivery-' + room];
  for (let tick = 0; tick < 1200 && task.phase !== 'DONE'; tick++) {
    stepRobot(task.phase === 'COLLECTING');
    sawArrival ||= task.phase === 'ARRIVED';
    sawRoomCamera ||= sim.camera === 'room_' + room;
  }
  assert.ok(sawArrival && sawRoomCamera, `Handover failed for room ${room}: ${JSON.stringify({ task, pose: sim.pose(), camera: sim.camera })}`);
  assert.equal(task.phase, 'DONE', `Robot did not return from room ${room}`);
  console.log(`Room ${room}: loaded, delivered, and returned`);
}

const hotelRobot = makeRobot('robot_1');
hotelRobot.engine.handle({ cmd: 'dispatch', task_id: 'hotel-handover', room: '1002', require_handover: true }, 0);
const hotelTask = hotelRobot.engine.tasks['hotel-handover'];
const hotelPhase = () => hotelTask.phase;
for (let index = 0; index < 1200 && hotelTask._arr !== 'cargo_open'; index++) {
  hotelRobot.tick(hotelPhase() === 'COLLECTING');
}
assert.equal(hotelTask._arr, 'cargo_open');
for (let index = 0; index < TICK_HZ * 6; index++) hotelRobot.tick();
assert.equal(hotelPhase(), 'ARRIVED');
assert.equal(hotelTask.collected, undefined);
for (let index = 0; index < 1200 && hotelPhase() !== 'DONE'; index++) {
  hotelRobot.tick(hotelPhase() === 'ARRIVED');
}
assert.equal(hotelPhase(), 'DONE');
console.log('Hotel delivery waited for guest collection and returned to the desk');

const desk = makeRobot('robot_1');
const corridor = makeRobot('robot_2');
desk.engine.handle({ cmd: 'dispatch', task_id: 'b', room: '1002' }, 0);
corridor.engine.handle({ cmd: 'dispatch', task_id: 'c', room: '3014' }, 0);
const b = desk.engine.tasks.b, c = corridor.engine.tasks.c;
for (let i = 0; i < 25; i++) { desk.tick(); corridor.tick(); }
assert.equal(String(b.phase), 'COLLECTING');
assert.equal(String(c.phase), 'COLLECTING');
assert.equal(b.progress_m + c.progress_m, 0);

let concurrent = false;
let recalled = false;
for (let i = 0; i < 1200 && (b.phase !== 'DONE' || c.phase !== 'AT_DESK'); i++) {
  desk.tick(b.phase === 'COLLECTING' || b.phase === 'ARRIVED');
  corridor.tick(c.phase === 'COLLECTING');
  if (!concurrent && b.phase === 'EN_ROUTE' && c.phase === 'EN_ROUTE' && b.progress_m > 0 && c.progress_m > 0) {
    concurrent = true;
    corridor.engine.handle({ cmd: 'dispatch', task_id: 'c', room: '3005' }, corridor.time());
    assert.equal(corridor.engine.tasks.c, c);
    assert.equal(c.room, '3014');
  }
  if (!recalled && b.phase === 'DONE' && corridor.engine.robot.current_task === 'c') {
    assert.equal(desk.engine.robot.current_task, null);
    assert.ok(Math.hypot(corridor.sim.pose().x - desk.sim.pose().x, corridor.sim.pose().y - desk.sim.pose().y) > 0.5);
    corridor.engine.handle({ cmd: 'recall', task_id: 'c' }, corridor.time());
    recalled = true;
  }
}
assert.ok(concurrent && recalled, 'Expected overlapping movement and an independent recall after B parked');
assert.equal(b.phase, 'DONE');
assert.equal(c.phase, 'AT_DESK');
assert.equal(corridor.engine.robot.current_task, null);
console.log('Two worlds: concurrent motion, duplicate ignored, one delivered and parked, other recalled and parked');

const rerouted = makeRobot('robot_1');
rerouted.engine.handle({ cmd: 'dispatch', task_id: 'amend', room: '3014' }, 0);
const amended = rerouted.engine.tasks.amend;
for (let i = 0; i < 1200 && rerouted.sim.pose().y < 0.5; i++) rerouted.tick(amended.phase === 'COLLECTING');
assert.equal(String(amended.phase), 'EN_ROUTE');
assert.ok(rerouted.sim.pose().y >= 0.5);
rerouted.engine.handle({ cmd: 'amend', task_id: 'amend', new_room: '1002' }, rerouted.time());
for (let i = 0; i < 1200 && amended.phase !== 'ARRIVED'; i++) rerouted.tick();
assert.equal(amended.room, '1002');
assert.equal(amended.phase, 'ARRIVED');
console.log('Amended an en-route delivery after a corridor turn and arrived at the new room');
