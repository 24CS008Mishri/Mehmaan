// Delivery states and commands retained for saved orders and the voice interface.
export type Phase = 'QUEUED' | 'COLLECTING' | 'EN_ROUTE' | 'ARRIVED' | 'RETURNING' | 'RECALLED' | 'PARKING' | 'DONE' | 'AT_DESK';

export type Cmd =
  | { cmd: 'dispatch'; task_id: string; room: string; items?: string[]; priority?: string; require_handover?: boolean }
  | { cmd: 'amend'; task_id: string; add?: string[]; remove?: string[]; new_room?: string }
  | { cmd: 'recall'; task_id: string; reason?: string }
  | { cmd: 'complete'; task_id: string }
  | { cmd: 'announce'; task_id: string };
