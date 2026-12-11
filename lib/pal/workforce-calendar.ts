import { businessDate, closedDuty, dateOffset, type Duty, type Priority } from '../workforce';
import type { RecordState } from './database';
import { hotelZone } from './workforce';
import { workerDepartment } from './service-orchestration';

type Day = { total: number; completed: number; pending: number; overdue: number; scheduled: number; shifts: number; unresolved: number };
type Activity = { id: string; title: string; detail: string; at: string; kind: string; priority?: Priority;
  target?: { tab: string; id: string } };
type Work = { id: string; title: string; status: string; kind: string; dueAt?: string; remindAt?: string; open?: boolean };
const blank = (): Day => ({ total: 0, completed: 0, pending: 0, overdue: 0, scheduled: 0, shifts: 0, unresolved: 0 });

export function workforceCalendar(doc: RecordState, worker: string, selected?: string, page = 0, now = Date.now()) {
  const zone = hotelZone();
  const today = businessDate(now, zone);
  const date = selected ?? today;
  const month = date.slice(0, 7);
  const department = workerDepartment(worker);
  const db = doc.workforce;
  const days: Record<string, Day> = {};
  const work: Work[] = [];
  const activity: Activity[] = [];
  const dateOf = (at: string) => businessDate(at, zone);
  const event = (value: Activity) => { if (dateOf(value.at) === date) activity.push(value); };
  const first = month + '-01';
  const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const addWork = (day: string, row: Work, status: 'completed' | 'pending' | 'scheduled', overdue = false) => {
    if (!day.startsWith(month + '-')) return;
    const counts = days[day] ??= blank();
    counts.total++;
    counts[status]++;
    if (overdue) counts.overdue++;
    if (row.open && day < today) counts.unresolved++;
    if (day === date) work.push(row);
  };
  const duties = Object.values(db?.duties ?? {}).filter(duty =>
    duty.worker === worker || !duty.worker && duty.department === department && duty.status === 'Pending');
  const known = new Set(duties.map(duty => duty.id));
  const dutyEvents = (duty: Duty) => {
    const target = duty.date === today || !closedDuty(duty) ? { tab: 'day', id: duty.id } : undefined;
    event({ id: duty.id + ':created', kind: duty.source, title: 'Duty created', detail: duty.title, at: duty.createdAt, target });
    duty.events.slice(1).forEach((entry, index) => event({ id: duty.id + ':' + index, kind: duty.source,
      title: entry.status === 'Completed' ? 'Duty completed' : 'Duty · ' + entry.status, detail: duty.title, at: entry.at, target }));
  };
  for (const duty of duties) {
    if (duty.worker === worker) dutyEvents(duty);
    const dueDay = duty.dueAt ? dateOf(duty.dueAt) : undefined;
    const reminderDay = duty.remindAt ? dateOf(duty.remindAt) : undefined;
    const relevant = new Set([duty.date, duty.completedAt && dateOf(duty.completedAt), dueDay, reminderDay,
      !closedDuty(duty) && today].filter((day): day is string => Boolean(day)));
    for (const day of relevant) {
      if (!duty.worker && day < today) continue;
      const last = duty.events.findLast(entry => dateOf(entry.at) <= day);
      const status = day >= today ? duty.status : last?.status ?? 'Assigned';
      const row = { id: duty.id, title: duty.title, status, kind: duty.source, dueAt: duty.dueAt, remindAt: duty.remindAt, open: !closedDuty(duty) };
      if (status === 'Cancelled') { if (day === date) work.push(row); continue; }
      if (day > today && closedDuty(duty)) continue;
      addWork(day, row, day > today ? 'scheduled' : status === 'Completed' ? 'completed' : 'pending',
        status !== 'Completed' && Boolean(dueDay && dueDay <= day && (day < today || Date.parse(duty.dueAt!) <= now)));
    }
  }
  for (let i = 0; i < monthEnd; i++) {
    const day = dateOffset(first, i);
    if (day <= today) continue;
    const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
    for (const template of Object.values(db?.templates ?? {})) {
      const id = `routine:${worker}:${template.id}:${day}`;
      if (template.enabled && template.department === department && template.days.includes(weekday) && !known.has(id))
        addWork(day, { id, title: template.title, kind: 'Routine', status: template.dueTime ?
          'Scheduled · ' + template.dueTime : 'Scheduled' }, 'scheduled');
    }
  }
  const orders = new Map(doc.state.orders.map(order => [order.id, order]));
  for (const row of Object.values(db?.service ?? {})) {
    if (row.worker !== worker) continue;
    const order = orders.get(row.order);
    const detail = [`Room ${row.room}`, order?.lines?.map(line => `${line.quantity} × ${line.name}`).join(', ')].filter(Boolean).join(' · ');
    const active = !row.completedAt && !row.cancelledAt && !row.releasedAt;
    const target = { tab: row.completedAt || row.cancelledAt ? 'completed' :
      row.stage === 'Recovery required' ? 'fleet' : row.acceptedAt ? 'prepare' : 'queue', id: row.order };
    const stages = [
      ['Guest request assigned', row.assignedAt], ['Guest request accepted', row.acceptedAt],
      ['Preparation started', row.preparingAt], ['Preparation completed', row.preparedAt], ['Pickup handoff confirmed', row.readyAt],
      ['Robot assigned', row.milestones.robotAssigned], ['Robot ready for loading', row.milestones.pickupArrival],
      ['Loading confirmed', row.milestones.loadingConfirmed], ['Robot departed', row.milestones.departed],
      ['Robot arrived at room', row.milestones.roomArrival], ['Guest collection completed', row.completedAt],
      ['Delivery interrupted', row.milestones.interrupted], ['Service deadline approaching', row.warnedAt],
      ['Service deadline exceeded', row.breachedAt], ['Assignment released', row.releasedAt], ['Request cancelled', row.cancelledAt],
    ];
    const relevant = new Set(stages.flatMap(([title, at]) => {
      if (!at) return [];
      event({ id: row.id + ':' + title, kind: 'Guest', title: title!, detail, at, target: row.releasedAt ? undefined : target,
        priority: /exceeded|interrupted/u.test(title!) ? 'High' : undefined });
      return [dateOf(at)];
    }));
    if (active) relevant.add(today);
    for (const day of relevant) {
      const completed = Boolean(row.completedAt && dateOf(row.completedAt) <= day);
      const ended = row.cancelledAt ?? row.releasedAt;
      const closed = !completed && ended && dateOf(ended) <= day;
      const entry = { id: row.id, title: detail, kind: 'Guest request', status: completed ? 'Completed' :
        closed ? row.cancelledAt ? 'Cancelled' : 'Released' : day === today ? row.stage : 'Pending that day', open: active, dueAt: row.dueAt };
      if (closed) { if (day === date) work.push(entry); continue; }
      addWork(day, entry, completed ? 'completed' : 'pending', Boolean(row.breachedAt && dateOf(row.breachedAt) <= day &&
        (!row.completedAt || row.completedAt > row.dueAt)));
    }
  }
  for (const ticket of doc.state.escalations) {
    if (ticket.serviceDeadline || ticket.resolution?.resolvedBy !== worker) continue;
    const at = ticket.resolution.resolvedAt;
    const title = `Room ${ticket.room} · ${ticket.englishTranslation || ticket.originalText}`;
    const id = ticket.id ?? at;
    event({ id: id + ':resolved', kind: 'Service', title: 'Service ticket resolved', detail: title, at });
    addWork(dateOf(at), { id, title, status: 'Resolved', kind: 'Service ticket' }, 'completed');
  }
  const shifts = Object.values(db?.shifts ?? {}).filter(shift => shift.worker === worker);
  for (const shift of shifts) {
    if (shift.date.startsWith(month + '-')) (days[shift.date] ??= blank()).shifts++;
    const events = [['Shift started', shift.startedAt], ...shift.breaks.flatMap(entry =>
      [['Break started', entry.start], ['Break ended', entry.end]]), ['Shift ended', shift.endedAt]];
    events.forEach(([title, at], index) => {
      if (at && title) event({ id: shift.id + ':' + index, kind: 'Shift', title, detail: shift.department, at });
    });
  }
  for (const notice of Object.values(db?.notices ?? {})) {
    if (notice.worker !== worker || notice.category !== 'Reception' || notice.source && known.has(notice.source)) continue;
    event({ id: notice.id, kind: 'Reception', title: 'Reception instruction received', detail: notice.text, at: notice.createdAt,
      priority: notice.priority, target: notice.target });
  }
  for (const issue of Object.values(db?.issues ?? {})) if (issue.worker === worker)
    event({ id: issue.id, kind: 'Issue', title: 'Operational issue reported', detail: issue.text, at: issue.createdAt, priority: issue.priority });
  for (const alert of doc.state.escalations) if (alert.serviceAlert?.worker === worker)
    event({ id: alert.id ?? alert.createdAt, kind: 'Deadline', title: 'Escalated to Reception', detail: `Room ${alert.room} · ${alert.serviceAlert.type}`,
      at: alert.createdAt, priority: 'High' });
  const ordered = activity.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  return { date, today, zone, month, days, work, summary: days[date] ?? blank(), shifts: shifts.filter(shift => shift.date === date),
    activity: ordered.slice(page * 8, page * 8 + 8), totalActivity: ordered.length, page };
}
