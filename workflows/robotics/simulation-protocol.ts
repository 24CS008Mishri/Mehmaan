import type { Phase } from './delivery-controller';

export type SimulatorPose = { joints: number[]; camera: string };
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
