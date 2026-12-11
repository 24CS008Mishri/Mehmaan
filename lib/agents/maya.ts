import { floors } from '../hotel/layout';
import type { OperationsReport } from '../intelligence/operations';
import { inventoryFor } from '../inventory';
import type { StoreState } from '../operations';
import { matchMayaProducts } from '../pal/maya-inventory';
import type { AgentTurn } from './context';
import { markIntent } from './evaluation/interpretation';
import { floorFilter, floorFollowup, housekeepingTopic, pendingOnly, roomFilter } from './housekeeping';

const stockTopic = /\b(?:stock|inventory|restock|bottles?|maang|khapat)\b|स्टॉक|भंडार|સ્ટૉક|સ્ટોક/u;
const tomorrow = /\b(?:tomorrows?|next day|kal|aavti kale|aavtikale)\b|कल|કાલે|આવતી કાલ/u;
const advice = /\b(?:suggest|recommend|should|estimate|forecast|need to|might|will|would|can we|could we|is .* enough)\b|चाहिए|જોઈએ/u;
const explicitWrite = /^(?:please )?(?:add|receive|record|set|correct|update|increase|decrease|remove|delete|replenish|restock)\b/u;
const readsStock = /^(?:please )?(?:how (?:many|much)|what(?: is|s)?|show|check|tell me|do we|can you (?:check|tell))\b/u;

export function answerMayaContext(text: string, context: AgentTurn, state: StoreState, report: () => OperationsReport) {
  const focus = context.focus;
  const floor = floorFilter(text);
  const room = roomFilter(text);
  const followup = floorFollowup.test(text);
  const cleaning = housekeepingTopic.test(text) || focus?.topic === 'housekeeping' && followup && Boolean(floor || room || pendingOnly.test(text));
  if (cleaning) {
    markIntent('housekeeping');
    if (floor === 'invalid' || room === 'invalid') return 'Choose a room or floor in the hotel directory.';
    const selected = floor ?? (followup && focus?.topic === 'housekeeping' ? focus.floor : undefined);
    const pending = pendingOnly.test(text) || Boolean(followup && focus?.topic === 'housekeeping' && focus.pendingOnly);
    const tasks = report().tasks.filter(task => (pending ? task.status === 'pending' : task.status !== 'ready') &&
      (!selected || task.floor === selected) && (!room || task.room === room));
    context.remember({ topic: 'housekeeping', floor: selected, pendingOnly: pending, tasks: [] });
    const label = pending ? 'pending' : 'open';
    const counts = floors.filter(floor => !selected || floor.id === selected).map(floor => ({
      name: floor.name, count: tasks.filter(task => task.floor === floor.id).length,
    }));
    const max = Math.max(...counts.map(({ count }) => count));
    const leaders = counts.filter(({ count }) => count === max);
    const summary = counts.map(({ name, count }) => `${name}: ${count} ${label}`).join('. ');
    if (room) return `Room ${room} has ${tasks.length} ${label} housekeeping ${tasks.length === 1 ? 'task' : 'tasks'}.`;
    if (!max) return `No ${label} housekeeping tasks${selected ? ` on the ${counts[0].name.toLowerCase()}` : ''}.`;
    return /\b(?:most|busiest)\b/u.test(text) ? `${leaders.map(({ name }) => name).join(' and ')} ${leaders.length === 1 ? 'has' : 'each have'} ${max} ${label} housekeeping ${max === 1 ? 'task' : 'tasks'}. ${summary}.` :
      `${summary} housekeeping tasks. Rooms ${tasks.map(({ room }) => room).sort().join(', ')}.`;
  }

  const items = Object.values(inventoryFor(state).items).filter(({ availability }) => availability === 'active');
  const inventoryText = text.replace(/(\p{Script=Gujarati})(?:નો|ની|નું)(?=\s|$)/gu, '$1');
  const matches = matchMayaProducts(inventoryText, items).map(({ id }) => id);
  const inventoryQuestion = stockTopic.test(text) || /\b(?:run out|allocation|demand)\b/u.test(text) || matches.length > 0;
  const history = /\b(?:history|historical|yesterday|last week|previous (?:day|week))\b|बीता कल|ગઈકાલે/u;
  if (inventoryQuestion && history.test(text) && !explicitWrite.test(text)) {
    markIntent('history');
    if (!matches.length) return 'Which inventory product should I check for recorded allocations?';
    const rows = report().forecast.filter(({ id }) => matches.includes(id)).slice(0, 4);
    return rows.map(item => {
      const days = item.history.slice(/\b(?:yesterday|previous day)\b/u.test(text) ? -1 : -7);
      return `${item.name}, recorded allocations. ${days.map(day => `${day.date}: ${day.covered ? `${day.allocated} units` : 'incomplete evidence'}`).join('; ')}.`;
    }).join(' ');
  }
  if (/\b(?:show|list|which|how many|what)\b.*\b(?:reservations|bookings)\b/u.test(text) && !explicitWrite.test(text)) {
    markIntent('reservations');
    if (floor === 'invalid' || room === 'invalid') return 'Choose a room or floor in the hotel directory.';
    const rooms = floors.find(({ id }) => id === floor)?.rooms;
    const reservations = report().reservations.filter(row => row.status === 'booked' &&
      (!room || row.room === room) && (!rooms || rooms.includes(row.room)));
    return reservations.length ? `${reservations.length} current ${reservations.length === 1 ? 'reservation' : 'reservations'}. Rooms ${[...new Set(reservations.map(row => row.room))].sort().join(', ')}.` :
      'No current reservations match those filters.';
  }
  if (/\bavailable rooms?\b.*\b(?:and|then) (?:reserve|book)\b/u.test(text)) {
    const available = report().rooms.filter(({ status }) => status === 'available').map(({ room }) => room);
    return `${available.length ? `Available now: rooms ${available.join(', ')}.` : 'No rooms are available now.'} Use Rooms to select a room and confirm arrival and departure dates.`;
  }
  const forecast = inventoryQuestion && (tomorrow.test(text) || /\b(?:run out|stock shortage|forecast|restock)\b/u.test(text) && advice.test(text));
  const contextual = focus?.topic === 'inventory' && followup && (matches.length > 0 || tomorrow.test(text));
  const contextualForecast = contextual && (focus.forecast || tomorrow.test(text));
  const ids = matches.length ? matches : contextual ? focus.items : [];
  if (explicitWrite.test(text) && !advice.test(text)) return;
  if (!forecast && !contextualForecast) {
    if ((contextual || stockTopic.test(text) && readsStock.test(text)) && ids.length &&
      !/\b(?:history|historical|yesterday|last week|previous|low|reorder|price|set|change)\b/u.test(text)) {
      context.remember({ topic: 'inventory', items: ids.slice(0, 5), forecast: false });
      markIntent('inventory');
      return ids.slice(0, 5).map(id => {
        const item = items.find(item => item.id === id);
        return item ? `${item.englishName}: ${item.quantity} in stock.` : 'The previously discussed product is unavailable.';
      }).join(' ');
    }
    return;
  }
  const { forecast: rows } = report();
  markIntent('forecast');
  context.remember({ topic: 'inventory', items: ids.slice(0, 5), forecast: true });
  const selected = (ids.length ? rows.filter(({ id }) => ids.includes(id)) : rows.filter(({ restock }) => restock)).slice(0, 4);
  if (!selected.length) return rows.some(({ expected }) => expected !== null)
    ? 'There is no restock recommendation for products with sufficient recorded history. Which product would you like me to check?'
    : 'There is insufficient uncensored inventory history for tomorrow’s allocation forecast. Name a product to check its current stock.';
  return selected.map(item => item.expected === null
    ? `${item.name} has ${item.usable} usable units now. Tomorrow’s outlook is unavailable. ${item.fallback}`
    : `${item.name} has ${item.usable} usable units now. Recorded allocations suggest ${item.expected} tomorrow, so current stock ${item.shortage ? 'may fall short' : 'looks sufficient for that estimate'}. Suggested restock including the reserve: ${item.restock} units.`).join(' ');
}
