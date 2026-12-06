'use client';

import { useEffect, useRef } from 'react';
import type { Cmd } from '../workflows/robotics/delivery-controller';
import type { EngineState, SceneGeometry, SimulationEvent, SimulationFrame, SimulatorPose } from '../workflows/robotics/simulation-protocol';

export type FrameSource = {
  geometry: SceneGeometry;
  subscribe: (receive: (frame: SimulationFrame) => void) => () => void;
};

export type SimHandle = FrameSource & {
  send: (orderId: string, cmd: Cmd) => void;
  confirm: (orderId: string, taskId: string, phase: 'COLLECTING' | 'ARRIVED') => void;
  release: (orderId: string, taskId: string) => void;
  viewPose: (pose?: SimulatorPose) => void;
};

type Callbacks = {
  onReady: (handle: SimHandle) => void;
  onState?: (state: EngineState, position?: SimulationFrame['robot']) => void;
  onError: (message: string) => void;
  onCommandError?: (orderId: string, taskId: string) => void;
  onReleased?: (orderId: string, taskId: string) => void;
};

export default function RobotSimulation({ robotId, readOnly = false, ...callbacks }: Callbacks & { robotId: string; readOnly?: boolean }) {
  const latest = useRef(callbacks);
  useEffect(() => { latest.current = callbacks; });

  useEffect(() => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workflows/robotics/physics.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      latest.current.onError('The simulation worker could not start.');
      return;
    }

    const subscribers = new Set<(frame: SimulationFrame) => void>();
    let lastFrame: SimulationFrame | undefined;
    let closed = false;
    const timer = window.setTimeout(() => fail('MuJoCo did not finish loading.'), 15_000);

    function close() {
      if (closed) return;
      closed = true;
      window.clearTimeout(timer);
      worker.terminate();
      subscribers.clear();
      lastFrame = undefined;
    }

    function fail(message: string) {
      if (closed) return;
      close();
      latest.current.onError(message);
    }

    worker.onerror = (event) => {
      event.preventDefault();
      fail('The simulation worker stopped responding.');
    };
    worker.onmessageerror = () => fail('The simulation worker sent an unreadable update.');
    worker.onmessage = ({ data }: MessageEvent<SimulationEvent>) => {
      if (closed) return;
      if (data.type === 'error') {
        fail('MuJoCo or its scene assets could not load.');
        return;
      }
      if (data.type === 'state') {
        if (data.robot.robot_id === robotId) latest.current.onState?.(data, lastFrame?.robot);
        return;
      }
      if (data.robotId !== robotId) return;
      switch (data.type) {
        case 'static':
          window.clearTimeout(timer);
          latest.current.onReady({
            geometry: data,
            subscribe: (receive) => {
              subscribers.add(receive);
              if (lastFrame) receive(lastFrame);
              return () => { subscribers.delete(receive); };
            },
            send: (orderId, cmd) => worker.postMessage({ type: 'cmd', robotId, orderId, cmd }),
            confirm: (orderId, taskId, phase) => worker.postMessage({ type: 'confirm', robotId, orderId, taskId, phase }),
            release: (orderId, taskId) => worker.postMessage({ type: 'release', robotId, orderId, taskId }),
            viewPose: (pose) => worker.postMessage({ type: 'view-pose', robotId, pose }),
          });
          break;
        case 'frame':
          lastFrame = data;
          for (const receive of subscribers) receive(data);
          break;
        case 'cmdError':
          latest.current.onCommandError?.(data.orderId, data.taskId);
          break;
        case 'released':
          latest.current.onReleased?.(data.orderId, data.taskId);
          break;
      }
    };
    worker.postMessage({ type: 'init', robotId, readOnly });
    return close;
  }, [robotId, readOnly]);

  return null;
}
