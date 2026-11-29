import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { interpret, rooms } from '../workflows/requests.ts';
import { Engine, TICK_HZ, type Paths } from '../workflows/robotics/delivery-controller.ts';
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
const model = mj.MjModel.from_xml_path('/hotel-world/guest-corridor.xml');
const data = new mj.MjData(model);
mj.mj_resetDataKeyframe(model, data, 0);
mj.mj_forward(model, data);
const sim = new MjSim(mj, model, data);
const engine = new Engine(sim, paths);
const stepsPerTick = Math.round(1 / TICK_HZ / model.opt.timestep);

assert.throws(() => engine.handle({ cmd: 'dispatch', task_id: 'invalid', room: '9999' }, 0));
for (const room of rooms) engine.handle({ cmd: 'dispatch', task_id: 'delivery-' + room, room, items: ['towel'] }, 0);

for (const room of rooms) {
  assert.ok(sim.hasRoomDoor(room), `Missing door for ${room}`);
  let sawArrival = false;
  let sawRoomCamera = false;
  const task = engine.tasks['delivery-' + room];
  for (let tick = 0; tick < 1200 && task.phase !== 'DONE'; tick++) {
    for (let step = 0; step < stepsPerTick; step++) sim.step();
    engine.tick(data.time, task.phase === 'COLLECTING');
    sawArrival ||= task.phase === 'ARRIVED';
    sawRoomCamera ||= sim.camera === 'room_' + room;
  }
  assert.ok(sawArrival && sawRoomCamera, `Handover failed for room ${room}: ${JSON.stringify({ task, pose: sim.pose(), camera: sim.camera })}`);
  assert.equal(task.phase, 'DONE', `Robot did not return from room ${room}`);
  console.log(`Room ${room}: loaded, delivered, and returned`);
}
