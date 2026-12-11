export const modules = {
  vaani: { label: 'VAANI', color: '#22d3ee', position: [-4, 2, 0], status: 'Guest operations' },
  maya: { label: 'MAYA', color: '#f472b6', position: [-4.5, -.9, 1], status: 'Reception operations' },
  worker: { label: 'Worker', color: '#7dd3fc', position: [-2.6, -2.7, 0], status: 'Service operations' },
  robotics: { label: 'Robotics', color: '#38bdf8', position: [3.6, -2.2, 1], status: 'Mission telemetry' },
  learning: { label: 'Learning', color: '#34d399', position: [4.4, .1, .6], status: 'Dataset, training and evaluation activity' },
  memory: { label: 'Memory', color: '#a78bfa', position: [3.5, 2.5, -.7], status: 'Scoped memory activity' },
  prediction: { label: 'Prediction', color: '#fbbf24', position: [0, 3.2, -1.9], status: 'Recorded model inference' },
  planning: { label: 'Planning', color: '#b8a3fb', position: [-1.4, 3.8, .6], status: 'Recorded PAL proposals and outcomes' },
  governance: { label: 'Governance', color: '#b8a3fb', position: [3.8, 3.6, -1.2], status: 'Recorded model and learning decisions' },
  simulation: { label: 'Digital Twin', color: '#9ee9de', position: [1, -3.4, -.9], status: 'Completed operational scenarios' },
} as const;
export type Module = keyof typeof modules;
export type Activity = {
  id: string; cursor: string; type: string; time: string; correlation: string; source: string;
  subsystem: Module; units: number; status: string; causation?: string; live?: boolean;
};
export function eventModules(event: Activity): Module[] {
  const related: Module[] = Object.hasOwn(modules, event.subsystem) ? [event.subsystem] : [];
  if (/^action\.(?:confirmation_requested|committed|failed)$/u.test(event.type)) related.push('planning');
  if (/^(?:model\.(?:approved|activated|rejected|rolled_back)|learning\.(?:paused|resumed))$/u.test(event.type)) related.push('governance');
  return related;
}
export type Health = { service: string; database: string; worker: string; lastHeartbeat: string | null;
  queue?: { pending: number; processing: number; failed: number }; training?: number; paused?: boolean | null };
export function coreStatus(health: Health) {
  if (health.worker === 'stale' || health.queue?.failed) return 'Degraded';
  if (health.training) return 'Training';
  if (health.paused) return 'Learning paused';
  if (health.queue?.pending || health.queue?.processing) return 'Collecting evidence';
  return 'Ready';
}
export type Summary = {
  total: number; models: number; queue: { status: string; count: number }[];
  experiences: { source: string; status: string; count: number }[];
  timeline: { minute: string; count: number }[]; subsystems: { subsystem: Module; count: number }[];
  vaani?: { type: string; count: number }[];
  agentActivity?: { agent: 'vaani' | 'maya' | 'worker'; type: string; count: number }[];
  operationalMemories?: number;
  activeStayMemory?: { records: number; consented: number; next_expiry: string | null } | null;
  lifecycle?: { status: string; count: number; updated: string }[];
};
export type Experience = { id: string; evidence: string; task: string; source: string; status: string;
  version: number; features: object; labels: object | null; outcome: object | null };
