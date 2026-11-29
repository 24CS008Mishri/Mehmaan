'use client';

import { useCallback, useRef, useState } from 'react';
import { robotRoster } from '../lib/order-details';
import { useStore } from '../lib/store';
import type { Cmd } from '../workflows/robotics/delivery-controller';
import type { EngineState } from '../workflows/robotics/simulation-protocol';
import type { SimHandle } from './RobotSimulation';

type Runtime = { generation: number; handle?: SimHandle; error?: string };
type AssignmentResult = 'accepted' | 'unavailable' | 'interrupted';

export function useFleet() {
  const { dispatch, getState } = useStore();
  const [robots, setRobots] = useState<Record<string, Runtime>>(() =>
    Object.fromEntries(robotRoster.map(({ id }) => [id, { generation: 0 }])),
  );
  const current = useRef(robots);
  const acknowledgments = useRef(new Map<string, (accepted: boolean) => void>());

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
    if (order?.assignment) {
      dispatch({ type: 'INTERRUPT_MISSION', id: order.id, missionId: order.assignment.id });
      acknowledgments.current.get(order.assignment.id)?.(false);
    }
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

  async function assign(orderId: string, robotId: string): Promise<AssignmentResult> {
    const order = getState().orders.find(({ id }) => id === orderId);
    const runtime = current.current[robotId];
    if (!order || !runtime?.handle) return 'unavailable';
    const missionId = crypto.randomUUID();
    if (!dispatch({ type: 'ASSIGN_ORDER', id: orderId, robotId, missionId })) return 'unavailable';
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        fail(robotId, runtime.generation, 'The robot did not acknowledge the assignment.');
        settle(false);
      }, 5000);
      function settle(accepted: boolean) {
        window.clearTimeout(timer);
        acknowledgments.current.delete(missionId);
        resolve(accepted ? 'accepted' : 'interrupted');
      }
      acknowledgments.current.set(missionId, settle);
      try {
        send(robotId, orderId, { cmd: 'dispatch', task_id: missionId, room: order.room, items: order.items });
      } catch {
        settle(false);
      }
    });
  }

  async function assignAvailable(orderId: string, signal: AbortSignal) {
    const deadline = Date.now() + 8000;
    while (!signal.aborted) {
      const orders = getState().orders;
      const free = robotRoster.filter(({ id }) => !orders.some(({ assignment }) => assignment?.robotId === id));
      const ready = free.find(({ id }) => current.current[id].handle);
      if (ready) return { result: await assign(orderId, ready.id), robot: ready.name };
      if (!free.some(({ id }) => !current.current[id].error) || Date.now() >= deadline) break;
      await new Promise((resolve) => window.setTimeout(resolve, 150));
    }
    return { result: 'unavailable' as const };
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
    if (task.phase === 'COLLECTING' && robot.current_task === task.task_id) {
      acknowledgments.current.get(task.task_id)?.(true);
    }
  }

  function commandError(robotId: string, generation: number, orderId: string, missionId: string, message: string) {
    const order = getState().orders.find(({ id }) => id === orderId);
    if (order?.assignment?.id === missionId && order.assignment.robotId === robotId) fail(robotId, generation, message);
  }

  return { robots, ready, fail, reset, send, assign, assignAvailable, release, released, confirm, update, commandError };
}
