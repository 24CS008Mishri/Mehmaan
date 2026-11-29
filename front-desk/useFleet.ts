'use client';

import { useCallback, useRef, useState } from 'react';
import { robotRoster } from '../lib/order-details';
import { useStore } from '../lib/store';
import type { Cmd } from '../workflows/robotics/delivery-controller';
import type { EngineState } from '../workflows/robotics/simulation-protocol';
import type { SimHandle } from './RobotSimulation';

type Runtime = { generation: number; handle?: SimHandle; error?: string };

export function useFleet() {
  const { dispatch, getState } = useStore();
  const [robots, setRobots] = useState<Record<string, Runtime>>(() =>
    Object.fromEntries(robotRoster.map(({ id }) => [id, { generation: 0 }])),
  );
  const current = useRef(robots);

  function setRobot(robotId: string, runtime: Runtime) {
    current.current = { ...current.current, [robotId]: runtime };
    setRobots(current.current);
  }

  function reset(robotId: string) {
    setRobot(robotId, { generation: current.current[robotId].generation + 1 });
  }

  const fail = useCallback((robotId: string, generation: number, error: string) => {
    const runtime = current.current[robotId];
    if (runtime.generation !== generation || runtime.error) return;
    const order = getState().orders.find(({ assignment }) => assignment?.robotId === robotId);
    if (order?.assignment) dispatch({ type: 'INTERRUPT_MISSION', id: order.id, missionId: order.assignment.id });
    current.current = { ...current.current, [robotId]: { generation, error } };
    setRobots(current.current);
  }, [dispatch, getState]);

  function ready(robotId: string, generation: number, handle: SimHandle) {
    const runtime = current.current[robotId];
    if (runtime.generation === generation && !runtime.error) setRobot(robotId, { generation, handle });
  }

  function send(robotId: string, orderId: string, command: Cmd) {
    const runtime = current.current[robotId];
    const assignment = getState().orders.find(({ id }) => id === orderId)?.assignment;
    if (!runtime?.handle || assignment?.robotId !== robotId ||
        assignment.id !== command.task_id || assignment.interrupted) throw new Error('Mission is unavailable');
    try {
      runtime.handle.send(orderId, command);
    } catch (error) {
      fail(robotId, runtime.generation, 'The simulator disconnected.');
      throw error;
    }
  }

  function assign(orderId: string, robotId: string) {
    const order = getState().orders.find(({ id }) => id === orderId);
    if (!order || !current.current[robotId]?.handle) return false;
    const missionId = crypto.randomUUID();
    if (!dispatch({ type: 'ASSIGN_ORDER', id: orderId, robotId, missionId })) return false;
    try {
      send(robotId, orderId, { cmd: 'dispatch', task_id: missionId, room: order.room, items: order.items });
    } catch {
      // The interrupted reservation remains visible for staff recovery.
    }
    return true;
  }

  function release(orderId: string, robotId: string, missionId: string) {
    const runtime = current.current[robotId];
    const order = getState().orders.find(({ id }) => id === orderId);
    if (!runtime?.handle || order?.phase !== 'COLLECTING' || order.assignment?.id !== missionId ||
        order.assignment.robotId !== robotId || order.assignment.interrupted) return;
    try {
      runtime.handle.release(orderId, missionId);
    } catch {
      fail(robotId, runtime.generation, 'The simulator disconnected.');
    }
  }

  function released(robotId: string, generation: number, orderId: string, missionId: string) {
    if (current.current[robotId].generation !== generation) return;
    const order = getState().orders.find(({ id }) => id === orderId);
    if (order?.assignment?.robotId === robotId && dispatch({ type: 'RELEASE_ORDER', id: orderId, missionId })) reset(robotId);
  }

  function confirm(orderId: string, robotId: string, missionId: string, phase: 'COLLECTING' | 'ARRIVED') {
    const runtime = current.current[robotId];
    const order = getState().orders.find(({ id }) => id === orderId);
    if (!runtime?.handle || order?.phase !== phase || order.collected || order.assignment?.id !== missionId ||
        order.assignment.robotId !== robotId || order.assignment.interrupted) return;
    if (phase === 'COLLECTING' && !dispatch({ type: 'CONFIRM_LOAD', id: orderId, missionId })) return;
    try {
      runtime.handle.confirm(orderId, missionId, phase);
    } catch {
      fail(robotId, runtime.generation, 'The simulator disconnected.');
    }
  }

  function update(robotId: string, generation: number, { robot, orderId, task }: EngineState) {
    const runtime = current.current[robotId];
    if (runtime.generation !== generation || !runtime.handle || robot.robot_id !== robotId) return;
    const returning = task.phase === 'RETURNING' || task.phase === 'RECALLED';
    const atDesk = robot.current_task === null && robot.phase === 'IDLE';
    const progress = task.phase === 'PARKING' || atDesk ? 100 :
      Math.round((returning ? 1 - robot.pose_frac : robot.pose_frac) * 100);
    dispatch({
      type: 'SYNC_MISSION', id: orderId, missionId: task.task_id, robotId, phase: task.phase, progress, atDesk,
      binOpen: task.phase === 'COLLECTING' && task._load === 'open', collected: task.collected,
    });
  }

  function commandError(robotId: string, generation: number, orderId: string, missionId: string, message: string) {
    const order = getState().orders.find(({ id }) => id === orderId);
    if (order?.assignment?.id === missionId && order.assignment.robotId === robotId) fail(robotId, generation, message);
  }

  return { robots, ready, fail, reset, send, assign, release, released, confirm, update, commandError };
}
