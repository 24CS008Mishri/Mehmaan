import { hasDeliveryRoute, robotForRoom } from '../../ROS2 Simulation/phase4b/routes';
import { chargeForOrder, formatINR, type BillLine } from '../billing';
import { guestAmendmentBlock, guestCancellationBlock, guestCollectionRecorded, guestOrderActive, guestOrderVersion } from '../guest-order-policy';
import { guestOrderStatus } from '../guest-tracking';
import { amendOrderStock, lineTotal, sameLines, type Inventory, type InventoryItem } from '../inventory';
import { displayOrderItems, hasRobotRoute, itemQuantities, robotRoster } from '../order-details';
import { canDispatch, needsRecovery, orderPhase, type FulfillmentReport, type Order, type StoreAction, type StoreState } from '../operations';
import { normalize, spokenNumber } from '../voice/parse';
import { catalogMentions, orderRequest, speakOrder, spokenItemName } from './guest-order';
import type { ActionReceipt, RobotStatus, TurnResult } from './contracts';

type Amendment = { source: string; replacement?: string; whole?: boolean; delta?: number; absolute?: number };
type Discrepancy = { source: string; report: string; category: FulfillmentReport['kind']; received?: number; missing?: number };
type Intent = { kind: 'amend'; edit: Amendment } | { kind: 'cancel'; all: boolean; source: string } |
  { kind: 'track'; source: string; delay: boolean; report: boolean } | { kind: 'discrepancy'; issue: Discrepancy };
type Focus = { ids: string[]; request?: Intent; expiresAt: number; versions?: Record<string, string> };
export type GuestLifecycleFocus = Focus;
type Outcome = {
  spoken: string; status?: TurnResult['status']; link?: TurnResult['link']; focus?: Focus;
  proposal?: { actions: StoreAction[]; watched: Order[]; receipts: ActionReceipt[]; success: string };
};
type Input = {
  text: string; clean: string; original: string; legacyIntent: string; explicitRefs: string[]; orders: Order[];
  state: StoreState; inventory: Inventory; menu: InventoryItem[]; fleet?: RobotStatus[];
  room: string; at: string; now: number; draftOpen: boolean; focus?: Focus; recent?: Order; legacyCount?: number;
};

const number = '(?:\\d{1,3}|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty)';
const counts = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const countWords = (value: number) => counts[value] ?? String(value);
const list = new Intl.ListFormat('en-IN');
const fleetLink = (id: string): TurnResult['link'] => ({ tab: 'fleet', label: 'Open My Fleet', reference: id });

function reportCount(value?: string) {
  const count = spokenNumber(value);
  return count !== undefined && count <= 250 ? count : undefined;
}

function readDiscrepancy(text: string): Discrepancy | undefined {
  const parts = text.split(/\b(?:but|however|yet)\b/iu);
  const source = parts.length > 1 ? parts[0] : text;
  const report = parts.length > 1 ? parts.slice(1).join(' ') : text;
  const clean = normalize(report);
  const hasComparison = parts.length > 1 || /\b(?:only|just)\b/u.test(clean) || /\b(?:ordered|paid for)\b/u.test(normalize(source));
  const received = hasComparison ? reportCount(new RegExp(`\\b(?:only (?:brought|delivered|got|received|sent|had)|(?:brought|delivered|got|received|sent|had)(?: me)?(?: only)?) (${number})\\b`, 'u').exec(clean)?.[1]) : undefined;
  const missing = reportCount(new RegExp(`\\b(?:missing (${number})|(${number}) (?:\\p{L}+ )?(?:is |are |was |were )?missing)\\b`, 'u').exec(clean)?.slice(1).find(Boolean));
  const deliveredContext = /\b(?:order|robot|delivery|received|delivered|brought|arrived|got|items?)\b/u.test(normalize(text));
  if (!deliveredContext) return;
  const wrong = /\b(?:wrong|incorrect|someone elses|different item)\b/u.test(clean) ||
    /\b(?:brought|delivered|received|got)\b.*\binstead of\b/u.test(clean);
  const category = wrong ? 'wrong-items' :
    /\b(?:damaged|crushed|spilled|leaking|broken|torn|unsealed)\b/u.test(clean) ? 'damaged-items' :
      received !== undefined || missing !== undefined || /\b(?:missing|left out|short of)\b/u.test(clean) ? 'missing-items' :
        /\b(?:incomplete|only part of|didnt get (?:all|everything)|did not receive (?:all|everything))\b/u.test(clean) ? 'incomplete-delivery' : undefined;
  if (category) return { source, report: text, category, received, missing };
}

function readAmendment(input: Input): Amendment | undefined {
  const { clean, text, draftOpen } = input;
  const explicitSaved = /\b(?:saved order|confirmed order|existing order|the order i|i (?:just |already )?ordered|already (?:placed|confirmed)|order (?:number|ref))\b/u.test(clean) || input.explicitRefs.length > 0;
  const saved = explicitSaved || /\bmy (?:current )?order\b/u.test(clean);
  if (draftOpen && !explicitSaved) return;
  const change = /\b(?:change|amend|edit|update|replace|swap|switch)\s+(.+?)\s+(?:to|with|for)\s+(.+)$/iu.exec(text.trim());
  if (change) {
    const source = normalize(change[1]);
    if (/\b(?:room|payment|bill|address)\b/u.test(source)) return;
    const whole = /^(?:(?:my|the|this|that|existing) )?order\b/u.test(source);
    if (whole || catalogMentions(change[1], input.menu).length) {
      const absolute = reportCount(normalize(change[2]));
      return absolute !== undefined && !whole ? { source: change[1], absolute } : { source: change[1], replacement: change[2], whole };
    }
  }
  const more = new RegExp(`\\b(?:(add|remove|subtract|take off) (?:me )?(another|${number})|(${number}) (more|less|fewer))\\b`, 'u').exec(clean);
  if (more && (saved || input.recent || /^\s*(?:actually\s+)?(?:please\s+)?(?:add|remove|make|one more|one less)\b/iu.test(text))) {
    const quantity = more[2] === 'another' ? 1 : reportCount(more[2] ?? more[3]);
    if (quantity) return { source: text, delta: quantity * (more[1] === 'add' || more[4] === 'more' ? 1 : -1) };
  }
  const absolute = new RegExp(`\\b(?:make (?:it|that|them)|change (?:the )?quantity to) (${number})\\b`, 'u').exec(clean);
  const quantity = reportCount(absolute?.[1]) ?? (!draftOpen && input.recent ? input.legacyCount : undefined);
  if (quantity !== undefined && (saved || input.recent || input.focus)) return { source: text, absolute: quantity };
}

export function deliveryProgressRequested(clean: string) {
  return /\b(?:has|is|did|where|when|whats|what is|track|check)\b.*\b(?:robot|delivery|order)\b.*\b(?:set off|coming|started|on (?:its|the) way|departed|left|dispatch(?:ed)?|progress|status|arriv\w*|deliver\w*)\b|\b(?:delivery|order) (?:progress|status)\b/u.test(clean);
}

function readIntent(input: Input): Intent | undefined {
  const { text, clean, legacyIntent } = input;
  if (/\b(?:cancel|pause|close|dismiss) (?:the |my )?(?:payment|checkout)\b/u.test(clean)) return;
  if (/^(?:what (?:did i |have i )(?:just )?order(?:ed)?|what is in my order)$/u.test(clean)) return;
  const issue = readDiscrepancy(text);
  if (issue) return { kind: 'discrepancy', issue };
  const edit = readAmendment(input);
  if (edit) return { kind: 'amend', edit };
  if (!/\b(?:dont|do not|never|not to) (?:cancel|call off)\b/u.test(clean) && (legacyIntent === 'cancel' || /\b(?:cancel|call off)\b/u.test(clean))) {
    return { kind: 'cancel', source: text, all: /\b(?:everything|whatever i ordered|(?:cancel|call off) all$|all (?:of |my |the )?(?:my |the )?orders?|both (?:my |the )?orders?)\b/u.test(clean) };
  }
  const related = /\b(?:order(?:ed)?|delivery|robot|items?|package)\b/u.test(clean) || catalogMentions(text, input.menu).length > 0 ||
    Boolean(input.focus && input.focus.expiresAt > input.now && /\b(?:it|them|that one|still waiting|longer)\b/u.test(clean));
  const delay = related && /\b(?:delay(?:ed)?|taking (?:so )?long|still waiting|waited|not arrived|hasnt arrived|how much longer|a while ago|still isnt here)\b/u.test(clean);
  const tracking = legacyIntent === 'status' || related && /\b(?:where (?:is|are)|wheres|has .* (?:arrived|been delivered)|(?:is|has) .* (?:complete|completed|collected)|robot .* (?:outside|by my door|at my room))\b/u.test(clean);
  if (tracking || delay || deliveryProgressRequested(clean)) return { kind: 'track', source: text, delay, report: delay && /\b(?:report|escalate|tell (?:reception|staff))\b/u.test(clean) };
}

function recordedLines(order: Order, inventory: Inventory, state: StoreState): readonly BillLine[] {
  return order.lines ?? chargeForOrder(state.billing, order.id)?.lines ?? [...itemQuantities(order.items)].map(([itemId, quantity]) => ({
    itemId, quantity, name: inventory.items[itemId]?.englishName ?? itemId, unitPaise: inventory.items[itemId]?.pricePaise ?? 0,
  }));
}

function orderName(order: Order, input: Input) {
  return list.format(recordedLines(order, input.inventory, input.state).map(({ name }) => name.toLowerCase()
    .replace(/\s+bottles?(?:\s+\d+(?:\.\d+)?\s*(?:ml|l))?$/iu, '')));
}

function selectedFocus(input: Input) {
  const focus = input.focus && input.focus.expiresAt > input.now ? input.focus : undefined;
  if (!focus) return;
  const ordinal = /^(?:the |option )?(first|second|third|1|2|3)(?: one| order| please)?$/u.exec(input.clean)?.[1];
  const position = ordinal === 'first' ? 0 : ordinal === 'second' ? 1 : ordinal === 'third' ? 2 : Number(ordinal) - 1;
  if (Number.isInteger(position) && focus.ids[position]) return focus.ids[position];
  const reference = input.orders.filter(({ id }) => focus.ids.includes(id) && input.clean.split(' ').includes(id.slice(0, 8).toLowerCase()));
  if (reference.length === 1) return reference[0].id;
  const ids = catalogMentions(input.text, input.menu).flatMap((item) => item.ids);
  const items = input.orders.filter(({ id, items }) => focus.ids.includes(id) && items.some((item) => ids.includes(item)));
  return items.length === 1 ? items[0].id : undefined;
}

function resolveOrders(intent: Intent, input: Input, focusId?: string) {
  const source = intent.kind === 'amend' ? intent.edit.source : intent.kind === 'discrepancy' ? intent.issue.source : intent.source;
  const refs = [...input.explicitRefs];
  const short = /\border (?:number |ref )?([a-f0-9]{8,})(?:\b|$)/iu.exec(input.text)?.[1];
  if (short) refs.push(short);
  if (refs.length) return input.orders.filter(({ id }) => refs.some((ref) => id.toLowerCase().startsWith(ref.toLowerCase())));
  if (focusId) return input.orders.filter(({ id }) => id === focusId);
  const identifiers = catalogMentions(source, input.menu).flatMap((item) => item.ids);
  const matching = identifiers.length ? input.orders.filter(({ items }) => items.some((id) => identifiers.includes(id))) : input.orders;
  if (intent.kind === 'cancel' && intent.all) return matching.filter(guestOrderActive);
  const ordered = [...matching].reverse().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (intent.kind === 'amend' && !identifiers.length && input.recent && matching.some(({ id }) => id === input.recent?.id)) {
    return [matching.find(({ id }) => id === input.recent?.id)!];
  }
  const recent = /\b(?:just ordered|last order|most recent|latest|i just got)\b/u.test(input.clean) || intent.kind === 'amend' && !identifiers.length && input.legacyCount;
  if (recent && ordered.length) return [ordered[0]];
  if (!identifiers.length && /\b(?:it|that order|this order)\b/u.test(input.clean)) {
    const previous = input.focus?.expiresAt && input.focus.expiresAt > input.now && input.focus.ids.length === 1 ? input.focus.ids[0] : undefined;
    const focused = ordered.find(({ id }) => id === previous);
    if (focused) return [focused];
  }
  const preferred = intent.kind === 'discrepancy' ? ordered.filter((order) => guestCollectionRecorded(order) || orderPhase(order.phase) === 'ARRIVED') :
    ordered.filter(guestOrderActive);
  return preferred.length ? preferred : ordered;
}

function amend(order: Order, change: Amendment, input: Input): Outcome {
  const reason = guestAmendmentBlock(order, input.state.billing);
  const replacement = change.replacement && orderRequest(`Send ${change.replacement}`, input.menu);
  const requested = replacement && replacement.kind === 'order' && !replacement.incomplete ? replacement.lines : undefined;
  const replacementNames = requested?.every(({ ids }) => ids.length === 1) ? requested.map(({ ids }) => input.inventory.items[ids[0]]?.englishName.toLowerCase()).filter(Boolean) : [];
  const label = orderName(order, input);
  if (reason) return { spoken: `Your ${label} is ${reason}, so I cannot amend that order.${replacementNames.length ?
    ` I can help you place a separate order for ${list.format(replacementNames)}.` : ''}`, link: fleetLink(order.id) };
  if (/\b(?:if|unless|otherwise)\b/u.test(input.clean)) return { spoken: 'Please confirm which change you want to make to the saved order first.', status: 'missing' };
  const counts = itemQuantities(order.items);
  const sourceIds = catalogMentions(change.source, input.menu).flatMap((item) => item.ids);
  const matching = [...counts.keys()].filter((id) => !sourceIds.length || sourceIds.includes(id));
  if (!change.whole && matching.length !== 1) return { spoken: 'Which item in the saved order would you like to change?', status: 'missing' };
  if (change.replacement && (!requested?.length || requested.some(({ ids }) => ids.length !== 1))) {
    return { spoken: 'Which exact product would you like in the amended order?', status: 'missing' };
  }
  const [item] = matching;
  if (change.whole) counts.clear();
  if (requested) {
    if (!change.whole) counts.delete(item);
    const mentioned = catalogMentions(change.replacement!, input.menu);
    for (const [index, line] of requested.entries()) {
      const qty = !change.whole && requested.length === 1 && !mentioned[index]?.explicitQuantity ?
        itemQuantities(order.items).get(item)! : line.quantity;
      counts.set(line.ids[0], (counts.get(line.ids[0]) ?? 0) + qty);
    }
  } else {
    const qty = change.absolute ?? (counts.get(item)! + (change.delta ?? 0));
    if (qty < 0) return { spoken: 'The saved order contains fewer items than that. How many would you like to keep?', status: 'missing' };
    if (qty) counts.set(item, qty);
    else counts.delete(item);
  }
  const count = [...counts.values()].reduce((sum, qty) => sum + qty, 0);
  if (!count || count > 250) return { spoken: count ? 'An order can contain up to 250 items.' : 'That would empty the order. Ask me to cancel it instead.', status: 'missing' };
  const units = [...counts].flatMap(([id, qty]) => Array<string>(qty).fill(id));
  const revised = amendOrderStock(input.inventory, order.id, input.at, order.items, units);
  if (!revised) return { spoken: 'The requested change isn’t available in current stock. Your saved order is unchanged.', status: 'failed' };
  const current = recordedLines(order, input.inventory, input.state);
  if (sameLines(current, revised.lines)) return { spoken: 'Your saved order already contains those items and quantities.' };
  const total = formatINR(lineTotal(revised.lines));
  const addition = change.delta === 1 && input.inventory.items[item] ? `Adding another ${spokenItemName(input.inventory.items[item]).toLowerCase()} will update the total to ${total}.` :
    `Changing it to ${speakOrder(revised.lines, input.menu)} will update the total to ${total}.`;
  return { spoken: `Your current order contains ${speakOrder(current, input.menu)} for ${formatINR(Math.round(order.total * 100))}. ${addition} Shall I make this change?`,
    proposal: { actions: [{ type: 'AMEND_ORDER', id: order.id, items: units, expectedLines: revised.lines, at: input.at }], watched: [order],
      receipts: [{ tab: 'orders', reference: order.id, title: 'Order amended', detail: `${displayOrderItems({ items: units, lines: revised.lines })}, ${total}` }],
      success: 'Order updated.' } };
}

function cancel(orders: Order[], all: boolean, input: Input): Outcome {
  const eligible = orders.filter((order) => !guestCancellationBlock(order, input.state.billing));
  const describe = (order: Order) => `${orderName(order, input)} order ${guestCancellationBlock(order, input.state.billing) ??
    (orderPhase(order.phase) === 'COLLECTING' ? 'awaiting loading' : 'awaiting preparation')}`;
  const items = list.format(orders.map((order) => `a ${describe(order)}`));
  if (!eligible.length) return { spoken: `I can see ${items}. Please contact reception about cancelling ${orders.length === 1 ? 'that order' : 'those orders'}.` };
  const summary = all ? `You have ${countWords(orders.length)} active ${orders.length === 1 ? 'order' : 'orders'}: ${items}. ` : '';
  const name = list.format(eligible.map((order) => `the ${orderName(order, input)} order`));
  return { spoken: `${summary}Would you like to cancel ${name}?`, proposal: {
    actions: eligible.map(({ id }) => ({ type: 'CANCEL_ORDER', id, at: input.at })), watched: eligible,
    receipts: eligible.map((order) => ({ tab: 'orders', reference: order.id, title: 'Order cancelled', detail: displayOrderItems(order) })),
    success: eligible.length === 1 ? 'Your order was cancelled.' : 'Your selected orders were cancelled.',
  } };
}

function track(order: Order, delay: boolean, input: Input): Outcome {
  if (order.phase !== 'CANCELLED' && order.serviceProgress?.length) {
    const progress = order.serviceProgress.map(task =>
      `${task.department === 'FNB' ? 'Food and Beverage' : 'Housekeeping'} is ${task.status.toLowerCase()}${task.delayed && task.status !== 'Completed' ? ' and overdue' : ''}.`);
    return { spoken: progress.join(' '),
      link: fleetLink(order.serviceProgress.find(task => task.status === 'Awaiting collection')?.id ?? order.id) };
  }
  const { state } = input;
  const phase = orderPhase(order.phase);
  const name = orderName(order, input);
  let spoken: string;
  if (order.ros?.stage === 'recovery' && !guestCollectionRecorded(order)) {
    const willRetry = /\bwaiting to retry\b/iu.test(order.ros.reason ?? '');
    spoken = willRetry ? 'The delivery is interrupted, and the robot controller reports it is waiting to retry. I don’t have a confirmed arrival time.' :
      'The delivery is interrupted and needs staff review. Please check My Fleet or contact reception.';
  } else if (phase === 'ARRIVED' && !guestCollectionRecorded(order) && !needsRecovery(order)) {
    spoken = `Your order has arrived outside Room ${order.room}, but collection has not yet been confirmed. Please collect your items and confirm receipt through My Fleet.`;
  } else if (guestCollectionRecorded(order) && phase !== 'CANCELLED') {
    const journey = phase === 'RETURNING' || phase === 'PARKING' ? ' The robot is returning to its dock.' :
      phase === 'DONE' ? ' Delivery is complete.' : '';
    spoken = `Collection of your ${name} order has been confirmed.${journey} You can see the record in My Fleet.`;
  } else if (phase === 'QUEUED' && !order.assignment && chargeForOrder(state.billing, order.id)?.status !== 'choice') {
    const ready = input.fleet ? input.fleet.some(r => r.available && r.id === robotForRoom(order.room)) :
      robotRoster.some(({ id }) => !state.orders.some(({ assignment }) => assignment?.robotId === id));
    const groundFloor = Boolean(input.fleet || state.simulation);
    const routed = groundFloor ? hasDeliveryRoute(order.room) : hasRobotRoute(order.room);
    const status = !routed ? 'waiting for staff to arrange delivery' : order.fulfillmentIssue ? 'awaiting staff review' :
      order.claimedBy ? 'being prepared by staff' : canDispatch(state, order, groundFloor) && !ready ? 'waiting for an available delivery robot' : 'waiting to be assigned a delivery robot';
    spoken = `Your ${name} order is currently ${status}.${delay ? ' I’m sorry for the wait.' : ''} You can follow its progress in My Fleet.`;
  } else {
    const status = guestOrderStatus(order, state.billing);
    const motion = order.ros && input.fleet?.find(({ id, room }) => id === order.assignment?.robotId && room === order.room)?.motion;
    const statement = chargeForOrder(state.billing, order.id)?.status === 'choice' && phase !== 'CANCELLED' ?
      'Your order is confirmed. Choose how to pay before dispatch.' :
      status === 'On the way' && motion === 'waiting-for-path' ?
      `Your ${name} order is on its way. The robot is temporarily waiting for its path to clear. I don’t have a confirmed arrival time.` :
      status === 'On the way' && motion === 'stationary' ?
        'The robot is currently stopped during delivery. I don’t have a confirmed reason or arrival time.' :
      status === 'On the way' && motion === 'unverified' ?
        `Your ${name} order was last recorded on its way. I can’t verify the robot’s current movement.` :
      status === 'On the way' ? `Your ${name} order is on the way.` : status === 'Being loaded' ?
      `Your ${name} order ${order.assignment?.loadConfirmed ? 'is loaded and preparing to leave' : 'is being prepared for delivery'}.` :
      status === 'Cancelled' ? `Your ${name} order was cancelled.` : status;
    spoken = `${statement}${delay ? ' I’m sorry for the wait.' : ''} You can check My Fleet for the latest recorded status.`;
  }
  return { spoken, link: fleetLink(order.id) };
}

function serviceReport(order: Order, issue: Discrepancy, input: Input): Outcome {
  const phase = orderPhase(order.phase);
  if (issue.category !== 'delivery-delay' && !guestCollectionRecorded(order) && phase !== 'ARRIVED') {
    return { spoken: 'I don’t see a recorded arrival for that order. Please check My Fleet or contact reception if you already received items.', link: fleetLink(order.id) };
  }
  const recorded = recordedLines(order, input.inventory, input.state);
  const ids = catalogMentions(issue.source, input.menu).flatMap((item) => item.ids);
  const matches = recorded.filter(({ itemId }) => !ids.length || ids.includes(itemId));
  const line = matches.length === 1 ? matches[0] : undefined;
  if (issue.category === 'missing-items' && !line && (issue.received !== undefined || issue.missing !== undefined)) {
    return { spoken: 'Which item from that order was missing?', status: 'missing', link: fleetLink(order.id) };
  }
  const expected = line?.quantity;
  const received = issue.received ?? (expected !== undefined && issue.missing !== undefined && issue.missing <= expected ? expected - issue.missing : undefined);
  const deficit = expected !== undefined && received !== undefined && received < expected ? expected - received : undefined;
  const related = { kind: issue.category, orderId: order.id, ...(line && { itemId: line.itemId, expected }), ...(received !== undefined && { received }) };
  const prior = input.state.escalations.find(({ status, fulfillment }) => status !== 'Resolved' && fulfillment?.orderId === order.id &&
    fulfillment.kind === related.kind && fulfillment.itemId === related.itemId);
  if (prior?.id) return { spoken: 'There is already an open service request for that issue.', link: { tab: 'escalations', label: 'View request', reference: prior.id } };
  const unit = line && (input.inventory.items[line.itemId]?.unit ?? 'item');
  const reported = deficit && unit ? `You’re reporting that ${countWords(deficit)} ${unit}${deficit === 1 ? ' is' : 's are'} missing.` :
    issue.category === 'wrong-items' ? 'You’re reporting an incorrect delivery.' : issue.category === 'damaged-items' ? 'You’re reporting damaged items.' :
      received !== undefined ? `You reported receiving ${countWords(received)}. The recorded quantity and your report don’t show a shortage for that item.` :
        'You’re reporting a delivery issue.';
  const record = `Your order records ${speakOrder(line ? [line] : recorded, [])}.`;
  const details = `${record} ${reported}`;
  return { spoken: `I’m sorry about that. ${details} Would you like me to submit a service request ${deficit ? 'for the missing item' + (deficit === 1 ? '' : 's') : 'for this delivery issue'}?`,
    proposal: { actions: [{ type: 'ADD_ESCALATION', escalation: { room: input.room, originalText: issue.report, englishTranslation: details,
      urgency: 'normal', status: 'Open', createdAt: input.at, fulfillment: related } }], watched: [order], receipts: [], success: 'Service request filed.' } };
}

export function guestOrderLifecycle(input: Input): Outcome | undefined {
  const focusId = selectedFocus(input);
  const fresh = readIntent(input);
  const intent = fresh ?? (focusId ? input.focus?.request : undefined);
  if (!intent) return;
  const orders = resolveOrders(intent, input, fresh ? undefined : focusId);
  if (!orders.length) return { spoken: intent.kind === 'cancel' && intent.all ? 'I couldn’t find any active orders for your stay.' : 'I couldn’t find a matching order for your stay.' };
  if (intent.kind === 'cancel' && intent.all) return cancel(orders, true, input);
  if (orders.length !== 1) {
    const choices = orders.slice(0, 5);
    return { spoken: `Which order do you mean? ${choices.map((order, index) => `${index + 1}. ${orderName(order, input)} order ${order.id.slice(0, 8)}.`).join(' ')}`,
      status: 'missing', focus: { ...orderFocus(choices), request: intent } };
  }
  const [order] = orders;
  const contextual = !fresh || !input.explicitRefs.length && /\b(?:that order|this order|that one)\b/u.test(input.clean) &&
    input.focus?.ids.length === 1 && input.focus.ids[0] === order.id;
  const version = input.focus?.versions?.[order.id];
  if (intent.kind !== 'track' && contextual && version && input.focus!.expiresAt > input.now &&
      version !== guestOrderVersion(order, input.state.billing)) {
    return { spoken: 'The order or payment status changed. Please ask for its current status before choosing an action.', status: 'missing',
      focus: { ids: [], expiresAt: input.now } };
  }
  const outcome = intent.kind === 'amend' ? amend(order, intent.edit, input) : intent.kind === 'cancel' ? cancel(orders, false, input) :
    intent.kind === 'discrepancy' ? serviceReport(order, intent.issue, input) : intent.report ?
      serviceReport(order, { source: intent.source, report: input.original, category: 'delivery-delay' }, input) : track(order, intent.delay, input);
  return { ...outcome, focus: orderFocus(orders) };

  function orderFocus(choices: Order[]): Focus {
    return { ids: choices.map(({ id }) => id), expiresAt: input.now + 600_000,
      versions: Object.fromEntries(choices.map(order => [order.id, guestOrderVersion(order, input.state.billing)])) };
  }
}
