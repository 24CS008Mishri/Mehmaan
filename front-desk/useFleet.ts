'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { robotRoster } from '../lib/order-details';
import { useStore, type Assignment } from '../lib/store';
import type { FleetMission, FleetUpdate } from '../lib/pal/contracts';
import type { EngineState } from '../workflows/robotics/simulation-protocol';
import type { SimHandle } from './RobotSimulation';

type Runtime = { generation: number; handle?: SimHandle; error?: string };
type Mission = { id: string; orderId: string; room: string; loaded?: boolean; collected?: boolean; cancelled?: boolean; parked?: boolean };

export function useFleet(started: boolean) {
  const { dispatch, state, actor, localDemo, fleetRequest } = useStore();
  const worker = actor?.role === 'worker';
  const [missions, setMissions] = useState<FleetMission[]>([]);
  const [robots, setRobots] = useState<Record<string, Runtime>>(() =>
    Object.fromEntries(robotRoster.map(({ id }) => [id, { generation: 0 }])),
  );
  const current = useRef(robots);
  const active = useRef<Record<string, Mission>>({});
  const lastStates = useRef<Record<string, string>>({});
  const known = useRef(new Set<string>());
  const queued = useRef<Record<string, FleetUpdate>>({});
  const sending = useRef(new Set<string>());
  const heartbeat = useRef({ at: 0, ready: '' });

  async function flush(robotId: string) {
    const action = queued.current[robotId];
    if (!action || sending.current.has(robotId)) return;
    sending.current.add(robotId);
    const accepted = await fleetRequest(action);
    sending.current.delete(robotId);
    if (accepted && queued.current[robotId] === action) delete queued.current[robotId];
  }

  const refresh = useEffectEvent(async (isOpen: () => boolean) => {
    if (worker) {
      const ready = robotRoster.filter(({ id }) => current.current[id].handle).map(({ id }) => id);
      const signature = ready.join(',');
      const now = Date.now();
      if (signature !== heartbeat.current.ready || now - heartbeat.current.at >= 3000) {
        const reply = await fleetRequest(undefined, ready);
        if (reply) heartbeat.current = { at: now, ready: signature };
      }
    }
    if (!isOpen()) return;
    for (const { id } of robotRoster) void flush(id);
    const snapshot = await fleetRequest();
    if (snapshot && isOpen()) setMissions(snapshot);
  });
  useEffect(() => {
    if ((!localDemo && !worker) || !started) return;
    let open = true;
    let timer: number;
    async function tick() {
      await refresh(() => open);
      if (open) timer = window.setTimeout(tick, 350);
    }
    void tick();
    return () => { open = false; window.clearTimeout(timer); };
  }, [localDemo, started, worker]);

  function report(robotId: string, action: FleetUpdate) {
    if (!localDemo && !worker) { void dispatch(action); return; }
    queued.current[robotId] = action;
    void flush(robotId);
  }

  function setRobot(robotId: string, runtime: Runtime) {
    current.current = { ...current.current, [robotId]: runtime };
    setRobots(current.current);
  }

  function reset(robotId: string) {
    delete active.current[robotId];
    delete lastStates.current[robotId];
    setRobot(robotId, { generation: current.current[robotId].generation + 1 });
  }

  function fail(robotId: string, generation: number, error: string) {
    const runtime = current.current[robotId];
    if (runtime.generation !== generation || runtime.error) return;
    const mission = active.current[robotId];
    if (mission) report(robotId, { type: 'INTERRUPT_MISSION', id: mission.orderId, missionId: mission.id });
    delete active.current[robotId];
    current.current = { ...current.current, [robotId]: { generation, error } };
    setRobots(current.current);
  }

  function ready(robotId: string, generation: number, handle: SimHandle) {
    const runtime = current.current[robotId];
    if (runtime.generation === generation && !runtime.error) setRobot(robotId, { generation, handle });
  }

  const synchronize = useEffectEvent(() => {
    if (!started || (!localDemo && !worker)) return;
    const orders = missions;
    for (const { id } of robotRoster) {
      const runtime = current.current[id];
      const order = orders.find(({ assignment }) => assignment?.robotId === id);
      const assignment = order?.assignment;
      const mission = active.current[id];
      if (!order || !assignment || assignment.interrupted) {
        if (mission && (!order || worker && assignment?.interrupted)) {
          if (mission.parked) { delete active.current[id]; delete lastStates.current[id]; }
          else reset(id);
        }
        continue;
      }
      if (runtime.error) {
        if (!known.current.has(assignment.id)) {
          known.current.add(assignment.id);
          report(id, { type: 'INTERRUPT_MISSION', id: order.id, missionId: assignment.id });
        }
        continue;
      }
      if (!runtime.handle) continue;
      const handle = runtime.handle;
      if (worker && mission && mission.id !== assignment.id && !mission.parked) {
        reset(id);
        continue;
      }
      if (!mission || mission.id !== assignment.id) {
        if (known.current.has(assignment.id)) continue;
        if (assignment.phase !== 'COLLECTING' || assignment.loadConfirmed) {
          report(id, { type: 'INTERRUPT_MISSION', id: order.id, missionId: assignment.id });
          continue;
        }
        known.current.add(assignment.id);
        active.current[id] = { id: assignment.id, orderId: order.id, room: order.room };
        try { handle.send(order.id, { cmd: 'dispatch', task_id: assignment.id, room: order.room, items: order.items,
          ...(worker && { require_handover: true }) }); }
        catch { fail(id, runtime.generation, 'The robot could not start the mission.'); }
        continue;
      }
      try {
        if (order.phase === 'CANCELLED' && !mission.cancelled) {
          mission.cancelled = true;
          handle.send(order.id, { cmd: 'recall', task_id: assignment.id });
        } else if (mission.room !== order.room) {
          mission.room = order.room;
          handle.send(order.id, { cmd: 'amend', task_id: assignment.id, new_room: order.room });
        }
        if (assignment.loadConfirmed && !mission.loaded) {
          mission.loaded = true;
          handle.confirm(order.id, assignment.id, 'COLLECTING');
        }
        const handover = assignment.handoverConfirmed;
        if (handover && !mission.collected) {
          mission.collected = true;
          handle.confirm(order.id, assignment.id, 'ARRIVED');
        }
      } catch { fail(id, runtime.generation, 'The simulator disconnected.'); }
    }
  });
  useEffect(() => { synchronize(); }, [started, state, robots, missions]);

  async function assign(orderId: string, robotId: string) {
    if (!current.current[robotId]?.handle) return 'unavailable' as const;
    const accepted = await dispatch({ type: 'ASSIGN_ORDER', id: orderId, robotId, missionId: crypto.randomUUID() });
    return accepted ? 'accepted' as const : 'unavailable' as const;
  }

  function release(orderId: string, _robotId: string, missionId: string) {
    void dispatch({ type: 'RELEASE_ORDER', id: orderId, missionId });
  }

  function confirm(orderId: string, _robotId: string, missionId: string, phase: 'COLLECTING' | 'ARRIVED') {
    return dispatch({ type: phase === 'COLLECTING' ? 'CONFIRM_LOAD' : 'CONFIRM_HANDOVER', id: orderId, missionId });
  }

  function ownsMission(missionId: string) {
    return missions.some(({ assignment }) => assignment.id === missionId && !assignment.interrupted);
  }

  function update(robotId: string, generation: number, { robot, orderId, task, scene }: EngineState, pose?: Assignment['position']) {
    const mission = active.current[robotId];
    if (current.current[robotId].generation !== generation || robot.robot_id !== robotId ||
        mission?.id !== task.task_id || mission.orderId !== orderId) return;
    const returning = task.phase === 'RETURNING' || task.phase === 'RECALLED';
    const atDesk = robot.current_task === null && robot.phase === 'IDLE';
    if (atDesk) mission.parked = true;
    const progress = task.phase === 'PARKING' || atDesk ? 100 : Math.round((returning ? 1 - robot.pose_frac : robot.pose_frac) * 100);
    const position = pose && { x: Math.round(pose.x * 100) / 100, y: Math.round(pose.y * 100) / 100, yawDeg: Math.round(pose.yawDeg) };
    const payload = {
      type: 'SYNC_MISSION' as const, id: orderId, missionId: task.task_id, robotId, phase: task.phase,
      progress, atDesk, binOpen: task.phase === 'COLLECTING' && task._load === 'open' ||
        worker && task.phase === 'ARRIVED' && task._arr === 'cargo_open', collected: task.collected, position,
      ...(worker && { scene }),
    };
    const snapshot = JSON.stringify(payload);
    if (lastStates.current[robotId] === snapshot) return;
    lastStates.current[robotId] = snapshot;
    report(robotId, payload);
  }

  function commandError(robotId: string, generation: number, orderId: string, missionId: string, message: string) {
    const mission = active.current[robotId];
    if (mission?.id === missionId && mission.orderId === orderId) fail(robotId, generation, message);
  }

  function deliverySource(orderId: string, robotId: string, taskId: string) {
    if (missions.some(({ id, assignment }) =>
      id === orderId && assignment.robotId === robotId && assignment.id === taskId && !assignment.interrupted)) {
      return robots[robotId]?.handle;
    }
  }

  return { robots, ready, fail, reset, assign, release, confirm, update, commandError, deliverySource, ownsMission };
}
