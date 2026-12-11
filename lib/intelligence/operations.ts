import { createHash } from 'node:crypto';
import { inventoryFor, type Activity } from '../inventory';
import { floors, roomFloor } from '../hotel/layout';
import { roomOperations } from '../hotel/lifecycle';
import { orderPhase } from '../operations';
import type { Actor } from '../pal/contracts';
import type { RecordState } from '../pal/database';

const day = 86_400_000;
const offset = 330 * 60_000;
const dayIndex = (time: number) => Math.floor((time + offset) / day);
const dateLabel = (index: number) => new Date(index * day).toISOString().slice(0, 10);
export const operationalDate = (now: number) => dateLabel(dayIndex(now));
export type DemandSignals = Record<string, { requested: number; stockout: number; unavailable: number }>;

export function recordDemandSignal(doc: RecordState, item: string, quantity: number,
  disposition: 'requested' | 'stockout' | 'unavailable', now: number) {
  if (!/^[a-z0-9_-]{1,64}$/u.test(item) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 250) return;
  const all = doc.demandSignals ??= {};
  const oldest = dateLabel(dayIndex(now) - 45);
  for (const key of Object.keys(all)) if (key.slice(0, 10) < oldest) delete all[key];
  const row = all[operationalDate(now) + ':' + item] ??= { requested: 0, stockout: 0, unavailable: 0 };
  row.requested += quantity;
  if (disposition !== 'requested') row[disposition] += quantity;
}
const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

export function inventoryEvidence(movements: Activity[], now: number) {
  const current = dayIndex(now);
  const timeline = movements.filter(row => Date.parse(row.at) <= now).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const days = [];
  let start = 0;
  let stock: number | undefined;
  for (let index = current - 7; index < current; index++) {
    while (start < timeline.length && dayIndex(Date.parse(timeline[start].at)) < index) stock = timeline[start++].after;
    const opening = stock;
    let censored = stock === 0;
    let allocated = 0, returned = 0, releasedByAmendment = 0, wastage = 0, discrepancy = 0;
    while (start < timeline.length && dayIndex(Date.parse(timeline[start].at)) === index) {
      const movement = timeline[start++];
      stock = movement.after;
      censored ||= stock === 0 || movement.before === 0;
      if (movement.kind === 'order' || movement.kind === 'amendment') allocated += Math.max(0, -movement.change);
      if (movement.kind === 'return') returned += Math.max(0, movement.change);
      if (movement.kind === 'amendment') releasedByAmendment += Math.max(0, movement.change);
      if (movement.kind === 'wastage') wastage += Math.max(0, -movement.change);
      if (movement.kind === 'correct') discrepancy += Math.abs(movement.change);
    }
    days.push({ date: dateLabel(index), opening, stock, allocated, returned, releasedByAmendment, wastage, discrepancy,
      covered: opening !== undefined && !censored, censored });
  }
  return days;
}

export const reviewStates = ['acknowledged', 'investigating', 'confirmed', 'false-positive', 'resolved'] as const;
type AlertCategory = 'shortage' | 'inventory' | 'service' | 'housekeeping' | 'maintenance' | 'workload';
type AlertEvidence = { category: AlertCategory; severity: 'watch' | 'urgent'; title: string; evidence: string };
export type AlertReview = { status: typeof reviewStates[number]; at: number; actor: string; observation?: AlertEvidence };
type Alert = AlertEvidence & { id: string; review?: Pick<AlertReview, 'status' | 'at'> };

export function operationsReport(doc: RecordState, actor: Actor, now = Date.now()) {
  const roomState = roomOperations(doc, actor, now);
  const inventory = inventoryFor(doc.state);
  const alerts: Alert[] = [];
  function add(key: string, category: Alert['category'], severity: Alert['severity'], title: string, evidence: string) {
    const id = createHash('sha256').update(JSON.stringify([key, evidence])).digest('hex');
    const review = doc.operationReviews?.[id]?.at(-1);
    alerts.push({ id, category, severity, title, evidence, ...(review && { review: { status: review.status, at: review.at } }) });
  }
  const forecast = Object.values(inventory.items).filter(item => item.availability === 'active').map(item => {
    const movements = inventory.activity.filter(row => row.itemId === item.id);
    const history = inventoryEvidence(movements, now).map(day => {
      const signal = doc.demandSignals?.[day.date + ':' + item.id];
      return { ...day, quoteUnits: signal?.requested ?? null, unavailableQuoteUnits: signal?.unavailable ?? null,
        stockoutQuoteUnits: signal?.stockout ?? null,
        covered: day.covered && !signal?.stockout, censored: day.censored || Boolean(signal?.stockout) };
    });
    const allocatedToday = movements.filter(row => {
      const at = Date.parse(row.at);
      return at <= now && dayIndex(at) === dayIndex(now) && ['order', 'amendment'].includes(row.kind);
    }).reduce((total, row) => total + Math.max(0, -row.change), 0);
    const eligible = history.filter(row => row.covered);
    const expected = eligible.length >= 3 ? Math.round(average(eligible.map(row => row.allocated)) * 10) / 10 : null;
    const shortage = expected === null ? null : Math.max(0, Math.ceil(expected - item.quantity));
    const restock = expected === null ? null : Math.max(0, Math.ceil(expected + item.lowStock - item.quantity));
    if (restock && expected !== null) add(`stock:${item.id}`, 'shortage', shortage ? 'urgent' : 'watch', `${item.englishName} stock outlook`,
      `${item.quantity} usable, ${expected} estimated next-day allocations, ${item.lowStock} low-stock reserve. Consider ${restock} additional units.`);
    const recent = history.at(-1)!;
    const prior = eligible.slice(0, recent.covered ? -1 : undefined);
    if (recent.covered && prior.length >= 3) {
      const normal = average(prior.map(row => row.allocated));
      if (recent.allocated >= Math.max(5, normal * 2)) add(`spike:${item.id}:${recent.date}`, 'inventory', 'watch', `${item.englishName} allocation spike`,
        `${recent.date} recorded ${recent.allocated} allocated units versus ${normal.toFixed(1)} across ${prior.length} comparable days.`);
    }
    for (const row of movements.filter(row => Date.parse(row.at) <= now && Date.parse(row.at) > now - day)) {
      if (row.kind === 'wastage' && -row.change >= Math.max(3, row.before * 0.2)) add(row.id, 'inventory', 'watch', `${item.englishName} wastage`,
        `${row.at} · ${-row.change} of ${row.before} units lost. Rule threshold is 3 units and 20% of opening stock.`);
      if (row.kind === 'correct' && Math.abs(row.change) >= Math.max(3, row.before * 0.2)) add(row.id, 'inventory', 'watch', `${item.englishName} count discrepancy`,
        `${row.at} · Recorded adjustment from ${row.before} to ${row.after}. Rule threshold is 3 units and 20% of prior stock.`);
    }
    return { id: item.id, name: item.englishName, usable: item.quantity, reserve: item.lowStock, expected, shortage, restock, allocatedToday,
      horizon: 'next operational day', baseline: 'observed allocations mean v1', coverage: eligible.length, history,
      provenance: 'PAL recorded allocations', fallback: expected === null ? 'Fewer than three complete, uncensored inventory days.' :
        'Demand v1 needs compatible future occupancy and a classified operational scenario.' };
  });
  const workload = floors.map(floor => {
    const orders = doc.state.orders.filter(order => roomFloor(order.room)?.id === floor.id && !['DONE', 'CANCELLED'].includes(orderPhase(order.phase)));
    const requests = doc.state.escalations.filter(request => roomFloor(request.room)?.id === floor.id && request.status !== 'Resolved');
    const cleaning = roomState.tasks.filter(task => task.floor === floor.id && task.status !== 'ready');
    const occupied = roomState.rooms.filter(room => room.floor === floor.id && room.status === 'occupied').length;
    const maintenance = roomState.rooms.filter(room => room.floor === floor.id && room.status === 'maintenance').length;
    return { floor: floor.id, name: floor.name, occupied, maintenance, orders: orders.length, requests: requests.length, cleaning: cleaning.length,
      pending: orders.length + requests.length + cleaning.length,
      claimed: orders.filter(order => order.claimedBy).length + requests.filter(request => request.claimedBy).length +
        cleaning.filter(task => task.status !== 'pending').length };
  });
  for (const task of roomState.tasks) {
    if (task.status !== 'ready' && now - task.createdAt >= 2 * 3_600_000) add(task.id, 'housekeeping', 'watch', `Room ${task.room} readiness delayed`,
      `Cleaning opened ${new Date(task.createdAt).toISOString()} and remains ${task.status}. Review threshold is two hours.`);
  }
  for (const request of doc.state.escalations) {
    const created = Date.parse(request.createdAt);
    if (request.status !== 'Resolved' && now - created >= 3_600_000 && roomFloor(request.room)) {
      add(`service:${request.id ?? request.createdAt}`, 'service', 'watch', `Room ${request.room} service delay`,
        `A service request opened ${new Date(created).toISOString()} remains unresolved. The review threshold is one hour.`);
    }
  }
  for (const floor of workload) {
    if (floor.pending - floor.claimed >= 5) add(floor.floor, 'workload', 'watch', `${floor.name} unclaimed workload`,
      `${floor.pending - floor.claimed} of ${floor.pending} open tasks are unclaimed. The review threshold is five unclaimed tasks.`);
  }
  for (const room of roomState.rooms) if (room.status === 'maintenance') add(room.room, 'maintenance', 'watch', `Room ${room.room} is under maintenance`, 'Reception marked the room out of service.');
  const roomWork = Object.fromEntries(roomState.rooms.map(({ room }) => [room, {
    orders: doc.state.orders.filter(order => order.room === room && !['DONE', 'CANCELLED'].includes(orderPhase(order.phase))).length,
    requests: doc.state.escalations.filter(request => request.room === room && request.status !== 'Resolved').length,
  }]));
  const busiest = workload.reduce((a, b) => b.pending > a.pending ? b : a);
  const reviewHistory = Object.entries(doc.operationReviews ?? {}).flatMap(([id, reviews]) => reviews.flatMap(({ status, at, observation }) =>
    observation ? [{ id, status, at, ...observation }] : [])).sort((a, b) => b.at - a.at).slice(0, 20);
  return { ...roomState, forecast, alerts, reviewHistory, workload, roomWork, recommendation: busiest.pending ?
    `Review ${busiest.name.toLowerCase()} first. It has ${busiest.pending} open tasks, including ${busiest.claimed} with an existing claim or cleaning handoff.` :
    'No open requests or housekeeping tasks.', timestamp: new Date(now).toISOString() };
}

export type OperationsReport = ReturnType<typeof operationsReport>;
export type RoomOperationsView = ReturnType<typeof roomOperations>;

export function answerOperations(question: string, report: () => OperationsReport) {
  if (/\b(?:run out|stock shortage|demand forecast|forecast demand|restock)\b/u.test(question) &&
      /\b(?:which|what|how many|how much|might|should|forecast|tomorrow)\b/u.test(question)) {
    const { forecast } = report();
    const named = forecast.filter(item => question.includes(item.name.toLowerCase()) || question.includes(item.id.replaceAll('-', ' ')));
    const rows = (named.length ? named : forecast.filter(item => item.restock)).slice(0, 4);
    if (!rows.length) return forecast.some(item => item.expected !== null)
      ? 'No restock recommendation for items with sufficient recorded history. Some items may still lack coverage.' :
      'There is insufficient uncensored inventory history for a next-day allocation forecast.';
    return rows.map(item => item.expected === null ? `${item.name} has ${item.usable} usable units. ${item.fallback}` :
      `${item.name} has ${item.usable} usable units. Recent recorded allocations suggest ${item.expected} tomorrow. The suggested restock is ${item.restock} units including the low-stock reserve.`).join(' ');
  }
  if (/\b(?:which floor|floor workload|prioriti[sz]e today)\b/u.test(question)) {
    const data = report();
    return `${data.recommendation} ${data.workload.map(floor => `${floor.name}, ${floor.pending} open`).join('. ')}.`;
  }
  if (/\b(?:anomal|unusual inventory|stock discrepanc)/u.test(question)) {
    const alerts = report().alerts.filter(alert => (alert.category === 'inventory' || alert.category === 'service' && !question.includes('inventory')) &&
      !['resolved', 'false-positive'].includes(alert.review?.status ?? ''));
    return alerts.length ? alerts.slice(0, 3).map(alert => `${alert.title}. ${alert.evidence}`).join(' ') : 'No current inventory movements met the review rules.';
  }
  if (/\b(?:rooms? (?:need cleaning|under maintenance|are (?:available|under maintenance))|available rooms)\b/u.test(question)) {
    const status = question.includes('cleaning') ? 'cleaning' : question.includes('maintenance') ? 'maintenance' : 'available';
    const rooms = report().rooms.filter(room => room.status === status).map(room => room.room);
    return rooms.length ? `Rooms ${rooms.join(', ')}. Status: ${status}.` : `There are no rooms with ${status} status.`;
  }
}
