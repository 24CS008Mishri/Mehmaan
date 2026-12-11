// Shared dashboard contract. Physical commands are submitted by the server only.
export const room = '102';
export const robotId = 'robot_1';
export type Stage = 'dispatch' | 'loading' | 'load' | 'departing' | 'outbound' |
  'collection' | 'securing' | 'returning' | 'docked' | 'recovery';
export type Delivery = {
  pickup?: 'loading' | 'housekeeping';
  destination?: string; mission: string; command: string; boot: string; previous: string; startIssued?: boolean;
  retryCount?: number; retrySerial?: number; retryAfter?: number;
  stage: Stage; requestedLoad?: string; requestedCollection?: string; collectedAt?: number; arrivedAt?: number; reason?: string;
};
export type Connection = 'ready' | 'busy' | 'offline' | 'unverified';
