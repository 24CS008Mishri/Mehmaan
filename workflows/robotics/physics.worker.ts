/// <reference lib="webworker" />
/**
 * The browser robot uses the official MuJoCo WASM build, the scene in
 * public/hotel-world/guest-corridor.xml, and the delivery controller.
 * Physics runs in a worker to keep the voice interface responsive.
 *
 * Protocol
 *   in : init, cmd, confirm, release (or view-pose in read-only mode)
 *        commands and confirmations include robot, order, and mission IDs
 *   out: { type: 'static', ... }       once: what to draw for every geom
 *        { type: 'frame', robotId, delivery, xpos, xmat, robot, camera }   ~30 Hz
 *        { type: 'state', robot, orderId, task }         every engine tick (5 Hz)
 *        { type: 'cmdError', message }   a command the engine rejected
 *        { type: 'error', message }      failed to start
 */
import { DRIVE_SPEED_MPS, Engine, TICK_HZ, type Paths } from './delivery-controller';
import { MjSim } from './mujoco-adapter';
import type { SimulationEvent, SimulatorPose } from './simulation-protocol';

const FRAME_HZ = 30;

type Mj = any; // eslint-disable-line @typescript-eslint/no-explicit-any

let mj: Mj, model: Mj, data: Mj, sim: MjSim, engine: Engine;
let lastWall = 0, lastFrame = 0, nextTick = 0;
// The kiosk button, held until the phase it was pressed in is over: a press
// while the robot is still turning to the counter must not be lost (the
// Python engine reads it once per tick from Supabase, same effect).
let confirmation: { taskId: string; phase: 'COLLECTING' | 'ARRIVED' } | undefined;
let robotId: string | undefined;
let viewing = false;
let mission: { taskId: string; orderId: string } | undefined;
const seen = new Set<string>();
const post = (msg: SimulationEvent, transfer: Transferable[] = []) =>
  (self as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

async function init(id: string, readOnly: boolean) {
  // A runtime URL, not a bundled import: the WASM build is a static asset.
  const url = '/mujoco/mujoco.js';
  const { default: loadMujoco } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url);
  mj = await loadMujoco();
  mj.FS.mkdir('/hotel-world');
  for (const f of ['guest-corridor.xml', 'room-service-robot.xml']) {
    const res = await fetch(`/hotel-world/${f}`);
    if (!res.ok) throw new Error(`could not load /hotel-world/${f} (${res.status})`);
    mj.FS.writeFile(`/hotel-world/${f}`, await res.text());
  }
  const paths: Paths = await (await fetch('/hotel-world/room-routes.json')).json();
  model = mj.MjModel.from_xml_path('/hotel-world/guest-corridor.xml');
  data = new mj.MjData(model);
  mj.mj_resetDataKeyframe(model, data, 0);
  mj.mj_forward(model, data);
  sim = new MjSim(mj, model, data);
  engine = new Engine(sim, paths, DRIVE_SPEED_MPS, id);

  const ngeom: number = model.ngeom;
  const rgba = new Float32Array(ngeom * 4);
  const matid: Int32Array = model.geom_matid, geomRgba: Float32Array = model.geom_rgba, matRgba: Float32Array = model.mat_rgba;
  for (let i = 0; i < ngeom; i++) {
    const src = matid[i] >= 0 ? matRgba.subarray(matid[i] * 4, matid[i] * 4 + 4) : geomRgba.subarray(i * 4, i * 4 + 4);
    rgba.set(src, i * 4);
  }
  post({
    type: 'static',
    robotId: id,
    ngeom,
    geomType: Int32Array.from(model.geom_type),
    geomSize: Float64Array.from(model.geom_size),
    geomGroup: Int32Array.from(model.geom_group),
    rgba,
  });

  if (readOnly) emitFrame();
  else {
    lastWall = performance.now();
    setInterval(loop, 1000 / 120);
  }
}

function cameraPose() {
  // "follow" is drawn by the view itself; named cameras come from the model
  // (targetbodycom cameras re-aim every step, so read data, not model).
  if (sim.camera === 'follow') return { name: 'follow' };
  const id = mj.mj_name2id(model, mj.mjtObj.mjOBJ_CAMERA.value, sim.camera);
  if (id < 0) return { name: 'follow' };
  return {
    name: sim.camera,
    pos: Array.from((data.cam_xpos as Float64Array).subarray(id * 3, id * 3 + 3)),
    mat: Array.from((data.cam_xmat as Float64Array).subarray(id * 9, id * 9 + 9)),
    fovy: model.cam_fovy[id],
  };
}

function loop() {
  // Step to wall-clock time (capped, so a backgrounded tab doesn't try to
  // catch up minutes of physics at once). The engine ticks on sim time.
  const now = performance.now();
  const dt = model.opt.timestep;
  let n = Math.min(Math.floor((now - lastWall) / 1000 / dt), 200);
  if (n > 0) lastWall += n * dt * 1000;
  while (n-- > 0) {
    sim.step();
    if (data.time >= nextTick) {
      nextTick = data.time + 1 / TICK_HZ;
      const before = engine.robot.current_task;
      engine.tick(data.time, Boolean(confirmation && before === confirmation.taskId &&
        engine.tasks[before].phase === confirmation.phase));
      if (confirmation && engine.tasks[confirmation.taskId]?.phase !== confirmation.phase) confirmation = undefined;
      if (mission) post({
        type: 'state', robot: engine.robot, orderId: mission.orderId, task: engine.tasks[mission.taskId],
        scene: { joints: Array.from(data.qpos as Float64Array, (value) => Math.round(value * 10_000) / 10_000), camera: sim.camera },
      });
    }
  }

  if (now - lastFrame >= 1000 / FRAME_HZ) {
    lastFrame = now;
    emitFrame();
  }
}

function emitFrame() {
  const p = sim.pose();
  const xpos = Float64Array.from(data.geom_xpos);
  const xmat = Float64Array.from(data.geom_xmat);
  const task = mission && engine.tasks[mission.taskId];
  const delivery = mission && task && engine.robot.current_task === task.task_id ? {
    ...mission, room: task.room, phase: task.phase, collected: Boolean(task.collected),
  } : null;
  post({
    type: 'frame', robotId: engine.robot.robot_id, delivery, xpos, xmat,
    robot: { x: p.x, y: p.y, yawDeg: p.yaw * 180 / Math.PI }, camera: cameraPose(),
  }, [xpos.buffer, xmat.buffer]);
}

function showPose(pose?: SimulatorPose) {
  if (pose && pose.joints.length !== model.nq) return;
  if (pose) data.qpos.set(pose.joints);
  else mj.mj_resetDataKeyframe(model, data, 0);
  sim.setCamera(pose?.camera ?? 'follow');
  mj.mj_forward(model, data);
  emitFrame();
}

self.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  if (msg.type === 'init' && !robotId && typeof msg.robotId === 'string') {
    robotId = msg.robotId;
    viewing = msg.readOnly === true;
    void init(msg.robotId, viewing).catch(() => post({ type: 'error' }));
    return;
  }
  if (!engine || msg.robotId !== robotId) return;
  if (viewing) {
    if (msg.type === 'view-pose') showPose(msg.pose);
    return;
  }
  if (msg.type === 'cmd') {
    const command = msg.cmd;
    try {
      if (command.cmd === 'dispatch') {
        if (seen.has(command.task_id)) return;
        const previous = mission && engine.tasks[mission.taskId];
        if (previous && !['DONE', 'AT_DESK'].includes(previous.phase)) throw new Error('Robot is busy');
        engine.handle(command, data.time);
        if (mission) delete engine.tasks[mission.taskId];
        seen.add(command.task_id);
        mission = { taskId: command.task_id, orderId: msg.orderId };
        confirmation = undefined;
      } else if (mission && mission.taskId === command.task_id && mission.orderId === msg.orderId) {
        engine.handle(command, data.time);
      }
    } catch {
      post({ type: 'cmdError', robotId: engine.robot.robot_id, orderId: msg.orderId, taskId: command.task_id });
    }
  } else if (msg.type === 'release') {
    if (!mission || mission.taskId !== msg.taskId || mission.orderId !== msg.orderId) return;
    const task = engine.tasks[msg.taskId];
    if (task.phase !== 'QUEUED' && task.phase !== 'COLLECTING') return;
    confirmation = undefined;
    engine.handle({ cmd: 'recall', task_id: task.task_id }, data.time);
    post({ type: 'released', robotId: engine.robot.robot_id, orderId: mission.orderId, taskId: task.task_id });
  } else if (msg.type === 'confirm') {
    if (mission?.taskId !== msg.taskId || mission?.orderId !== msg.orderId) return;
    const task = engine.tasks[msg.taskId];
    if (task && task.phase === msg.phase && (task.phase === 'COLLECTING' || task.phase === 'ARRIVED')) {
      confirmation = { taskId: task.task_id, phase: task.phase };
    }
  }
};
