import { randomUUID } from 'node:crypto';
import type { RecordState } from './database';
import type { Actor } from './contracts';
import { serviceWorkers, setWorkerAvailability, taskStatus, workerDepartment } from './service-orchestration';
import { workerAccounts } from './worker-accounts';
import { activeStay, workerRequests } from '../worker-requests';
import { departments, type Department } from '../service-departments';
import { businessDate, closedDuty, dateOffset, defaultPreferences, isOverdue, localDeadline, recommend,
  type Notice, type Preferences, type ServiceRecord, type Workforce } from '../workforce';
import type { WorkforceCommand } from './workforce-validation';
import { hotelEnabled } from '../../ROS2 Simulation/phase2/server';

const defaults = {
  FNB: ['Check food inventory', 'Check beverage stock', 'Check item expiry dates', 'Check kitchen equipment readiness',
    'Clean preparation counter', 'Restock cups', 'Restock utensils', 'Restock packaging materials',
    'Verify Food & Beverage pickup stations', 'Report unavailable menu items', 'Review pending food orders',
    'Complete end-of-shift inventory check', 'Complete end-of-shift cleaning checklist'],
  HOUSEKEEPING: ['Check towel inventory', 'Check bedding inventory', 'Check pillow inventory', 'Check blanket inventory',
    'Restock toiletries', 'Organize guest amenities counter', 'Check available toothbrushes', 'Inspect amenities for damage',
    'Verify housekeeping pickup stations', 'Report unavailable amenities', 'Review pending housekeeping requests',
    'Complete end-of-shift inventory check', 'Complete end-of-shift amenities checklist'],
};

export function hotelZone() {
  const zone = process.env.PAL_HOTEL_TIMEZONE || 'Asia/Kolkata';
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone; }
  catch { return 'Asia/Kolkata'; }
}

function initialize(at: string): Workforce {
  const templates: Workforce['templates'] = {};
  for (const department of Object.keys(defaults) as Department[]) {
    defaults[department].forEach((title, index) => {
      const id = department + ':' + index;
      templates[id] = { id, title, department, enabled: true, priority: 'Normal', days: [0, 1, 2, 3, 4, 5, 6], subtasks: [] };
    });
  }
  return { version: 1, initializedAt: at, templates, duties: {}, notices: {}, shifts: {}, preferences: {}, issues: {},
    service: {}, commands: {}, availability: [] };
}

function notice(db: Workforce, at: string, worker: string, key: string, details: Omit<Notice, 'worker' | 'id' | 'createdAt'>) {
  const id = worker + ':' + key;
  db.notices[id] ??= { id, worker, createdAt: at, ...details };
}

function activeShift(db: Workforce, worker: string) {
  return Object.values(db.shifts).find(shift => shift.worker === worker && !shift.endedAt);
}

export function shiftAvailabilityLocked(doc: RecordState, worker: string) {
  if (!doc.workforce) return false;
  const shift = activeShift(doc.workforce, worker);
  if (!shift) return Object.values(doc.workforce.shifts).some(row => row.worker === worker);
  return shift.breaks.some(row => !row.end);
}

function workerDuties(db: Workforce, worker: string, department: Department) {
  return Object.values(db.duties).filter(task => task.worker === worker || (!task.worker && task.department === department));
}

function generateDuties(db: Workforce, worker: string, department: Department, date: string, at: string) {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  for (const template of Object.values(db.templates)) {
    if (template.department !== department || !template.enabled || !template.days.includes(weekday)) continue;
    const id = `routine:${worker}:${template.id}:${date}`;
    db.duties[id] ??= {
      id, worker, department, date, title: template.title, description: template.description, source: 'Routine',
      template: template.id, priority: template.priority, status: 'Assigned', createdAt: at, updatedAt: at,
      dueAt: template.dueTime ? localDeadline(date, template.dueTime, hotelZone()) : undefined,
      assignedBy: 'Checklist', shift: activeShift(db, worker)?.id, notes: [],
      subtasks: template.subtasks.map(title => ({ title, done: false })), events: [{ status: 'Assigned', at, by: 'Checklist' }],
    };
  }
}

export function reconcileWorkforce(doc: RecordState, now = Date.now()) {
  const at = new Date(now).toISOString();
  const db = doc.workforce ??= initialize(at);
  const date = businessDate(now, hotelZone());
  const cooldown = Math.max(1, Number(process.env.PAL_WORKFORCE_REMINDER_MINUTES) || 15) * 60_000;
  const activeConditions = new Set<string>();
  const latestReminders = new Map<string, string>();
  const remind = (worker: string, condition: string, since: string, details: Omit<Notice, 'worker' | 'id' | 'createdAt' | 'condition'>) => {
    activeConditions.add(worker + ':' + condition);
    const occurrence = Math.max(0, Math.floor((now - Date.parse(since)) / cooldown));
    const key = condition + ':' + occurrence;
    notice(db, at, worker, key, { ...details, condition });
    latestReminders.set(worker + ':' + condition, worker + ':' + key);
  };

  const workers = serviceWorkers(doc, now);
  for (const worker of workers) {
    const last = db.availability.findLast(entry => entry.worker === worker.id);
    if (last?.value !== worker.availability) db.availability.push({ worker: worker.id, at, value: worker.availability });
    if (activeShift(db, worker.id)) generateDuties(db, worker.id, worker.department, date, at);
  }
  const orders = new Map(doc.state.orders.map(order => [order.id, order]));
  for (const record of Object.values(db.service)) {
    const task = orders.get(record.order)?.serviceTask;
    if (!record.releasedAt && (task?.assignedTo !== record.worker || task?.assignedAt !== record.assignedAt))
      record.releasedAt = at;
  }
  for (const order of orders.values()) {
    const task = order.serviceTask;
    const worker = task?.assignedTo;
    if (!task || !worker || !task.assignedAt || !workerAccounts().has(worker) || workerDepartment(worker) !== task.department) continue;
    const id = `${order.id}:${worker}:${task.assignedAt}`;
    const stage = taskStatus(order);
    const record: ServiceRecord = db.service[id] ??= { id, order: order.id, worker, room: order.room, parent: task.parentId,
      assignedAt: task.assignedAt, dueAt: task.dueAt, stage, milestones: {}, delays: [] };
    Object.assign(record, { acceptedAt: task.acceptedAt, preparingAt: task.preparingAt, preparedAt: task.preparedAt,
      readyAt: task.readyAt, completedAt: task.completedAt, breachedAt: task.breachedAt, warnedAt: task.warnedAt, stage });
    if (order.phase === 'CANCELLED') record.cancelledAt ??= at;
    const target = { tab: task.acceptedAt ? 'prepare' : 'queue', id: order.id };
    const active = !record.completedAt && !record.cancelledAt;
    const room = 'Room ' + order.room;
    const robot = order.assignment?.robotId.replace('robot_', 'Robot ');
    const mission = order.assignment?.id;
    const mark = (name: string, value?: string) => { record.milestones[name] ??= value ?? at; };
    if (mission) {
      mark('robotAssigned');
      if (order.assignment?.binOpen && order.assignment.phase === 'COLLECTING') mark('pickupArrival');
      if (order.assignment?.loadConfirmed) mark('loadingConfirmed');
      if (order.phase === 'EN_ROUTE' || order.phase === 'ARRIVED') mark('departed');
      if (order.phase === 'ARRIVED') mark('roomArrival', order.ros?.arrivedAt ? new Date(order.ros.arrivedAt).toISOString() : undefined);
      if (order.assignment?.interrupted || order.ros?.stage === 'recovery') mark('interrupted');
    }
    if (record.completedAt) mark('collected', record.completedAt);
    const content = (event: string, extra?: Partial<Notice['content']>) => ({ event, room: order.room, ...extra });
    const event = (name: string, text: string, category: Notice['category'], priority: Notice['priority'], tab = target.tab,
      extra?: Partial<Notice['content']>) => notice(db, at, worker, id + ':' + name, { category, priority, text,
        content: content(name.split(':').at(-1)!, extra), source: order.id, target: { id: order.id, tab } });
    const linesKey = JSON.stringify(order.lines?.map(({ itemId, quantity }) => [itemId, quantity]) ?? order.items);
    if (active && record.linesKey !== undefined && record.linesKey !== linesKey) {
      record.amendment = (record.amendment ?? 0) + 1;
      event(record.amendment + ':modified', 'Order updated for ' + room + '. Review the current items.', 'Guest', 'High', target.tab,
        { items: order.lines });
    }
    record.linesKey = linesKey;
    if (record.cancelledAt) event('cancelled', 'Order cancelled for ' + room + '.', 'Guest', 'High', 'completed');
    if (task.acceptedAt && task.acceptedAt >= db.initializedAt)
      event('accepted', 'Task accepted for ' + room + '.', 'Guest', 'Normal', 'prepare');
    if (active && !task.acceptedAt) {
      const items = order.lines?.map(line => `${line.quantity} × ${line.name}`).join(', ');
      const reassigned = Object.values(db.service).some(previous => previous.order === order.id && previous.id !== id && previous.releasedAt);
      event(reassigned ? 'reassigned' : 'assignment', `New ${departments[task.department].name} request from ${room}${items ? ': ' + items : ''}. Assigned to you and awaiting acceptance.`, 'Guest', 'Normal', target.tab, { items: order.lines });
      if (now >= Date.parse(task.acceptanceDueAt))
        remind(worker, id + ':acceptance', task.acceptanceDueAt, { category: 'Deadline', priority: 'High',
          source: order.id, target, content: content('acceptance'), text: `${room} has missed its acceptance target.` });
    }
    if (active && (task.breachedAt || task.warnedAt)) {
      const overdue = Boolean(task.breachedAt);
      remind(worker, id + (overdue ? ':overdue' : ':warning'), task.breachedAt ?? task.warnedAt!, { category: 'Deadline',
        priority: overdue ? 'High' : 'Normal', source: order.id, target, content: content(overdue ? 'overdue' : 'warning'),
        text: overdue ? `${room}'s service request is overdue.` : `${room}'s service deadline is approaching.` });
    }
    if (active && robot && mission) {
      if (stage === 'Robot going to pickup') event(mission + ':pickup', `${robot} is assigned and approaching the pickup station for ${room}.`, 'Robot', 'Normal', target.tab, { robot: order.assignment?.robotId });
      if (stage === 'Ready to load') event(mission + ':ready', `${robot} is ready to load for ${room}.`, 'Robot', 'High', target.tab, { robot: order.assignment?.robotId });
      if (order.assignment?.loadConfirmed) event(mission + ':loaded', `Loading confirmed for ${room}. ${robot} is handling the delivery.`, 'Robot', 'Normal', target.tab, { robot: order.assignment?.robotId });
      if (order.phase === 'ARRIVED') event(mission + ':arrived', robot + ' arrived at ' + room + '.', 'Robot', 'Normal', 'fleet', { robot: order.assignment?.robotId });
      if (stage === 'Recovery required') event(mission + ':recovery', `${robot}'s delivery for ${room} was interrupted.`, 'Robot', 'High', 'fleet', { robot: order.assignment?.robotId });
    }
    if (record.completedAt && record.completedAt >= db.initializedAt)
      event('collected', `${room} has collected its ${departments[task.department].name} delivery.`, 'Robot', 'Low', 'completed');
  }
  for (const record of Object.values(db.service)) {
    if (record.releasedAt === at) notice(db, at, record.worker, record.id + ':released',
      { category: 'Guest', priority: 'Normal', content: { event: 'released', room: record.room }, text: `The request for Room ${record.room} was returned to the department queue.` });
  }

  const eligible = workers.filter(worker => worker.availability === 'AVAILABLE');
  for (const ticket of doc.state.escalations) {
    const urgency = ticket.urgency.toLowerCase();
    if (!ticket.id || ticket.serviceDeadline || ticket.status === 'Resolved' || ticket.access?.mode === 'awaiting-guest' ||
        !activeStay(doc.state, ticket.room, ticket.stayId)) continue;
    const worker = ticket.claimedBy ?? eligible[0]?.id;
    if (worker && workerAccounts().has(worker)) {
      const condition = ticket.id + ':service-ticket';
      activeConditions.add(worker + ':' + condition);
      notice(db, at, worker, condition, { category: 'Guest', priority: urgency === 'emergency' ? 'Critical' : urgency === 'high' ? 'High' : 'Normal',
        condition, content: { event: urgency === 'emergency' ? 'emergency' : urgency === 'high' ? 'urgent' : 'ticket', room: ticket.room },
        text: `${urgency === 'emergency' ? 'Emergency' : urgency === 'high' ? 'High-priority' : 'New'} service ticket for Room ${ticket.room}.`,
        target: { tab: ticket.claimedBy ? 'prepare' : 'queue', id: ticket.id }, source: ticket.id });
    }
  }
  for (const task of Object.values(db.duties)) {
    if (closedDuty(task) || !task.worker) continue;
    const target = { tab: 'day', id: task.id };
    if (task.remindAt && now >= Date.parse(task.remindAt)) {
      const condition = task.id + ':reminder:' + task.remindAt;
      activeConditions.add(task.worker + ':' + condition);
      notice(db, at, task.worker, condition, { category: 'Routine', priority: task.priority, text: 'Reminder. ' + task.title,
        condition, target, source: task.id, content: { event: 'reminder', detail: task.title } });
    }
    if (task.dueAt && now >= Date.parse(task.dueAt) - 10 * 60_000) {
      const overdue = isOverdue(task, now);
      remind(task.worker, task.id + (overdue ? ':overdue' : ':due'), overdue ? task.dueAt :
        new Date(Date.parse(task.dueAt) - 10 * 60_000).toISOString(), { category: 'Routine', priority: overdue ? 'High' : 'Low',
        content: { event: overdue ? 'dutyOverdue' : 'dutyDue', detail: task.title }, text: `${task.title} is ${overdue ? 'overdue' : 'due shortly'}.`, target, source: task.id });
    }
  }
  for (const entry of Object.values(db.notices)) {
    if (entry.condition) {
      const condition = entry.worker + ':' + entry.condition;
      const latest = latestReminders.get(condition);
      if (!activeConditions.has(condition) || latest && latest !== entry.id) entry.resolvedAt ??= at;
    }
    const order = entry.source && orders.get(entry.source);
    if (order && order.serviceTask && entry.category === 'Guest' &&
      (order.serviceTask.assignedTo !== entry.worker ||
        ['assignment', 'reassigned'].includes(entry.content?.event ?? entry.id.split(':').at(-1)!) &&
          (order.serviceTask.acceptedAt || order.phase === 'CANCELLED'))) entry.resolvedAt ??= at;
    if (order && entry.category === 'Robot') {
      const stage = taskStatus(order);
      if (entry.id.endsWith(':pickup') && stage !== 'Robot going to pickup' ||
          entry.id.endsWith(':ready') && stage !== 'Ready to load' ||
          entry.id.endsWith(':recovery') && stage !== 'Recovery required') entry.resolvedAt ??= at;
    }
    const duty = entry.source && db.duties[entry.source];
    if (duty && closedDuty(duty)) entry.resolvedAt ??= at;
  }
  for (const alert of doc.state.escalations) {
    if (!alert.serviceAlert || alert.status === 'Resolved') continue;
    const order = orders.get(alert.serviceAlert.taskId);
    if (order && (order.phase === 'CANCELLED' || order.serviceTask?.completedAt ||
      alert.serviceAlert.type === 'acceptance' && order.serviceTask?.acceptedAt ||
      alert.serviceAlert.type === 'recovery' && taskStatus(order) !== 'Recovery required')) alert.status = 'Resolved';
  }
}

export function visibleWorkerNotices(doc: RecordState, worker: string) {
  const department = workerDepartment(worker);
  const orders = new Map(doc.state.orders.map(order => [order.id, order]));
  return Object.values(doc.workforce?.notices ?? {}).filter(entry => {
    if (entry.worker !== worker) return false;
    const task = entry.source ? orders.get(entry.source)?.serviceTask : undefined;
    return !task || task.department === department;
  });
}

export function notificationPreferences(doc: RecordState, worker: string): Preferences {
  const stored = doc.workforce?.preferences[worker];
  return { ...defaultPreferences, ...stored, languageConfigured: stored?.languageConfigured ??
    Boolean(stored?.language && stored.language !== defaultPreferences.language) };
}

export function workerSnapshot(doc: RecordState, worker: string, now = Date.now()) {
  const db = doc.workforce ?? initialize(new Date(now).toISOString());
  const zone = hotelZone();
  const date = businessDate(now, zone);
  const department = workerDepartment(worker);
  const requests = workerRequests(doc.state, workerAccounts(), hotelEnabled(), worker);
  const duties = workerDuties(db, worker, department).filter(task => !closedDuty(task) || task.date === date ||
    task.completedAt && businessDate(task.completedAt, zone) === date);
  const shift = activeShift(db, worker);
  const availability = doc.state.workerAvailability?.[worker] ?? 'AVAILABLE';
  const notices = visibleWorkerNotices(doc, worker);
  const issues = Object.values(db.issues).filter(row => row.worker === worker);
  return { worker, department, date, zone, availability, shift, duties, notices, requests, issues, availabilityLocked: shiftAvailabilityLocked(doc, worker),
    preferences: notificationPreferences(doc, worker),
    next: recommend(requests, duties.filter(task => task.worker === worker || availability === 'AVAILABLE'), worker, availability, now) };
}

function summary(doc: RecordState, worker: string, startedAt: string, now: number) {
  const view = workerSnapshot(doc, worker, now);
  const assigned = Object.values(doc.workforce!.service).filter(row => row.worker === worker && row.assignedAt >= startedAt);
  const active = view.requests.filter(row => (row.claimedBy === worker || row.type === 'order' && row.service?.assignedTo === worker) &&
    !['Completed', 'Cancelled'].includes(row.status));
  const duties = view.duties.filter(row => row.worker === worker && !closedDuty(row));
  const completed = Object.values(doc.workforce!.duties).filter(row => row.worker === worker && row.completedAt && row.completedAt >= startedAt);
  const breaks = view.shift?.breaks.reduce((sum, entry) => sum + (entry.end ? Date.parse(entry.end) : now) - Date.parse(entry.start), 0) ?? 0;
  return { active, duties, text: `${assigned.length} guest assignments, ${assigned.filter(row => row.acceptedAt).length} accepted, ` +
    `${assigned.filter(row => row.completedAt).length} collected, ${active.length} unresolved, ` +
    `${active.filter(row => row.type === 'order' && row.service?.breachedAt).length} overdue, ` +
    `${active.filter(row => row.type === 'order' && row.delivery).length} active deliveries, ` +
    `${completed.length} duties completed, ${duties.length} duties unfinished, ` +
    `${view.notices.filter(row => row.category === 'Reception' && !row.acknowledgedAt && !row.readAt).length} unread Reception instructions, ` +
    `${Math.floor((now - Date.parse(startedAt)) / 60_000)} shift minutes, ${Math.floor(breaks / 60_000)} break minutes.` };
}

export function receptionSnapshot(doc: RecordState, now = Date.now()) {
  const db = doc.workforce ?? initialize(new Date(now).toISOString());
  const zone = hotelZone();
  return { zone, date: businessDate(now, zone), workers: serviceWorkers(doc, now).map(worker => ({ ...worker, view: workerSnapshot(doc, worker.id, now) })),
    templates: Object.values(db.templates), issues: Object.values(db.issues), shifts: Object.values(db.shifts).reverse(),
    duties: Object.values(db.duties), notices: Object.values(db.notices).filter(row => row.category === 'Reception'),
    escalations: doc.state.escalations.filter(row => row.serviceDeadline), service: Object.values(db.service) };
}

export function history(doc: RecordState, worker: string, from: string, to: string, page: number) {
  const db = doc.workforce ?? initialize(new Date().toISOString());
  const zone = hotelZone();
  const inRange = (value?: string) => {
    if (!value) return false;
    const date = businessDate(value, zone);
    return date >= from && date <= to;
  };
  const duties = Object.values(db.duties).filter(row => row.worker === worker &&
    (row.date >= from && row.date <= to || inRange(row.completedAt)));
  const shifts = Object.values(db.shifts).filter(row => row.worker === worker && row.date >= from && row.date <= to);
  const service = Object.values(db.service).filter(row => row.worker === worker &&
    (inRange(row.assignedAt) || inRange(row.completedAt) || inRange(row.cancelledAt)));
  const notices = visibleWorkerNotices(doc, worker).filter(row => inRange(row.createdAt));
  const tickets = doc.state.escalations.filter(row => !row.serviceDeadline && row.resolution?.resolvedBy === worker &&
    inRange(row.resolution.resolvedAt));
  const escalations = doc.state.escalations.filter(row => row.serviceAlert?.worker === worker && inRange(row.createdAt));
  const events = [
    ...duties.map(row => ({ at: row.completedAt ?? row.updatedAt, kind: row.source, text: `${row.title} · ${row.status}` })),
    ...shifts.map(row => ({ at: row.startedAt, kind: 'Shift', text: [row.summary ?? 'Active shift', row.endedAt && `Ended ${row.endedAt}`,
      ...row.breaks.map(entry => `Break ${entry.start} – ${entry.end ?? 'ongoing'}`), row.handover?.note].filter(Boolean).join(' · ') })),
    ...service.map(row => ({ at: row.completedAt ?? row.cancelledAt ?? row.assignedAt, kind: 'Guest', text: `Room ${row.room} · ${row.stage}` })),
    ...tickets.map(row => ({ at: row.resolution!.resolvedAt, kind: 'Service ticket', text: `Room ${row.room} · ${row.resolution!.note}` })),
    ...escalations.map(row => ({ at: row.createdAt, kind: 'Escalation', text: `Room ${row.room} · ${row.englishTranslation} · ${row.status}` })),
    ...notices.map(row => ({ at: row.createdAt, kind: row.category, text: row.text })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const elapsed = (start?: string, end?: string) => start && end && Date.parse(end) >= Date.parse(start) ?
    (Date.parse(end) - Date.parse(start)) / 60_000 : undefined;
  const mean = (values: (number | undefined)[]) => {
    const measured = values.filter((value): value is number => value !== undefined);
    return measured.length ? measured.reduce((total, value) => total + value, 0) / measured.length : null;
  };
  const completed = service.filter(row => inRange(row.completedAt));
  const assigned = service.filter(row => inRange(row.assignedAt));
  const routine = duties.filter(row => row.source === 'Routine' && row.status !== 'Cancelled' && row.date >= from && row.date <= to);
  const routineCompleted = routine.filter(row => row.status === 'Completed').length;
  const availability = db.availability.filter(row => row.worker === worker);
  const start = Date.parse(localDeadline(from, '00:00', zone));
  const end = Math.min(Date.now(), Date.parse(localDeadline(dateOffset(to, 1), '00:00', zone)));
  const duration = (value: string) => availability.reduce((total, row, index) => total + (row.value === value ?
    Math.max(0, Math.min(end, Date.parse(availability[index + 1]?.at ?? new Date().toISOString())) - Math.max(start, Date.parse(row.at))) / 60_000 : 0), 0);
  const onTime = completed.filter(row => row.completedAt! <= row.dueAt).length;
  const days = new Map<string, { assigned: number; collected: number; onTime: number; routine: number; routineDone: number }>();
  const dayStats = (day: string) => {
    const existing = days.get(day);
    if (existing) return existing;
    const value = { assigned: 0, collected: 0, onTime: 0, routine: 0, routineDone: 0 };
    days.set(day, value);
    return value;
  };
  for (const row of assigned) dayStats(businessDate(row.assignedAt, zone)).assigned++;
  for (const row of completed) {
    const day = dayStats(businessDate(row.completedAt!, zone));
    day.collected++;
    if (row.completedAt! <= row.dueAt) day.onTime++;
  }
  for (const row of routine) {
    const day = dayStats(row.date);
    day.routine++;
    if (row.status === 'Completed') day.routineDone++;
  }
  return { events: events.slice(page * 25, (page + 1) * 25), total: events.length,
    chart: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)),
    delays: service.flatMap(row => row.delays).filter(row => inRange(row.at)),
    metrics: {
      assigned: assigned.length, accepted: service.filter(row => inRange(row.acceptedAt)).length,
      completed: completed.length, cancelled: service.filter(row => inRange(row.cancelledAt)).length,
      pending: assigned.filter(row => !row.releasedAt && !row.cancelledAt && !row.completedAt).length,
      overdue: service.filter(row => inRange(row.breachedAt)).length, onTime: completed.length ? onTime / completed.length * 100 : null,
      acceptance: mean(service.filter(row => inRange(row.acceptedAt)).map(row => elapsed(row.assignedAt, row.acceptedAt))),
      assignmentWait: mean(assigned.map(row => elapsed(doc.state.orders.find(order => order.id === row.order)?.createdAt, row.assignedAt))),
      preparation: mean(service.filter(row => inRange(row.preparedAt)).map(row => elapsed(row.preparingAt, row.preparedAt))),
      handoffWait: mean(service.filter(row => inRange(row.readyAt)).map(row => elapsed(row.preparedAt, row.readyAt))),
      pickupWait: mean(service.map(row => elapsed(row.milestones.pickupArrival, row.milestones.loadingConfirmed))),
      fulfillment: mean(completed.map(row => elapsed(doc.state.orders.find(order => order.id === row.order)?.createdAt, row.completedAt))),
      robotWait: mean(service.map(row => elapsed(row.readyAt, row.milestones.pickupArrival))),
      navigation: mean(service.map(row => elapsed(row.milestones.departed, row.milestones.roomArrival))),
      collection: mean(completed.map(row => elapsed(row.milestones.roomArrival, row.completedAt))),
      routineAssigned: routine.length, routineCompleted, routineRate: routine.length ? routineCompleted / routine.length * 100 : null,
      escalated: new Set(escalations.map(row => row.serviceAlert?.taskId)).size,
      shift: shifts.reduce((total, row) => total + (elapsed(row.startedAt, row.endedAt ?? new Date().toISOString()) ?? 0), 0),
      break: shifts.flatMap(row => row.breaks).reduce((total, row) => total + (elapsed(row.start, row.end ?? new Date().toISOString()) ?? 0), 0),
      available: duration('AVAILABLE'), busy: duration('BUSY'), offline: duration('OFFLINE'),
    } };
}

export function applyWorkforce(doc: RecordState, actor: Actor, command: WorkforceCommand, requestId: string, now = Date.now()):
  { message: string; replayed?: boolean; error?: never } | { error: string; message?: never } {
  const worker = actor.role === 'worker' ? actor.workerId : undefined;
  const reception = actor.role === 'staff';
  if (!worker && !reception) return { error: 'Workforce access is restricted.' };
  const at = new Date(now).toISOString();
  const db = doc.workforce ??= initialize(at);
  const by = worker ?? 'Reception';
  const key = (worker ?? actor.id) + ':' + requestId;
  const fail = (error: string) => ({ error });
  const done = (message: string) => {
    db.commands[key] = message;
    doc.revision++;
    return { message };
  };
  if (Object.hasOwn(db.commands, key)) return { message: db.commands[key], replayed: true };
  const date = businessDate(now, hotelZone());
  const department = worker && workerDepartment(worker);
  if (command.kind === 'shift' && worker && department) {
    const shift = activeShift(db, worker);
    if (command.action === 'start') {
      if (shift) return fail('Your shift is already active.');
      const id = randomUUID();
      db.shifts[id] = { id, worker, department, date, startedAt: at, breaks: [] };
      doc.state = setWorkerAvailability(doc.state, worker, 'AVAILABLE');
      generateDuties(db, worker, department, date, at);
      const view = workerSnapshot(doc, worker, now);
      const message = `Your ${departments[department].name} shift has started. ${view.requests.filter(row => row.status === 'Waiting' &&
        (row.type !== 'order' || !row.service || row.service.assignedTo === worker)).length} waiting guest requests, ` +
        `${view.duties.filter(row => row.source === 'Routine' && !closedDuty(row)).length} open routine duties, and ` +
        `${view.notices.filter(row => row.category === 'Reception' && !row.readAt).length} unread Reception instructions.`;
      notice(db, at, worker, id + ':start', { text: message, content: { event: 'shiftStart', detail: message }, category: 'Shift', priority: 'Normal' });
      return done(message);
    }
    if (!shift) return fail('Start a shift first.');
    const openBreak = shift.breaks.at(-1);
    if (command.action === 'break') {
      if (openBreak && !openBreak.end) return fail('You are already on break.');
      shift.breaks.push({ start: at });
      doc.state = setWorkerAvailability(doc.state, worker, 'BUSY');
      return done('Break started. Accepted work remains assigned to you.');
    }
    if (command.action === 'resume') {
      if (!openBreak || openBreak.end) return fail('There is no active break.');
      openBreak.end = at;
      doc.state = setWorkerAvailability(doc.state, worker, 'AVAILABLE');
      return done('Break ended. You are available.');
    }
    const review = summary(doc, worker, shift.startedAt, now);
    if (command.action === 'review') return { message: review.text };
    const issues = Object.values(db.issues).filter(row => row.worker === worker && !row.resolvedAt);
    const references = [...review.active, ...review.duties, ...issues].map(row => row.id);
    if (references.length && !command.note) return fail('Add a handover note for your unresolved work before ending the shift.');
    if (openBreak && !openBreak.end) openBreak.end = at;
    shift.summary = review.text;
    shift.endedAt = at;
    if (command.note) shift.handover = { note: command.note, references };
    doc.state = setWorkerAvailability(doc.state, worker, 'OFFLINE');
    notice(db, at, worker, shift.id + ':end', { text: 'Shift ended. ' + review.text, content: { event: 'shiftEnd', detail: review.text }, category: 'Shift', priority: 'Normal' });
    return done('Shift ended. ' + review.text);
  }
  if (command.kind === 'create') {
    const assigned = worker ?? command.worker;
    const dept = assigned ? workerDepartment(assigned) : command.department;
    if (!dept || assigned && !workerAccounts().has(assigned)) return fail('Choose a configured worker or department.');
    const reference = command.reference;
    if (reference && worker && db.duties[reference]?.worker !== worker && db.issues[reference]?.worker !== worker &&
      !workerSnapshot(doc, worker, now).requests.some(row => row.id === reference)) return fail('That source is unavailable.');
    const id = randomUUID();
    const status = assigned ? 'Assigned' : 'Pending';
    db.duties[id] = { id, worker: assigned, department: dept, date, title: command.title, description: command.description ?? undefined,
      source: reference ? 'Follow-up' : reception ? 'Reception' : 'Personal', priority: command.priority, status, reference,
      dueAt: command.dueAt ?? undefined, remindAt: command.remindAt ?? undefined, createdAt: at, updatedAt: at, assignedBy: by,
      shift: assigned ? activeShift(db, assigned)?.id : undefined, notes: [], subtasks: (command.subtasks ?? []).map(title => ({ title, done: false })),
      events: [{ status, at, by }] };
    if (reception) for (const recipient of assigned ? [assigned] : [...workerAccounts().keys()].filter(id => workerDepartment(id) === dept))
      notice(db, at, recipient, id, { category: 'Reception', priority: command.priority, acknowledgement: true, source: id,
        target: { tab: 'day', id }, content: { event: 'reception', detail: command.title }, text: 'Reception assigned a duty. ' + command.title });
    return done('Saved duty: ' + command.title);
  }
  if (command.kind === 'status' || command.kind === 'edit' || command.kind === 'note' || command.kind === 'subtask') {
    const duty = db.duties[command.id];
    if (!duty || duty.updatedAt !== command.version) return fail('This duty changed. Refresh and try again.');
    const owned = Boolean(worker && duty.worker === worker);
    const canEdit = owned && ['Personal', 'Follow-up'].includes(duty.source) || reception && duty.assignedBy === 'Reception';
    if (command.kind === 'status' && !duty.worker && worker && duty.department === department && duty.status === 'Pending' &&
        command.status === 'Assigned' && (doc.state.workerAvailability?.[worker] ?? 'AVAILABLE') === 'AVAILABLE') {
      duty.worker = worker;
      duty.shift = activeShift(db, worker)?.id;
      for (const entry of Object.values(db.notices))
        if (entry.source === duty.id && entry.worker !== worker) entry.resolvedAt ??= at;
    } else if (!owned && !canEdit) return fail('This duty is unavailable.');
    if (command.kind === 'status') {
      const allowed = duty.status === 'Completed' ? owned && duty.source === 'Routine' && command.status === 'Assigned' :
        duty.status !== 'Cancelled' && (command.status === 'Cancelled' ? canEdit :
          duty.status !== command.status && ['In progress', 'Blocked', 'Completed'].includes(command.status));
      const claimed = duty.status === 'Pending' && command.status === 'Assigned' && duty.worker === worker;
      if (!allowed && !claimed) return fail('This status change is unavailable.');
      if (command.status === 'Completed' && duty.subtasks.some(item => !item.done)) return fail('Complete the subtasks first.');
      duty.status = command.status;
      if (command.status === 'In progress') duty.startedAt ??= at;
      duty.completedAt = command.status === 'Completed' ? at : undefined;
      duty.events.push({ status: duty.status, at, by });
    } else {
      if (closedDuty(duty)) return fail('Reopen the duty before making changes.');
      if (command.kind === 'edit') {
        if (!canEdit) return fail('Only the assigning role can edit these instructions.');
        Object.assign(duty, { title: command.title, description: command.description ?? undefined, priority: command.priority,
          dueAt: command.dueAt ?? undefined, remindAt: command.remindAt ?? undefined });
        if (command.subtasks) duty.subtasks = command.subtasks.map(title => ({ title, done: duty.subtasks.some(item => item.title === title && item.done) }));
      } else if (command.kind === 'note') duty.notes.push({ text: command.text, at, by });
      else {
        const item = duty.subtasks[command.index];
        if (!item) return fail('That subtask is unavailable.');
        item.done = command.done;
      }
    }
    duty.updatedAt = new Date(Math.max(now, Date.parse(duty.updatedAt) + 1)).toISOString();
    return done('Updated duty: ' + duty.title);
  }
  if (command.kind === 'notice' && worker) {
    const entries = visibleWorkerNotices(doc, worker).filter(row =>
      (command.action === 'read-all' && !row.archivedAt || command.ids.includes(row.id)));
    if (command.action === 'lease') {
      const prefs = db.preferences[worker] ?? defaultPreferences;
      const client = command.client;
      if (entries.length < 1 || entries.length > 5 || entries.length !== command.ids.length || !client ||
        entries.some(entry => entry.announcedAt || entry.archivedAt || entry.resolvedAt ||
          !prefs.routine && entry.category === 'Routine' && entry.priority !== 'Critical') ||
        entries.length > 1 && entries.some(entry => entry.category !== 'Routine' || entry.priority !== 'Low') ||
        !prefs.enabled || prefs.muted ||
        Object.values(db.notices).some(row => row.worker === worker &&
          row.lease && row.lease.until > now && row.lease.client !== client)) return fail('Speech is unavailable for this notification.');
      for (const entry of entries) entry.lease = { client, until: now + 90_000 };
      return { message: 'Reserved for speech.' };
    }
    for (const entry of entries) {
      if (command.action === 'read' || command.action === 'read-all') entry.readAt ??= at;
      if (command.action === 'ack') { entry.acknowledgedAt ??= at; entry.readAt ??= at; }
      if (command.action === 'archive') entry.archivedAt ??= at;
      if (command.action === 'delivered') entry.deliveredAt ??= at;
      if ((command.action === 'announced' || command.action === 'release') && entry.lease && entry.lease.client === command.client) {
        if (command.action === 'announced') entry.announcedAt ??= at;
        delete entry.lease;
      }
    }
    return { message: 'Notification state saved.' };
  }
  if (command.kind === 'preferences' && worker) {
    const preferences = Object.fromEntries(Object.entries(command).filter(([key]) => key !== 'kind')) as Partial<Preferences>;
    db.preferences[worker] = { ...notificationPreferences(doc, worker), ...preferences, updatedAt: at };
    if (command.language) db.preferences[worker].languageConfigured = true;
    return done('Notification preferences saved.');
  }
  if (command.kind === 'message' && reception) {
    const recipients = [...workerAccounts().keys()].filter(id => command.worker ? id === command.worker :
      command.department === workerDepartment(id));
    if (!recipients.length) return fail('Choose a recipient.');
    for (const recipient of recipients) notice(db, at, recipient, 'reception:' + requestId, { text: command.text, content: { event: 'reception', detail: command.text, detailLocale: command.language },
      category: 'Reception', priority: command.priority, acknowledgement: command.acknowledgement });
    return done('Reception instruction sent.');
  }
  if (command.kind === 'template' && reception) {
    const { id = randomUUID(), department, title, description, enabled, priority, days, dueTime, subtasks } = command;
    if (command.id && !Object.hasOwn(db.templates, id)) return fail('That template is unavailable.');
    db.templates[id] = { id, department, title, description, enabled, priority, days, dueTime, subtasks };
    return done('Checklist template saved.');
  }
  if (command.kind === 'issue' && worker) {
    const id = randomUUID();
    db.issues[id] = { id, worker, text: command.text, category: command.category, priority: command.priority, createdAt: at };
    return done('Operational issue sent to Reception.');
  }
  if (command.kind === 'review' && reception) {
    const issue = Object.hasOwn(db.issues, command.id) ? db.issues[command.id] : undefined;
    const handover = Object.hasOwn(db.shifts, command.id) ? db.shifts[command.id].handover : undefined;
    const alert = doc.state.escalations.find(row => row.id === command.id && row.serviceDeadline);
    if (command.target === 'issue' && issue) {
      issue.acknowledgedAt ??= at;
      issue.acknowledgedBy ??= actor.id;
      if (command.resolve) issue.resolvedAt ??= at;
    } else if (command.target === 'handover' && handover) {
      handover.acknowledgedAt ??= at;
      handover.acknowledgedBy ??= actor.id;
    } else if (command.target === 'escalation' && alert) alert.acknowledged ??= { at, by: actor.id };
    else return fail('The record is unavailable.');
    return done('Reception acknowledgement saved.');
  }
  if (command.kind === 'delay') {
    const record = Object.values(db.service).find(row => row.order === command.id && !row.releasedAt &&
      (reception || row.worker === worker));
    if (!record) return fail('No authorized delivery matches this reference.');
    record.delays.push({ reason: command.reason, at, by });
    return done('Delay reason recorded.');
  }
  return fail('This action is unavailable to your role.');
}
