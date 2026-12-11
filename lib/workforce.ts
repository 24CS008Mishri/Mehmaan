import { defaultNotificationLocale, type NotificationLocale } from './voice/notification-languages';
import type { Department } from './service-departments';
import type { WorkerAvailability } from './operations';
import type { WorkerRequest } from './worker-requests';

export const priorities = ['Low', 'Normal', 'High', 'Critical'] as const;
export type Priority = typeof priorities[number];
export const dutyStatuses = ['Pending', 'Assigned', 'In progress', 'Blocked', 'Completed', 'Cancelled'] as const;
export type Duty = {
  id: string; worker?: string; department: Department; date: string; title: string; description?: string;
  source: 'Personal' | 'Reception' | 'Routine' | 'Follow-up'; priority: Priority; status: typeof dutyStatuses[number];
  createdAt: string; updatedAt: string; dueAt?: string; remindAt?: string; startedAt?: string; completedAt?: string;
  assignedBy: string; template?: string; reference?: string; shift?: string;
  notes: { text: string; at: string; by: string }[]; subtasks: { title: string; done: boolean }[];
  events: { status: Duty['status']; at: string; by: string }[];
};
export type Template = { id: string; department: Department; title: string; description?: string; priority: Priority;
  enabled: boolean; days: number[]; dueTime?: string; subtasks: string[] };
export type Shift = { id: string; worker: string; department: Department; date: string; startedAt: string; endedAt?: string;
  breaks: { start: string; end?: string }[]; summary?: string; handover?: { note: string; references: string[]; acknowledgedAt?: string; acknowledgedBy?: string } };
export type Notice = { id: string; worker: string; category: 'Guest' | 'Robot' | 'Deadline' | 'Reception' | 'Routine' | 'Shift';
  priority: Priority; text: string; createdAt: string; target?: { tab: string; id: string };
  content?: { event: string; room?: string; robot?: string; items?: { itemId: string; name: string; quantity: number }[]; detail?: string; detailLocale?: NotificationLocale };
  presentation?: { title: string; text: string; locale: NotificationLocale };
  source?: string; condition?: string; deliveredAt?: string; announcedAt?: string; readAt?: string;
  acknowledgedAt?: string; resolvedAt?: string; archivedAt?: string; lease?: { client: string; until: number }; acknowledgement?: boolean };
export type Preferences = { enabled: boolean; muted: boolean; routine: boolean; volume: number; rate: number;
  language: NotificationLocale; voice: string; translatedText: boolean; languageConfigured: boolean; updatedAt?: string };
export const defaultPreferences: Preferences = { enabled: false, muted: false, routine: true, volume: 1, rate: 1, language: defaultNotificationLocale, voice: '', translatedText: true, languageConfigured: false };
export type Issue = { id: string; worker: string; text: string; priority: Priority; category: typeof issueCategories[number];
  createdAt: string; acknowledgedAt?: string; acknowledgedBy?: string; resolvedAt?: string };
export const issueCategories = ['Equipment failure', 'Item unavailable', 'Inventory shortage', 'Pickup station', 'Robot', 'Other'] as const;
export const delayReasons = ['Item unavailable', 'Preparation delay', 'Equipment failure', 'Robot unavailable', 'Robot navigation failure',
  'Pickup station blocked', 'Guest not available', 'Guest collection pending', 'Awaiting Reception', 'Other'] as const;
export type ServiceRecord = { id: string; order: string; worker: string; room: string; parent: string; assignedAt: string;
  acceptedAt?: string; preparingAt?: string; preparedAt?: string; readyAt?: string; dueAt: string; completedAt?: string;
  cancelledAt?: string; releasedAt?: string; breachedAt?: string; warnedAt?: string; stage: string;
  linesKey?: string; amendment?: number;
  milestones: Record<string, string>; delays: { reason: string; at: string; by: string }[] };
export type Workforce = { version: 1; initializedAt: string; duties: Record<string, Duty>; templates: Record<string, Template>;
  notices: Record<string, Notice>; shifts: Record<string, Shift>; preferences: Record<string, Preferences>;
  issues: Record<string, Issue>; service: Record<string, ServiceRecord>; commands: Record<string, string>;
  availability: { worker: string; at: string; value: WorkerAvailability }[] };

export const closedDuty = (task: Duty) => task.status === 'Completed' || task.status === 'Cancelled';
export const priorityRank = (priority: Priority) => priorities.indexOf(priority);
export const isOverdue = (task: Duty, now: number) => !closedDuty(task) && Boolean(task.dueAt && Date.parse(task.dueAt) <= now);
export function businessDate(now: number | string, zone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now));
  return ['year', 'month', 'day'].map(name => parts.find(part => part.type === name)?.value).join('-');
}
export function dateOffset(date: string, days: number) {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
}
export function localDeadline(date: string, time: string, zone: string) {
  const desired = Date.parse(date + 'T' + time + ':00Z');
  let guess = desired;
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(guess);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    guess += desired - Date.parse(`${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}:00Z`);
  }
  return new Date(guess).toISOString();
}

export function recommend(rows: WorkerRequest[], duties: Duty[], worker: string, availability: WorkerAvailability, now: number) {
  const choices: { title: string; reason: string; tab: string; id: string; rank: number; dueAt?: string; createdAt: string }[] = [];
  for (const row of rows) {
    const mine = row.claimedBy === worker;
    const service = row.type === 'order' ? row.service : undefined;
    const waiting = row.status === 'Waiting' && availability === 'AVAILABLE' && (!service || service.assignedTo === worker);
    const load = row.type === 'order' && Boolean(row.delivery?.binOpen && row.delivery.phase === 'COLLECTING' &&
      !row.delivery.loadConfirmed && !row.delivery.interrupted);
    if (!waiting && !(mine && (row.status === 'Claimed' || load))) continue;
    if (row.type === 'order' && (row.paymentPending || row.issue || row.delivery?.interrupted || (service?.readyAt && !load))) continue;
    const rank = row.type === 'service' && row.urgency === 'emergency' ? 0 : row.type === 'service' && row.urgency.toLowerCase() === 'high' ? 1 :
      service?.breachedAt ? 2 : service?.warnedAt ? 3 : load ? 4 : 5;
    const action = waiting ? 'Claim request' : load ? 'Confirm loading' : row.type === 'service' ? 'Resolve service ticket' :
      service?.preparedAt ? 'Confirm pickup handoff' : service?.preparingAt ? 'Finish preparation' : 'Prepare order';
    choices.push({ title: `${action} for Room ${row.room}`, reason: ['Emergency', 'High urgency', 'Service overdue',
      'Service deadline approaching', 'Robot ready to load', 'Guest request ready for action'][rank],
      tab: waiting ? 'queue' : 'prepare', id: row.id, rank, dueAt: service?.dueAt, createdAt: row.createdAt });
  }
  for (const task of duties) {
    if (closedDuty(task) || task.status === 'Blocked') continue;
    const overdue = isOverdue(task, now);
    const rank = task.priority === 'Critical' ? 1 : overdue || task.priority === 'High' ? 5 : task.source === 'Reception' ? 6 : 7;
    choices.push({ title: task.title, reason: overdue ? 'Duty overdue' : `${task.priority} priority · ${task.source}`,
      tab: 'day', id: task.id, rank, dueAt: task.dueAt, createdAt: task.createdAt });
  }
  return choices.sort((a, b) => a.rank - b.rank || (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999') ||
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
}
