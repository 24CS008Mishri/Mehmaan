import { chargeForOrder } from '../billing';
import { inventoryFor, lineTotal } from '../inventory';
import type { Order, StoreState, WorkerAvailability } from '../operations';
import { departments, pickupFor, serviceCategory, type Department } from '../service-departments';
import type { RecordState } from './database';
import type { WorkerRequest } from '../worker-requests';
import { workerAccounts } from './worker-accounts';

export function workerDepartment(worker: string): Department {
  const mapping = (process.env.PAL_WORKER_DEPARTMENTS ?? '').split(',').map(entry => entry.trim().split('='));
  const configured = mapping.find(([id]) => id === worker)?.[1];
  return configured === 'HOUSEKEEPING' || (!configured && worker === 'worker-2') ? 'HOUSEKEEPING' : 'FNB';
}

export function serviceWorkers(doc: RecordState, now = Date.now()) {
  const accounts = workerAccounts();
  const online = new Set(Object.values(doc.sessions).flatMap(session =>
    session.expiresAt > now && session.actor.role === 'worker' &&
      accounts.has(session.actor.workerId) && accounts.get(session.actor.workerId) === session.workerCredential ? [session.actor.workerId] : []));
  return [...accounts.keys()].sort().map(id => ({ id, department: workerDepartment(id),
    availability: online.has(id) ? doc.state.workerAvailability?.[id] ?? 'AVAILABLE' : 'OFFLINE' as const }));
}

export function taskStatus(order: Order) {
  const task = order.serviceTask!;
  if (order.phase === 'CANCELLED') return 'Cancelled';
  if (task.completedAt || order.collected) return 'Completed';
  if (order.ros?.stage === 'recovery' || order.assignment?.interrupted) return 'Recovery required';
  if (order.fulfillmentIssue) return 'Blocked';
  if (order.phase === 'ARRIVED') return 'Awaiting collection';
  if (order.phase === 'EN_ROUTE') return 'Out for delivery';
  if (order.ros?.stage === 'departing') return 'Loading confirmed';
  if (order.ros?.stage === 'load') return 'Ready to load';
  if (order.assignment) return 'Robot going to pickup';
  if (task.readyAt) return 'Waiting for robot';
  if (task.preparedAt) return 'Awaiting station handoff';
  if (task.preparingAt) return 'Preparing';
  if (task.acceptedAt) return 'Accepted';
  return task.assignedTo ? 'Assigned' : 'Queued';
}

function minutes(ms: number, fallback: number) {
  const scale = Number(process.env.PAL_SERVICE_SLA_SCALE ?? 1);
  return new Date(ms + fallback * 60_000 * (Number.isFinite(scale) && scale >= 0.01 && scale <= 100 ? scale : 1)).toISOString();
}

function slaOverrides(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(process.env.PAL_SERVICE_SLA_MINUTES ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return Object.fromEntries(
      Object.entries(parsed).filter(([, value]) => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1440));
  } catch { /* Keep the defaults when the configuration is malformed. */ }
  return {};
}

function split(parent: Order, state: StoreState, now: number): Order[] {
  const inventory = inventoryFor(state);
  const overrides = slaOverrides();
  const groups = new Map<Department, { lines: NonNullable<Order['lines']>; duration: number }>();
  for (const line of parent.lines ?? []) {
    const category = parent.serviceCategories?.[line.itemId] ?? serviceCategory(inventory.items[line.itemId]?.category ?? '');
    if (!category) continue;
    const group = groups.get(category.department) ?? { lines: [], duration: 0 };
    group.lines.push(line);
    group.duration = Math.max(group.duration, overrides[category.key] ?? category.minutes);
    groups.set(category.department, group);
  }
  return [...groups].map(([department, { lines, duration }]) => ({
    id: `${parent.id}-${department.toLowerCase()}`, room: parent.room, stayId: parent.stayId, stayRoom: parent.stayRoom,
    createdAt: new Date(now).toISOString(), total: lineTotal(lines) / 100, phase: 'QUEUED', eta: '—', lines,
    items: lines.flatMap(line => Array<string>(line.quantity).fill(line.itemId)),
    preferences: parent.preferences?.filter(({ itemId }) => lines.some(line => line.itemId === itemId)),
    serviceTask: { parentId: parent.id, department, acceptanceDueAt: minutes(now, overrides.acceptance ?? 1), dueAt: minutes(now, duration) },
  }));
}

export function reconcileService(doc: RecordState, now = Date.now()) {
  const state = doc.state;
  if (!state.serviceEnabled) return;
  const date = new Date(now).toISOString();
  const workers = serviceWorkers(doc, now);
  const availability = (id: string) => workers.find(worker => worker.id === id)?.availability ?? 'OFFLINE';
  const orders = [...state.orders];
  const escalations = [...state.escalations];
  const parents = new Map(orders.filter(order => order.serviceParent).map(order => [order.id, order]));
  const existing = new Set(orders.flatMap(order => order.serviceTask ? [order.serviceTask.parentId] : []));
  for (const parent of parents.values()) {
    const charge = chargeForOrder(state.billing, parent.id);
    if (!existing.has(parent.id) && parent.phase === 'QUEUED' && charge?.status !== 'choice' && charge?.status !== 'void') {
      orders.push(...split(parent, state, now));
    }
  }
  const assignments = new Map<string, number>();
  for (const order of orders) {
    const task = order.serviceTask;
    if (task?.assignedTo && !task.readyAt && order.phase === 'QUEUED' && availability(task.assignedTo) !== 'OFFLINE')
      assignments.set(task.assignedTo, (assignments.get(task.assignedTo) ?? 0) + 1);
  }
  const byParent = new Map<string, Order[]>();
  for (const [index, order] of orders.entries()) {
    if (!order.serviceTask) continue;
    const task = { ...order.serviceTask };
    const parent = parents.get(task.parentId);
    let next = order;
    if (parent?.phase === 'CANCELLED' && order.phase !== 'CANCELLED' && !order.assignment) next = { ...order, phase: 'CANCELLED' };
    if (order.collected) task.completedAt ??= date;
    if (next.phase !== 'CANCELLED' && !task.completedAt) {
      if (!task.acceptedAt && (!task.assignedTo || availability(task.assignedTo) === 'OFFLINE')) {
        const eligible = workers.filter(worker => worker.department === task.department && worker.availability === 'AVAILABLE').map(worker => worker.id);
        eligible.sort((a, b) => (assignments.get(a) ?? 0) - (assignments.get(b) ?? 0) || a.localeCompare(b));
        task.assignedTo = eligible[0];
        task.assignedAt = task.assignedTo ? date : undefined;
        if (task.assignedTo) assignments.set(task.assignedTo, (assignments.get(task.assignedTo) ?? 0) + 1);
      }
      const deadline = Date.parse(task.dueAt);
      if (now >= Date.parse(order.createdAt) + (deadline - Date.parse(order.createdAt)) * 0.8) task.warnedAt ??= date;
      if (now >= deadline) task.breachedAt ??= date;
      const alerts = [
        { type: 'acceptance', due: task.acceptanceDueAt, active: !task.acceptedAt && now >= Date.parse(task.acceptanceDueAt),
          reason: task.assignedTo ? 'Acceptance deadline exceeded' : 'Acceptance deadline exceeded with no available assignment' },
        { type: 'service', due: task.dueAt, active: task.breachedAt, reason: 'Service deadline exceeded' },
        { type: 'recovery', due: date, active: order.ros?.stage === 'recovery', reason: order.ros?.reason ?? 'Robot requires recovery' },
      ] as const;
      for (const alert of alerts) {
        const id = `${order.id}-${alert.type}`;
        if (!alert.active || escalations.some(row => row.id === id)) continue;
        const stage = taskStatus({ ...next, serviceTask: task });
        const pickup = pickupFor(order.room, task.department);
        const message = `${alert.reason} · ${task.department} · ${task.assignedTo ?? 'Unassigned'} · ${stage} · ${order.id}`;
        escalations.push({ id, stayId: order.stayId, room: order.room, createdAt: date,
          originalText: message, englishTranslation: message, urgency: 'High', status: 'Open', serviceDeadline: true,
          serviceAlert: { parentId: task.parentId, taskId: order.id, department: task.department, worker: task.assignedTo,
            robot: pickup?.robot, pickup: pickup?.id, type: alert.type, deadline: alert.due, stage } });
      }
    } else if (task.completedAt && Date.parse(task.completedAt) > Date.parse(task.dueAt)) {
      task.breachedAt ??= task.completedAt;
    }
    if (JSON.stringify(task) !== JSON.stringify(order.serviceTask)) next = { ...next, serviceTask: task };
    orders[index] = next;
    const children = byParent.get(task.parentId) ?? [];
    children.push(next);
    byParent.set(task.parentId, children);
  }
  for (const [index, parent] of orders.entries()) {
    const children = byParent.get(parent.id);
    if (!parent.serviceParent || !children?.length || parent.phase === 'CANCELLED') continue;
    const serviceProgress = children.map(order => ({ id: order.id, department: order.serviceTask!.department,
      status: taskStatus(order), delayed: Boolean(order.serviceTask!.breachedAt) }));
    const collected = children.every(order => Boolean(order.serviceTask!.completedAt));
    const phase = collected ? 'DONE' : 'QUEUED';
    const loaded = children.some(order => order.assignment || order.loaded || order.collected);
    if (JSON.stringify(serviceProgress) !== JSON.stringify(parent.serviceProgress) || parent.loaded !== loaded ||
        parent.collected !== collected || parent.phase !== phase)
      orders[index] = { ...parent, serviceProgress, collected, phase, loaded };
  }
  if (orders.length !== state.orders.length || escalations.length !== state.escalations.length ||
      orders.some((order, index) => order !== state.orders[index])) {
    doc.state = { ...state, orders, escalations };
    doc.revision++;
  }
}

export const serviceActions = ['claim', 'prepare', 'prepared', 'handoff'] as const;
export type ServiceAction = typeof serviceActions[number];
export function advanceServiceTask(state: StoreState, worker: string, id: string, action: ServiceAction, now = new Date().toISOString()) {
  const order = state.orders.find(row => row.id === id);
  const task = order?.serviceTask;
  if (!order || !task || task.department !== workerDepartment(worker) || order.phase !== 'QUEUED' || order.fulfillmentIssue ||
      order.assignment || state.workerAvailability?.[worker] === 'OFFLINE' || task.assignedTo !== worker) return state;
  if (action === 'claim') {
    if (task.acceptedAt || state.workerAvailability?.[worker] === 'BUSY' || state.orders.some(row =>
      row !== order && row.claimedBy === worker && row.serviceTask?.acceptedAt && !row.serviceTask.readyAt && row.phase === 'QUEUED')) return state;
  } else if (order.claimedBy !== worker || !task.acceptedAt) return state;
  if (action === 'prepare' && task.preparingAt ||
      action === 'prepared' && (!task.preparingAt || task.preparedAt) ||
      action === 'handoff' && (!task.preparedAt || task.readyAt || !pickupFor(order.room, task.department))) return state;
  const stamp = { claim: 'acceptedAt', prepare: 'preparingAt', prepared: 'preparedAt', handoff: 'readyAt' } as const;
  return { ...state, orders: state.orders.map(row => row === order
    ? { ...row, claimedBy: worker, serviceTask: { ...task, [stamp[action]]: now } } : row) };
}

export function serviceSummary(state: StoreState) {
  return Object.entries(departments).map(([department, info]) => {
    const tasks = state.orders.filter(order => order.serviceTask?.department === department);
    const completed = tasks.filter(order => order.serviceTask?.completedAt);
    const duration = completed.reduce((sum, order) => sum + Date.parse(order.serviceTask!.completedAt!) - Date.parse(order.createdAt), 0);
    return { department, name: info.name, requests: tasks.length, completed: completed.length,
      breached: tasks.filter(order => order.serviceTask?.breachedAt).length,
      averageMinutes: completed.length ? duration / completed.length / 60_000 : undefined };
  });
}

export function setWorkerAvailability(state: StoreState, worker: string, availability: WorkerAvailability): StoreState {
  if ((state.workerAvailability?.[worker] ?? 'AVAILABLE') === availability) return state;
  return { ...state, workerAvailability: { ...state.workerAvailability, [worker]: availability } };
}

export function receptionServiceAction(doc: RecordState, id: string, actor: string, worker?: string, now = new Date().toISOString()) {
  const { state } = doc;
  if (worker) {
    const order = state.orders.find(row => row.id === id);
    const task = order?.serviceTask;
    const eligible = serviceWorkers(doc).find(row => row.id === worker && row.department === task?.department && row.availability !== 'OFFLINE');
    if (!order || !task || !eligible || task.acceptedAt || order.phase !== 'QUEUED' || task.assignedTo === worker) return false;
    doc.state = { ...state, orders: state.orders.map(row => row === order ?
      { ...order, serviceTask: { ...task, assignedTo: worker, assignedAt: now } } : row) };
  } else {
    const escalation = state.escalations.find(row => row.id === id && row.serviceDeadline);
    if (!escalation || escalation.status !== 'Open') return false;
    doc.state = { ...state, escalations: state.escalations.map(row => row === escalation ?
      { ...row, status: 'Acknowledged', acknowledged: { by: actor, at: now } } : row) };
  }
  doc.revision++;
  return true;
}

export function workerMayViewOrder(order: Order, worker: string) {
  if (order.serviceParent) return false;
  const task = order.serviceTask;
  return !task || task.department === workerDepartment(worker) &&
    (!task.assignedTo || task.assignedTo === worker);
}

export function serviceVoiceCommand(text: string, rows: WorkerRequest[], catalog: ReturnType<typeof inventoryFor>) {
  const clean = text.toLowerCase().trim();
  const availability = /^(?:please )?set (?:my )?(?:status|availability) to (available|busy|offline)[.!]?$/u.exec(clean)?.[1];
  if (availability) return { availability: availability.toUpperCase() as WorkerAvailability };
  const query = /\?|^(?:is|are|when|has|have|can|could|should|did|will|tell me)\b|\b(?:not|never|dont|don't|if|unless)\b/u.test(clean);
  let action: ServiceAction | 'load' | undefined;
  if (!query) {
    if (/^(?:please )?confirm (?:the )?(?:bin |robot )?load(?:ing)?\b/u.test(clean)) action = 'load';
    else if (/^(?:please )?confirm (?:the )?handoff\b|^(?:the )?items\b.*\b(?:have reached|are at) (?:the )?(?:loading|pickup) station\b/u.test(clean)) action = 'handoff';
    else if (/^(?:the )?(?:order|request|task)\b.*\bis ready\b|^(?:preparation complete|finished preparing)\b/u.test(clean)) action = 'prepared';
    else if (/^(?:please )?start prepar(?:e|ing|ation)\b/u.test(clean)) action = 'prepare';
    else if (/^(?:please )?accept\b/u.test(clean)) action = 'claim';
  }
  const stationQuery = /\b(?:where should i load|which robot|has the robot arrived|have the items reached)\b/u.test(clean);
  if (!action && !stationQuery) return;
  const room = /\broom\s+(\d{3})\b/u.exec(clean)?.[1];
  const words = new Set(clean.match(/[a-z]+/gu) ?? []);
  const mentioned = Object.values(catalog.items).filter(item => {
    const name = item.englishName.toLowerCase();
    return clean.includes(name) || words.has(name + 's');
  }).map(item => item.id);
  const candidates = rows.filter((row): row is Extract<WorkerRequest, { type: 'order' }> =>
    row.type === 'order' && Boolean(row.service) && row.status !== 'Completed' && row.status !== 'Cancelled' && (!room || row.room === room));
  return { action, candidates, mentioned, next: !room && /\bnext\b/u.test(clean) } as const;
}

export function receptionServiceReply(doc: RecordState, text: string) {
  const clean = text.toLowerCase();
  if (/\b(?:worker availability|which workers (?:are )?(?:available|online)|workers? (?:online|offline))\b/u.test(clean)) {
    return serviceWorkers(doc).map(worker => `${worker.id} in ${departments[worker.department].name} is ${worker.availability.toLowerCase()}.`).join(' ') ||
      'There are no configured workers.';
  }
  const delayed = /\b(?:overdue|delayed|escalated|sla breaches)\b/u.test(clean);
  const departmentsRequested = /\b(?:department queues?|service analytics|service summary|housekeeping queue|(?:food|fnb) queue)\b/u.test(clean);
  if (!delayed && !departmentsRequested) return;
  const room = /\broom\s+(\d{3})\b/u.exec(clean)?.[1];
  const department = /\bhousekeeping\b/u.test(clean) ? 'HOUSEKEEPING' : /\b(?:fnb|food)\b/u.test(clean) ? 'FNB' : undefined;
  const tasks = doc.state.orders.filter(order => order.serviceTask && (!room || room === order.room) && (!department || department === order.serviceTask.department));
  if (delayed) {
    const overdue = tasks.filter(order => order.serviceTask?.breachedAt && !order.serviceTask.completedAt && order.phase !== 'CANCELLED');
    return overdue.slice(0, 5).map(order => `Room ${order.room}, ${departments[order.serviceTask!.department].name}, ${taskStatus(order).toLowerCase()}.`).join(' ') ||
      'There are no overdue service tasks in that view.';
  }
  return Object.entries(departments).filter(([id]) => !department || department === id).map(([id, info]) => {
    const rows = tasks.filter(order => order.serviceTask?.department === id && order.phase !== 'CANCELLED');
    const completed = rows.filter(order => order.serviceTask?.completedAt).length;
    return `${info.name} has ${rows.length - completed} active and ${completed} completed tasks.`;
  }).join(' ');
}
