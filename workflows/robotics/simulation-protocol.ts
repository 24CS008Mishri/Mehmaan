import type { Engine, Phase, Task } from './delivery-controller';

export type SimulatorPose = { joints: number[]; camera: string };
export type EngineState = { robot: Engine['robot']; orderId: string; task: Task; scene?: SimulatorPose };

export type SceneGeometry = {
  ngeom: number;
  geomType: Int32Array;
  geomSize: Float64Array;
  geomGroup: Int32Array;
  rgba: Float32Array;
};

export type DeliveryScope = { robotId: string; orderId: string; taskId: string; room: string };

export type SimulationFrame = {
  type: 'frame';
  robotId: string;
  delivery: Omit<DeliveryScope, 'robotId'> & { phase: Phase; collected: boolean } | null;
  xpos: Float64Array;
  xmat: Float64Array;
  robot: { x: number; y: number; yawDeg: number };
  camera: { name: string; pos?: number[]; mat?: number[]; fovy?: number };
};

export type SimulationEvent =
  | ({ type: 'static'; robotId: string } & SceneGeometry)
  | SimulationFrame
  | ({ type: 'state' } & EngineState)
  | { type: 'cmdError' | 'released'; robotId: string; orderId: string; taskId: string }
  | { type: 'error' };
