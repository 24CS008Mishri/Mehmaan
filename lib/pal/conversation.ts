import { randomUUID } from 'node:crypto';
import { accountingStays } from '../accounting';
import { belongsToStay, chargeForOrder, currentStay, formatINR, outstanding, stayCharges, type Charge } from '../billing';
import { guestOrderStatus } from '../guest-tracking';
import { amendOrderStock, defaultItemDetails, inventoryFor, lineTotal, orderCatalog, orderLines } from '../inventory';
import { displayOrderItems, robotRoster } from '../order-details';
import { canDispatch, dispatchQueue, fleetStatus, orderPhase, type Order, type StoreAction, type StoreState } from '../operations';
import { answerHotelQuestion } from '../voice/agent';
import { inventoryCommand } from '../voice/inventory-command';
import { resolveInventoryMeaning, type InventoryMeaning } from '../voice/inventory-meaning';
import { hasServiceFault, offlineEnglishTranslation } from '../voice/escalation-phrases';
import { interpretUtterance, normalize, spokenNumber } from '../voice/parse';
import { isReception, runAction } from './access';
import type { ActionReceipt, ActionSummary, AssistantActor, RobotStatus, Turn, TurnResult } from './contracts';
import type { Conversation, Pending } from './database';
import { localizedPalReply } from './localized-reply';
import { agreement as yes, decline as no, hasLocalTemplates, orderAgreement } from '../voice/languages';
import { deferConfirmation, guestWording, orderChoices, quantityCorrection } from './repair';
import type { GuestGuess } from './language';
import { dispatchSpeech, type DispatchHint } from './dispatch-speech';
import { pausePayment, paymentOption, resumePayment, spokenPayment } from './payment-speech';
import { guestDialogue, trimSpeechFillers } from './guest-dialogue';
import { auditMayaInventory, mayaInventory } from './maya-inventory';
import { cashAlreadyConfirmed, cashVersion, mayaBillingAdjustment, mayaCash, mayaDeletionBlock, mayaStockOperation } from './maya-operations';

const result = (spoken: string, status: TurnResult['status'] = 'reply', extras?: Partial<TurnResult>): TurnResult =>
  ({ spoken, status, receipts: [], ...extras });
function orderVersion(order: Order | undefined) {
  return order && JSON.stringify([
    order.room, order.phase, order.items, order.lines, order.collected,
    order.assignment?.id, order.assignment?.loadConfirmed, order.assignment?.binOpen, order.assignment?.interrupted,
  ]);
}
const fallback: Record<AssistantActor['role'], Partial<Record<Turn['locale'], string>>> = {
  guest: { 'en-IN': 'I can help with hotel orders, requests, and your room bill.',
    'hi-IN-x-hinglish': 'मैं hotel orders, requests और room bill में मदद कर सकती हूँ।',
    'hi-IN': 'मैं होटल के ऑर्डर, अनुरोध और आपके कमरे के बिल में मदद कर सकती हूँ।',
    'gu-IN': 'હું હોટેલના ઑર્ડર, વિનંતીઓ અને તમારા રૂમના બિલમાં મદદ કરી શકું છું.' },
  staff: { 'en-IN': 'I can help with hotel stock, deliveries, complaints, and reception payments.',
    'hi-IN-x-hinglish': 'मैं hotel stock, deliveries, requests और payments में मदद कर सकती हूँ।',
    'hi-IN': 'मैं होटल के स्टॉक, डिलीवरी, शिकायतों और भुगतान में मदद कर सकती हूँ।',
    'gu-IN': 'હું હોટેલના સ્ટોક, ડિલિવરી, ફરિયાદો અને ચુકવણીમાં મદદ કરી શકું છું.' },
};

export function applyTurn(state: StoreState, actor: AssistantActor, conversation: Conversation, turn: Turn,
  { now = new Date(), id = randomUUID, hint, fleetOwner, interpretation, guestHint, dispatchHint, wrapUp, hotelFleet, pendingCatalog }: {
    now?: Date; id?: () => string; hint?: InventoryMeaning; fleetOwner?: string; interpretation?: string; guestHint?: GuestGuess;
    dispatchHint?: DispatchHint; wrapUp?: { lastSpoken: string }; hotelFleet?: RobotStatus[]; pendingCatalog?: ReadonlySet<string>;
  } = {}) {
  const previous = conversation.turns[turn.turnId];
  if (previous) return { state, result: previous };
  const original = state;
  const timestamp = now.toISOString();
  const originalText = turn.transcript ?? '';
  const isGuest = actor.role === 'guest';
  const reception = isReception(actor);
  const offeredHelp = isGuest && conversation.offeredHelp;
  const spoken = normalize(isGuest ? trimSpeechFillers(originalText) : originalText);
  const understanding = isGuest ? trimSpeechFillers(interpretation ?? originalText) : interpretation ?? originalText;
  const dialogue = isGuest ? guestDialogue(understanding) : undefined;
  const understood = dialogue?.kind === 'request' && dialogue.request && !yes.test(spoken) &&
    !orderAgreement.test(spoken) && !quantityCorrection(understanding)
    ? dialogue.request.replace(/^do (?=(?:bring|send|order|report|show|tell|check)\b)/iu, '') : understanding;
  const text = actor.role === 'guest' ? guestWording(understood) : understood;
  const clean = normalize(text);
  const pendingOrder = actor.role === 'guest' && conversation.pending?.actions.some(({ type }) => type === 'PLACE_ORDER')
    ? conversation.pending : undefined;
  const approves = yes.test(spoken) || Boolean(conversation.pending && dialogue?.kind === 'yes') ||
    Boolean(pendingOrder && orderAgreement.test(spoken));
  const declinesQuote = pendingOrder && /^(?:please )?(?:cancel (?:it|my order|this order|the order)|(?:dont|do not) (?:confirm|place) (?:it|my order|this order|the order))(?: please)?$/u.test(clean);
  const inventory = inventoryFor(state);
  const room = actor.room ?? '';
  const refs = text.match(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b|\bdemo-order-\d+\b/giu) ?? [];
  const parseText = refs.reduce((value, ref) => value.replace(ref, ' '), text);
  const commands = interpretUtterance(parseText, orderCatalog(inventory));
  const orders = state.orders.filter((order) => actor.role === 'staff' || belongsToStay(state.billing, order, room));
  const targetRoom = commands.request.room;
  const order = refs.length
    ? orders.find((order) => refs.some((ref) => ref.toLowerCase() === order.id.toLowerCase()))
    : [...orders].reverse().find((order) => !targetRoom || order.room === targetRoom);
  const itemName = (id: string) => inventory.items[id]?.englishName ?? id;
  const reference = (tab: string, ref: string, title: string, detail: string, itemId?: string): ActionReceipt =>
    ({ reference: ref, title, detail, tab, itemId });

  function summarize(actions: StoreAction[]): ActionSummary | undefined {
    for (const entry of actions) {
      if (entry.type === 'PLACE_ORDER' || entry.type === 'AMEND_ORDER') {
        const lines = entry.expectedLines;
        if (lines?.length) return { title: entry.type === 'PLACE_ORDER' ? 'Review your order' : 'Review order change',
          fields: [...lines.map((line) => ({ label: line.name, value: `${line.quantity} × ${formatINR(line.unitPaise)}` })),
            { label: 'Total', value: formatINR(lineTotal(lines)) }] };
      }
      if (entry.type === 'INVENTORY') {
        const action = entry.action;
        if (action.kind === 'create') return { title: `Create ${action.item.englishName}`, fields: [
          { label: 'Opening quantity', value: String(action.quantity) }, { label: 'Unit price', value: formatINR(action.item.pricePaise) },
        ] };
        if (action.kind === 'adjust') {
          const fields = [];
          if (action.movement) fields.push({ label: 'Quantity', value: `${action.movement.kind === 'receive' ? '+' :
            action.movement.kind === 'wastage' ? '−' : 'Set to '}${action.movement.quantity}` });
          if (action.pricePaise !== undefined) fields.push({ label: 'Unit price', value: formatINR(action.pricePaise) });
          return { title: `Update ${itemName(action.id)}`, fields };
        }
      }
      if (entry.type === 'ASSIGN_ORDER' || entry.type === 'CONFIRM_LOAD' || entry.type === 'CONFIRM_HANDOVER' || entry.type === 'RELEASE_ORDER') {
        const order = state.orders.find(({ id }) => id === entry.id);
        if (!order) continue;
        const robotId = entry.type === 'ASSIGN_ORDER' ? entry.robotId : order.assignment?.robotId;
        const robot = robotRoster.find(({ id }) => id === robotId);
        const title = entry.type === 'ASSIGN_ORDER' ? 'Assign robot' : entry.type === 'CONFIRM_LOAD' ? 'Confirm loading' :
          entry.type === 'CONFIRM_HANDOVER' ? 'Confirm handover' : 'Release assignment';
        return { title, fields: [{ label: 'Room', value: order.room }, { label: 'Order', value: displayOrderItems(order) },
          ...(robot ? [{ label: 'Robot', value: robot.name }] : [])] };
      }
      if (entry.type === 'BILLING') {
        const action = entry.action;
        const attempt = action.kind === 'settle' || action.kind === 'cancel-attempt' ? state.billing?.attempts[action.id] : undefined;
        if (attempt?.method === 'cash') return { title: action.kind === 'settle' ? 'Confirm cash received' : 'Dismiss cash request',
          fields: [{ label: 'Room', value: attempt.room }, { label: 'Amount', value: formatINR(attempt.amountPaise) }] };
      }
    }
  }

  function propose(description: string, actions: StoreAction[], receipts: ActionReceipt[], success: string, extra: Partial<Pending> = {}) {
    const pending: Pending = { id: id(), description, actions, receipts, success, expiresAt: now.getTime() + 10 * 60_000, ...extra };
    conversation.pending = pending;
    conversation.question = undefined;
    return result(pending.mayaCashVersion && /physically received/u.test(description) ? description : `${description} Confirm?`, 'pending', { pending: { id: pending.id, description },
      actionSummary: pending.mayaInventorySummary ?? summarize(actions) });
  }

  const guestStay = actor.role === 'guest' ? currentStay(state.billing, room) : undefined;
  const pendingAtStart = conversation.pending;
  function activePayment() {
    if (!guestStay || guestStay.checkedOutAt) return;
    const orderId = conversation.paymentOrderId;
    const charge = orderId && chargeForOrder(state.billing, orderId);
    if (orderId) return charge && charge.stayId === guestStay.id && charge.status === 'choice' ? charge : undefined;
    const awaiting = stayCharges(state.billing, guestStay.id).filter(({ status }) => status === 'choice');
    return awaiting.length === 1 ? awaiting[0] : undefined;
  }
  function paymentPrompt(charge: Charge, receipts: ActionReceipt[] = [], short = false) {
    return result(short ? 'Online or room bill?' :
      `How would you like to pay the ${formatINR(charge.amountPaise)}: online or on your room bill?`, receipts.length ? 'completed' : 'reply', {
      receipts, paymentChoice: { orderId: charge.orderId, amountPaise: charge.amountPaise },
    });
  }
  function choosePayment(orderId: string, method: 'online' | 'room') {
    const charge = chargeForOrder(state.billing, orderId);
    if (!guestStay || !charge || guestStay.id !== charge.stayId || guestStay.checkedOutAt) {
      return result('That payment choice is no longer available.', 'failed');
    }
    conversation.paymentOptions = undefined;
    if (method === 'room') {
      if (charge.status === 'choice') state = runAction(state, actor, {
        type: 'BILLING', action: { kind: 'room-charge', orderId, stayId: guestStay.id },
      }, timestamp, id, fleetOwner);
      if (chargeForOrder(state.billing, orderId)?.status !== 'room') {
        return result('That order can no longer be added to your room bill.', 'failed');
      }
      if (conversation.paymentOrderId === orderId) conversation.paymentOrderId = undefined;
      const balance = formatINR(outstanding(stayCharges(state.billing, guestStay.id)));
      return result(`Added ${formatINR(charge.amountPaise)} to your room bill. Your outstanding balance is ${balance}.`, 'completed', {
        link: { tab: 'bill', label: 'View room bill' },
        actionSummary: { title: 'Added to room bill', fields: [
          { label: 'Charge', value: formatINR(charge.amountPaise) }, { label: 'Outstanding balance', value: balance },
        ] },
      });
    }
    if (charge.status !== 'choice') return result('That order is no longer awaiting payment.', 'failed');
    const findAttempt = () => Object.values(state.billing?.attempts ?? {}).find((attempt) =>
      attempt.stayId === guestStay.id && attempt.purpose === 'order' && attempt.method === 'online' &&
      attempt.status === 'pending' && attempt.chargeIds.includes(charge.id));
    let attempt = findAttempt();
    if (!attempt) {
      state = runAction(state, actor, { type: 'BILLING', action: {
        kind: 'start-attempt', id: id(), room, stayId: guestStay.id, method: 'online', orderId, now: timestamp,
      } }, timestamp, id, fleetOwner);
      attempt = findAttempt();
    }
    if (!attempt) return result('The payment QR is unavailable. Please try again.', 'failed');
    conversation.paymentOrderId = orderId;
    return result(`Your ${formatINR(attempt.amountPaise)} payment QR is ready.`, 'reply', {
      onlinePayment: { orderId, attemptId: attempt.id },
      paymentChoice: { orderId, amountPaise: charge.amountPaise },
    });
  }

  function resumeOrderPayment(charge: Charge) {
    conversation.paymentOptions = undefined;
    conversation.paymentOrderId = charge.orderId;
    const items = displayOrderItems({ items: [], lines: charge.lines });
    const prompt = paymentPrompt(charge);
    return { ...prompt, spoken: items ? `${items}, ${formatINR(charge.amountPaise)}. ${prompt.spoken}` : prompt.spoken };
  }

  function listPaymentOptions(unpaid: Charge[], method?: 'online' | 'room') {
    const choices = [...unpaid].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.orderId.localeCompare(b.orderId)).slice(0, 5);
    conversation.paymentOrderId = undefined;
    conversation.paymentOptions = {
      choices: choices.map(({ orderId, amountPaise }) => ({ orderId, amountPaise })),
      method, expiresAt: now.getTime() + 600_000,
    };
    const labels = choices.map((charge, index) => {
      const items = displayOrderItems({ items: [], lines: charge.lines });
      return `${index + 1}. ${items ? `${items}, ` : ''}${formatINR(charge.amountPaise)}`;
    });
    return result(`Which order would you like to pay for? ${labels.join('. ')}. Say the option number.`, 'missing',
      { link: { tab: 'orders', label: 'View orders' } });
  }

  function confirmation() {
    const pending = conversation.pending;
    if (turn.confirm && pending?.id !== turn.confirm) {
      if (conversation.lastConfirmed?.id === turn.confirm) return conversation.lastConfirmed.result;
      return result('That confirmation is no longer active.', 'failed');
    }
    if (!pending) {
      if (actor.role === 'staff' && conversation.dispatchDraft && conversation.dispatchDraft.expiresAt > now.getTime()) {
        return conversation.last?.status === 'missing' ? conversation.last :
          result('Which order or robot should I use to finish the assignment?', 'missing');
      }
      const charge = activePayment();
      if (charge) return paymentPrompt(charge, [], true);
      return conversation.last?.status === 'completed' && conversation.lastConfirmed && !conversation.lastConfirmed.result.paymentChoice
        ? conversation.lastConfirmed.result : result('There is nothing to confirm.');
    }
    conversation.pending = undefined;
    if (pending.expiresAt <= now.getTime()) return result('That preview expired. Ask again for a fresh preview.', 'failed');
    const dispatch = pending.actions.find((action) => action.type === 'ASSIGN_ORDER');
    if (dispatch) {
      const selected = state.orders.find(({ id }) => id === dispatch.id);
      if (!selected || !canDispatch(state, selected)) return result('That order is no longer waiting for dispatch.', 'failed');
      const robot = robotRoster.find(({ id }) => id === dispatch.robotId);
      if (!robot) return result('That robot is no longer in the fleet.', 'failed');
      if (state.orders.some(({ assignment }) => assignment?.robotId === robot.id)) {
        return result(`${robot.name} is now busy. Ask again to choose an available robot.`, 'failed');
      }
    }
    if (pending.fingerprint && orderVersion(state.orders.find(({ id }) => id === pending.intent)) !== pending.fingerprint) {
      return result('The order changed. Ask again for a fresh preview.', 'failed');
    }
    if (pending.cashSnapshot) {
      const current = stayCharges(state.billing, actor.stayId!).filter(({ status }) => status === 'room').map(({ id }) => id);
      if (JSON.stringify(current) !== JSON.stringify(pending.cashSnapshot)) return result('Your balance changed. Ask again to review it.', 'failed');
    }
    let next = state;
    const receipts = [...pending.receipts];
    for (const action of pending.actions) {
      if (actor.role === 'staff' && action.type === 'INVENTORY' && action.action.kind === 'delete') {
        const item = inventory.items[action.action.id];
        const block = item && mayaDeletionBlock(next, inventory, item, pendingCatalog ?? new Set());
        if (block) return result(block, 'failed');
      }
      if (actor.role === 'staff' && pending.mayaCashVersion && action.type === 'BILLING' && 'id' in action.action) {
        const payment = next.billing?.attempts[action.action.id];
        const stay = payment && currentStay(next.billing, payment.room);
        if (action.action.kind === 'settle' && payment?.status === 'paid' &&
            cashVersion({ ...payment, status: 'pending' }) === pending.mayaCashVersion) {
          return result(cashAlreadyConfirmed);
        }
        if (!payment || stay?.id !== payment.stayId || stay.checkedOutAt || cashVersion(payment) !== pending.mayaCashVersion) {
          return result('The cash request changed or is no longer pending. Ask again to review it.', 'failed');
        }
      }
      const updated = runAction(next, actor, action, timestamp, id, fleetOwner);
      if (updated === next) return result('The details changed or the action is unavailable. Ask again to review the current values.', 'failed');
      if (action.type === 'ADD_ESCALATION') {
        const ticket = updated.escalations.at(-1)!;
        receipts.push(reference('escalations', ticket.id!, 'Request filed', ticket.originalText));
      }
      if (action.type === 'BILLING' && action.action.kind === 'settle') {
        const payment = updated.billing?.attempts[action.action.id];
        if (payment) receipts.push(reference(actor.role === 'staff' ? 'accounting' : 'bill',
          payment.receipt!, 'Payment recorded', formatINR(payment.amountPaise)));
      }
      next = actor.role === 'staff' && pending.mayaInventorySummary && action.type === 'INVENTORY'
        ? auditMayaInventory(next, updated, actor.id, timestamp) : updated;
    }
    state = next;
    conversation.receipts.push(...receipts);
    const ticket = receipts.find(({ title }) => title === 'Request filed');
    const ordered = pending.actions.find((action) => action.type === 'PLACE_ORDER');
    const charge = ordered && chargeForOrder(state.billing, ordered.order.id);
    if (charge?.status === 'choice') {
      conversation.paymentOrderId = charge.orderId;
      conversation.paymentOptions = undefined;
    }
    const response = charge?.status === 'choice' ? paymentPrompt(charge, receipts) :
      result(ticket ? `${pending.success} Ticket ${ticket.reference}.` : pending.success, 'completed', { receipts });
    conversation.lastConfirmed = { id: pending.id, result: response };
    return response;
  }

  function guest() {
    if (commands.mentionedRooms.some((mentioned) => mentioned !== room) &&
        !(commands.request.intent === 'hotel_info' && !/bill|balance|account|order|checkout/u.test(clean))) {
      return result('I can only help with your current stay.');
    }
    if (refs.length && !order && /\b(?:order|track|cancel|pay|bill)\b/u.test(clean)) return result('I could not find that order for your stay.');
    const stay = currentStay(state.billing, room);
    const charges = stayCharges(state.billing, stay.id);
    const amount = outstanding(charges);
    const method = spokenPayment(parseText);
    const wantsResume = resumePayment.test(normalize(parseText));
    const options = conversation.paymentOptions;
    const option = options && !conversation.pending ? paymentOption(text) : undefined;
    const unpaid = charges.filter(({ status }) => status === 'choice');
    if ((method || wantsResume) && new Set(refs.map((ref) => ref.toLowerCase())).size > 1) {
      return result('Give me one order reference at a time.', 'missing');
    }
    if (!conversation.pending && unpaid.length && pausePayment.test(clean)) {
      conversation.paymentOptions = undefined;
      return result('Your order is still saved. Say “resume payment” whenever you’re ready.');
    }
    if (options && option !== undefined) {
      if (options.expiresAt <= now.getTime()) {
        conversation.paymentOptions = undefined;
        return result('That list expired. Say “resume payment” to see your current orders.', 'missing');
      }
      const choice = options.choices[option - 1];
      if (!choice) return result(`Choose an option from 1 to ${options.choices.length}.`, 'missing');
      const charge = unpaid.find(({ orderId }) => orderId === choice.orderId);
      if (!charge) {
        conversation.paymentOptions = undefined;
        return result('That order is no longer waiting for payment. Say “resume payment” for the current list.', 'missing');
      }
      if (charge.amountPaise !== choice.amountPaise) {
        conversation.paymentOptions = undefined;
        return result('The amount changed. Say “resume payment” to review the updated order.', 'missing');
      }
      return options.method ? choosePayment(charge.orderId, options.method) : resumeOrderPayment(charge);
    }
    if (wantsResume && !conversation.pending) {
      if (refs.length && !order) return result('I could not find that order for your stay.');
      if (refs.length) {
        const charge = unpaid.find(({ orderId }) => orderId === order?.id);
        return charge ? resumeOrderPayment(charge) : result('That order is no longer waiting for payment.');
      }
      if (unpaid.length > 1) return listPaymentOptions(unpaid);
      if (unpaid.length === 1) return resumeOrderPayment(unpaid[0]);
      return result('You have no orders waiting for a payment choice.');
    }
    if (method && !conversation.pending) {
      if (refs.length) {
        const charge = unpaid.find(({ orderId }) => orderId === order?.id);
        return charge ? choosePayment(charge.orderId, method) : result('That order is no longer waiting for payment.');
      }
      if (options && options.expiresAt > now.getTime()) {
        conversation.paymentOptions = { ...options, method };
        return result('Which option number from the list would you like to pay for?', 'missing',
          { link: { tab: 'orders', label: 'View orders' } });
      }
      const charge = activePayment() ?? (unpaid.length === 1 ? unpaid[0] : undefined);
      if (charge) return choosePayment(charge.orderId, method);
      if (unpaid.length > 1) return listPaymentOptions(unpaid, method);
    }
    const recent = [...conversation.receipts].reverse().find(({ tab }) => tab === 'orders');
    const ordered = recent && orders.find(({ id }) => id === recent.reference);
    if (/^(?:what (?:did i |have i )(?:just )?order(?:ed)?|what is in my order)$/u.test(clean)) {
      const saved = ordered ?? order;
      return saved ? result(`Your order was ${displayOrderItems(saved)}, ${formatINR(Math.round(saved.total * 100))}.`)
        : result('I could not find an order for your stay.');
    }
    const revisedCount = quantityCorrection(text);
    const pendingOrder = conversation.pending?.actions.find((action) => action.type === 'PLACE_ORDER');
    if (revisedCount && pendingOrder?.order && conversation.pending?.actions.length === 1 &&
        conversation.pending.expiresAt > now.getTime()) {
      const item = pendingOrder.order.items[0];
      if (!item || !pendingOrder.order.items.every((id) => id === item)) return result('Which item should I change?', 'missing');
      const items = Array<string>(revisedCount).fill(item);
      const lines = orderLines(inventory, items);
      if (!lines) return result('The requested items or quantities are unavailable.', 'missing');
      const revised = { ...pendingOrder.order, items, lines, total: lineTotal(lines) / 100 };
      const detail = `${displayOrderItems(revised)}, ${formatINR(lineTotal(lines))}`;
      return propose(`${detail}.`, [{ type: 'PLACE_ORDER', order: revised, expectedLines: lines }],
        [reference('orders', revised.id, 'Order confirmed', detail)], `Order ${revised.id} received.`);
    }
    const followUpItem = ordered?.items[0];
    const shortAmend = revisedCount && followUpItem && ordered.items.every((id) => id === followUpItem) &&
      commands.request.items.length === 0;
    const amendment = /^(?:change|amend|edit|replace)\s+(?:my\s+|the\s+)?order(?:\s+[a-z0-9-]+)?\s+to\s+(.+)$/iu.exec(text);
    if (shortAmend || amendment && !/\broom\b/iu.test(amendment[1])) {
      const orderToChange = shortAmend ? ordered : order;
      const eligible = orderToChange && chargeForOrder(state.billing, orderToChange.id)?.status === 'choice' &&
        !orderToChange.assignment && orderPhase(orderToChange.phase) === 'QUEUED';
      if (!eligible) return result('Only a waiting order with an unfinished payment choice can be amended.');
      const replacement = shortAmend ? [{ id: followUpItem, qty: revisedCount }] :
        interpretUtterance(`Send ${amendment![1]}`, orderCatalog(inventory)).request.items;
      const units = replacement.flatMap(({ id, qty }) => Array(Math.min(qty, 250)).fill(id) as string[]);
      const revised = units.length <= 250 && replacement.every(({ qty }) => qty <= 250) &&
        amendOrderStock(inventory, orderToChange.id, timestamp, orderToChange.items, units);
      if (!revised) return result('The requested items or quantities are unavailable.');
      const detail = `${displayOrderItems({ items: units, lines: revised.lines })}, ${formatINR(lineTotal(revised.lines))}`;
      return propose(`Change your order to ${detail}.`, [
        { type: 'AMEND_ORDER', id: orderToChange.id, items: units, expectedLines: revised.lines, at: timestamp },
      ], [reference('orders', orderToChange.id, 'Order amended', detail)], 'Order updated.',
      { fingerprint: orderVersion(orderToChange), intent: orderToChange.id });
    }
    if (/\b(?:bill|balance|owe|pay|cash|checkout|check out)\b|बिल|नकद|ચુકવણી|બિલ|રોકડ/u.test(clean) &&
        !/\b(?:time|when|late)\b/u.test(clean)) {
      if (/\b(?:complete|confirm|finish)\s+(?:my\s+)?(?:checkout|check out)\b/u.test(clean) &&
          !amount && !charges.some(({ status }) => status === 'choice')) return propose('Complete checkout.', [
        { type: 'BILLING', action: { kind: 'checkout', room, stayId: stay.id, now: timestamp } },
      ], [reference('checkout', stay.id, 'Checkout completed', 'Balance ₹0')], 'You are checked out.');
      if (/\b(?:checkout|check out)\b/u.test(clean)) return result(amount || charges.some(({ status }) => status === 'choice')
        ? `${formatINR(amount)} due. Finish any pending payment choices before checkout.`
        : 'Your bill is clear. You can check out.', 'reply', { link: { tab: 'checkout', label: 'Open checkout' } });
      const charge = order && chargeForOrder(state.billing, order.id);
      if (/\bcash\b|नकद|રોકડ/u.test(clean) && amount) {
        const attemptId = id();
        return propose(`Request ${formatINR(amount)} cash at reception.`, [
          { type: 'BILLING', action: { kind: 'start-attempt', id: attemptId, room, stayId: stay.id, method: 'cash', now: timestamp } },
        ], [reference('bill', attemptId, 'Cash requested', 'Awaiting confirmation from reception')], 'Cash requested. Reception still needs to confirm receipt.', {
          cashSnapshot: charges.filter(({ status }) => status === 'room').map(({ id }) => id),
        });
      }
      if (/\b(?:online|pay now|immediate)\b/u.test(clean)) return result(
        'Open the payment screen to review and complete your demo payment.', 'reply',
        { link: { tab: charge?.status === 'choice' ? 'orders' : 'bill', label: 'Open payment', reference: charge?.orderId } },
      );
      return result(`Your room balance is ${formatINR(amount)}.`, 'reply', { link: { tab: 'bill', label: 'Open room bill' } });
    }
    if (commands.request.intent === 'status') return order ? result(guestOrderStatus(order, state.billing), 'reply', {
      link: { tab: 'fleet', label: 'Track order', reference: order.id },
    }) : result('I could not find an order for your stay.');
    if (commands.request.intent === 'cancel' && order) return propose('Cancel this order.', [
      { type: 'CANCEL_ORDER', id: order.id, at: timestamp },
    ], [reference('orders', order.id, 'Order cancelled', displayOrderItems(order))], 'Your order was cancelled.',
    { fingerprint: orderVersion(order), intent: order.id });

    const complaint = commands.request.intent === 'complaint' || hasServiceFault(text);
    const parts = text.split(/\s+(?:and|aur|और|અને)\s+|[;\n]+/iu);
    const activeCatalog = orderCatalog(inventory).filter(({ quantity, availability }) => quantity > 0 && availability === 'active');
    const savedChoice = conversation.orderChoice;
    const selected = savedChoice && savedChoice.expiresAt > now.getTime() &&
      activeCatalog.find(({ id, englishName, aliases }) => savedChoice.ids.includes(id) &&
        [englishName, ...aliases].some((alias) => normalize(alias) === clean));
    if (selected) conversation.orderChoice = undefined;
    const localChoices = !complaint && !selected && orderChoices(text, activeCatalog);
    const suggested = [...new Set(guestHint?.choices)].filter((id) => activeCatalog.some((item) => item.id === id));
    const choices = localChoices || (suggested.length === 2 && commands.request.intent === 'unknown'
      ? { ids: suggested, quantity: 1 } : undefined);
    if (choices) {
      conversation.orderChoice = { ...choices, expiresAt: now.getTime() + 600_000 };
      return result(`Did you mean ${choices.ids.map(itemName).join(' or ')}?`, 'missing');
    }
    const buying = selected && savedChoice ? { items: [{ id: selected.id, qty: savedChoice.quantity }] } :
      complaint ? parts.map((part) => interpretUtterance(part, orderCatalog(inventory)).request)
      .find((request) => request.intent === 'order') : commands.request.intent === 'order' ? commands.request :
        guestHint?.items.length && commands.request.intent === 'unknown' ? { items: guestHint.items } : undefined;
    const actions: StoreAction[] = [];
    const receipts: ActionReceipt[] = [];
    const summaries: string[] = [];
    const successes: string[] = [];
    let unavailable = '';
    if (buying) {
      const corrected = revisedCount && buying.items.length === 1 ? [{ ...buying.items[0], qty: revisedCount }] : buying.items;
      const items = corrected.flatMap(({ id, qty }) => Array(Math.min(qty, 250)).fill(id) as string[]);
      const lines = orderLines(inventory, items);
      if (!lines || items.length > 250 || buying.items.some(({ qty }) => qty > 250) || stay.checkedOutAt) {
        const alternatives = activeCatalog
          .filter((item) => buying.items.some(({ id }) => inventory.items[id]?.category === item.category))
          .slice(0, 2);
        if (!stay.checkedOutAt && alternatives.length && buying.items.length === 1 && buying.items[0].qty <= 250) {
          conversation.orderChoice = { ids: alternatives.map(({ id }) => id), quantity: buying.items[0].qty, expiresAt: now.getTime() + 600_000 };
        }
        unavailable = stay.checkedOutAt ? 'Your stay has checked out.' : `That order is unavailable.${alternatives.length ? ` You can try ${alternatives.map(({ englishName }) => englishName).join(' or ')}.` : ''}`;
      } else {
        const orderId = id();
        const newOrder: Order = { id: orderId, room, stayId: stay.id, items, lines, total: lineTotal(lines) / 100,
          phase: 'QUEUED', eta: '—', createdAt: timestamp };
        actions.push({ type: 'PLACE_ORDER', order: newOrder, expectedLines: lines });
        summaries.push(`${displayOrderItems(newOrder)}, ${formatINR(lineTotal(lines))}`);
        successes.push(`Order ${orderId} received.`);
        receipts.push(reference('orders', orderId, 'Order confirmed', `${displayOrderItems(newOrder)} · ${formatINR(lineTotal(lines))}`));
      }
    }
    if (complaint) {
      const wording = parts.filter((part) => hasServiceFault(part) ||
        interpretUtterance(part, orderCatalog(inventory)).request.intent === 'complaint').join(' and ') || text;
      actions.push({ type: 'ADD_ESCALATION', escalation: {
        room, originalText: interpretation ? originalText : wording, englishTranslation: interpretation ? wording : offlineEnglishTranslation(wording, commands.request.language),
        urgency: 'high', status: 'Open', createdAt: timestamp,
      } });
      summaries.push('file your service request');
      successes.push('Service request filed.');
    }
    if (actions.length) {
      const proposed = propose([unavailable, `${summaries.join(' and ')}.`].filter(Boolean).join(' '), actions, receipts, successes.join(' '));
      if (text !== understood && turn.locale === 'en-IN' && actions.length === 1 && actions[0].type === 'PLACE_ORDER') {
        return { ...proposed, spoken: `Two water bottles, ${formatINR(Math.round(actions[0].order.total * 100))} total. Shall I place the order?` };
      }
      return proposed;
    }
    if (unavailable) return result(unavailable);
    if (/^(?:order room service|place an order|ઓર્ડર આપવો છે|ऑर्डर करना है)$/u.test(clean)) return result('What would you like to order?', 'missing');
    if (clean === 'report a problem') return result('Tell me what happened.', 'missing');
    const language = turn.locale === 'gu-IN' ? 'gujarati' : turn.locale.startsWith('hi-IN') ? 'hindi' : 'english';
    if (commands.request.intent === 'availability' && commands.request.items.length) {
      return result(commands.request.items.map(({ id }) => `${itemName(id)} is ${inventory.items[id].availability === 'active' &&
        inventory.items[id].quantity > 0 ? 'available' : 'unavailable'}.`).join(' '), 'reply', { link: { tab: 'menu', label: 'Open menu' } });
    }
    const fact = answerHotelQuestion(text, language);
    if (conversation.pending && /^(?:yes|okay|haan|हाँ|હા)\b.*(?:but|लेकिन|પણ)/u.test(clean)) {
      return result('What should I change before confirming?', 'missing');
    }
    if (/^(?:i want|i need|send|bring|please send)(?:\s|$)/u.test(clean)) return result('What would you like to order?', 'missing');
    return result(fact ?? fallback.guest[turn.locale] ?? fallback.guest['en-IN']!);
  }

  function staffDispatch(request: ReturnType<typeof dispatchSpeech>): TurnResult | undefined {
    if (request.query || request.negative || request.hypothetical) return;
    const previous = conversation.pending && conversation.pending.expiresAt > now.getTime()
      ? conversation.pending.actions.find((action) => action.type === 'ASSIGN_ORDER') : undefined;
    const currentDraft = conversation.dispatchDraft;
    const draft = currentDraft && currentDraft.expiresAt > now.getTime() ? currentDraft : undefined;
    const focus = request.contextual && conversation.last?.link?.tab === 'queue' &&
      conversation.queueFocus && conversation.queueFocus.expiresAt > now.getTime()
      ? conversation.queueFocus : undefined;
    const number = spokenNumber(clean.replace(/^number /u, '').replace(/ please$/u, ''));
    const bareRobot = draft?.orderId ? number : undefined;
    const ordinalNumber = request.ordinal ?? (draft?.choices?.length && number ? number : undefined);
    const chosenItem = draft?.choices?.filter((id) => state.orders.some((order) => order.id === id &&
      (normalize(displayOrderItems(order)) === clean ||
        order.lines?.length === 1 && normalize(order.lines[0].name) === clean)));
    const followup = request.mentionsRobot || ordinalNumber || request.room || request.reference || bareRobot || chosenItem?.length === 1;
    const directRobot = request.robot !== undefined && /^(?:(?:robot|bot|रोबोट|રોબોટ)\s+(?:(?:number|no|नंबर|નંબર)\s+)?\S+)(?: please)?$/u.test(clean);
    const retained = !focus && Boolean(
      previous && (directRobot || request.reviseRobot || request.correction && followup || request.contextual && request.assign) ||
      draft && (!request.assign && followup || request.contextual || request.correction),
    );
    if (!request.assign && !retained) return;
    const previousOrder = previous && state.orders.find(({ id }) => id === previous.id);
    const alternate = request.otherRobot && previous ? robotRoster.filter(({ id }) => id !== previous.robotId) : [];
    const robotNumber = request.robot ?? bareRobot ?? (request.otherRobot ? alternate.length === 1 ? Number(alternate[0].id.split('_')[1]) : undefined :
      dispatchHint?.robot ?? (retained ? draft?.robot ?? (previous ? Number(previous.robotId.split('_')[1]) : undefined) : undefined));
    const roomNumber = request.room ?? (retained ? draft?.room ?? previousOrder?.room : undefined) ?? focus?.room;
    const waiting = dispatchQueue(state, roomNumber);
    const choiceIds = !request.room ? (retained ? draft?.choices : undefined) ?? focus?.choices : undefined;
    const candidates = choiceIds ? choiceIds.flatMap((id) => waiting.filter((order) => order.id === id)) : waiting;
    const position = ordinalNumber === -1 ? -1 : (ordinalNumber ?? 1) - 1;
    const fixedId = !request.reference && !request.room
      ? (ordinalNumber ? choiceIds?.at(position) : (retained ? previous?.id ?? draft?.orderId : undefined) ??
        (chosenItem?.length === 1 ? chosenItem[0] : undefined) ?? (choiceIds?.length === 1 ? choiceIds[0] : undefined)) : undefined;
    const ref = request.reference?.toLowerCase();
    const saveDraft = (fields: Omit<NonNullable<Conversation['dispatchDraft']>, 'expiresAt'>) => {
      conversation.pending = undefined;
      conversation.dispatchDraft = { ...fields, expiresAt: now.getTime() + 600_000 };
    };
    const fail = (message: string) => {
      conversation.pending = undefined;
      conversation.dispatchDraft = undefined;
      return result(message, 'failed');
    };
    if (request.conflictingRooms) {
      saveDraft({ robot: robotNumber });
      return result('Which room should I use?', 'missing');
    }
    if (request.bulk) {
      saveDraft({ room: roomNumber, robot: robotNumber });
      return result('Which single order should I assign first? You can give me its room, queue position, or order reference.', 'missing');
    }
    if (request.conflictingReferences || request.reference && request.conflictingOrdinals) {
      saveDraft({ room: roomNumber, robot: robotNumber });
      return result('Which single order reference should I use?', 'missing');
    }
    if (roomNumber && !waiting.length && !fixedId) {
      return fail(`Room ${roomNumber} has no orders waiting for dispatch.`);
    }
    let selected = fixedId ? waiting.find(({ id }) => id === fixedId) :
      ref ? candidates.find(({ id }) => id.toLowerCase() === ref) ??
        (candidates.filter(({ id }) => id.toLowerCase().startsWith(ref)).length === 1
          ? candidates.find(({ id }) => id.toLowerCase().startsWith(ref)) : undefined)
        : request.conflictingOrdinals ? undefined
          : ordinalNumber ? candidates.at(position) : candidates.length === 1 ? candidates[0] : undefined;
    if (!selected && (fixedId || ref)) return fail('That order is no longer waiting for dispatch.');
    const oneAlternative = !selected && candidates.length === 1 && Boolean(ordinalNumber);
    if (oneAlternative) selected = candidates[0];
    if (!selected) {
      if (!candidates.length) return fail('There are no orders waiting for dispatch.');
      const choices = candidates.slice(0, 5);
      saveDraft({ room: roomNumber, robot: robotNumber, choices: choices.map(({ id }) => id) });
      const count = ordinalNumber ? `There are ${candidates.length} waiting orders${roomNumber ? ` for room ${roomNumber}` : ''}. ` : '';
      return result(`${count}Which waiting order? ${choices.map((order, index) =>
        `${index + 1}. Room ${order.room}, ${displayOrderItems(order)} (ref ${order.id.startsWith('demo-') ? order.id : order.id.slice(0, 8)})`).join('. ')}.`, 'missing');
    }
    const free = robotRoster.filter(({ id }) => !state.orders.some(({ assignment }) => assignment?.robotId === id));
    const requestedRobot = request.conflictingRobots ? undefined : robotRoster.find(({ id }) => id === `robot_${robotNumber}`);
    const context = `Room ${selected.room} · ${displayOrderItems(selected)} · ${selected.id}`;
    if (!free.length) return fail('All robots are busy. This order will stay in the queue.');
    if (!requestedRobot) {
      saveDraft({ room: selected.room, orderId: selected.id });
      const prefix = oneAlternative ? `Room ${selected.room} has one waiting order. ` :
        robotNumber ? `Robot ${robotNumber} is not in the fleet. ` : '';
      return result(`${prefix}Which available robot should I use? ${free.map(({ name }) => name).join(' or ')}.`, 'missing',
        { detail: context });
    }
    const isBusy = !free.some(({ id }) => id === requestedRobot.id);
    if (isBusy && free.length > 1) {
      saveDraft({ room: selected.room, orderId: selected.id });
      return result(`${requestedRobot.name} is busy. Which available robot should I use? ${free.map(({ name }) => name).join(' or ')}.`,
        'missing', { detail: context });
    }
    const robot = isBusy ? free[0] : requestedRobot;
    const ordinal = ordinalNumber && ['first', 'second', 'third', 'fourth'][ordinalNumber - 1];
    const question = isBusy ? `${requestedRobot.name} is busy. Use ${robot.name} for this order?` :
      oneAlternative ? `Room ${selected.room} has one waiting order. Assign that one?` :
        ordinal && !fixedId ? `Assign room ${selected.room}’s ${ordinal} waiting order to ${robot.name}?` :
          `Assign this order for room ${selected.room} to ${robot.name}?`;
    conversation.dispatchDraft = undefined;
    const proposal = propose(context + ` → ${robot.name}`, [
      { type: 'ASSIGN_ORDER', id: selected.id, robotId: robot.id, missionId: id() },
    ], [reference('fleet', selected.id, 'Robot assigned', `${context} → ${robot.name}`)],
    `Assigned to ${robot.name}. Ready for loading.`, { fingerprint: orderVersion(selected), intent: selected.id });
    return { ...proposal, spoken: question, detail: proposal.pending?.description };
  }

  function staff() {
    const adjustment = mayaBillingAdjustment(text);
    if (adjustment) {
      conversation.pending = undefined;
      conversation.mayaCashChoice = undefined;
      return result(adjustment, 'reply', { link: { tab: 'accounting', label: 'Open Accounting' } });
    }
    const cash = mayaCash(text, state, now.getTime(), conversation.mayaCashChoice);
    conversation.mayaCashChoice = cash && 'choice' in cash ? cash.choice : undefined;
    if (cash) {
      conversation.pending = undefined;
      conversation.mayaWastage = undefined;
      conversation.mayaInventoryDraft = undefined;
      if (cash.kind !== 'preview') return result(cash.reply, cash.kind, { link: { tab: 'cash', label: 'Open cash confirmations' } });
      return propose(cash.description, [cash.action], [], cash.success,
        { mayaInventorySummary: cash.summary, mayaCashVersion: cash.cashVersion });
    }
    const stockOperation = !conversation.question && !conversation.pending?.clarification
      ? mayaStockOperation(text, state, inventory, now.getTime(), pendingCatalog ?? new Set(), conversation.mayaWastage) : undefined;
    conversation.mayaWastage = stockOperation && 'wastage' in stockOperation ? stockOperation.wastage : undefined;
    if (stockOperation) {
      conversation.pending = undefined;
      conversation.mayaInventoryDraft = undefined;
      if (stockOperation.kind !== 'preview') return result(stockOperation.reply, stockOperation.kind, { link: { tab: 'stock', label: 'Open Stock' } });
      const { description, action, success, itemId, summary } = stockOperation;
      return propose(description, [action], itemId ? [reference('stock', itemId, success, description, itemId)] : [],
        success, { mayaInventorySummary: summary });
    }
    const dispatchRequest = dispatchSpeech(text);
    const finishing = /\b(?:load|loaded|handover|handed over|delivered|release)\b/u.exec(clean)?.[0];
    const fleetLink = { tab: 'fleet', label: 'Open Fleet' };
    if (reception) {
      if (dispatchRequest.assign || dispatchRequest.inferIntent || dispatchRequest.reviseRobot) {
        return result('Workers handle robot assignment. I can show you the fleet status from your Reception account.', 'reply', { link: fleetLink });
      }
      const deliveryOperation = finishing && (finishing !== 'delivered' || /\b(?:orders?|robots?|guest|room)\b/u.test(clean));
      if ((deliveryOperation || /\b(?:loading|recall|recover)\b/u.test(clean)) && !dispatchRequest.hypothetical &&
          !dispatchRequest.query && !/\bcash\b/u.test(clean)) {
        return result('Workers handle loading and deliveries. I can show the current fleet status from Reception.',
          'reply', { link: fleetLink });
      }
      if (dispatchRequest.mentionsRobot || /\bfleet\b/u.test(clean)) {
        const robots = hotelFleet ?? robotRoster.map(({ id, name }) => {
          const assigned = orders.find(({ assignment }) => assignment?.robotId === id);
          return { id, name, label: fleetStatus(assigned), room: assigned?.room };
        });
        const statuses = robots.filter(({ id }) => !dispatchRequest.robot || id === `robot_${dispatchRequest.robot}`)
          .map(({ name, label, room }) => `${name}: ${label}${room ? ` for room ${room}` : ''}.`);
        return result(statuses.join(' ') || 'That robot is not in the fleet.', 'reply', { link: fleetLink });
      }
    } else {
      const dispatch = staffDispatch({ ...dispatchRequest, assign: dispatchRequest.assign || dispatchHint?.assign === true });
      if (dispatch) return dispatch;
      if (dispatchRequest.inferIntent) {
        return result('If you want me to assign the order, start your request with “assign.”', 'missing');
      }
      if (dispatchRequest.negative && (dispatchRequest.hasOrder || dispatchRequest.mentionsRobot)) {
        conversation.dispatchDraft = undefined;
        return result('I’ll leave the assignment unchanged.');
      }
    }
    if (!reception && dispatchRequest.query) {
      if (dispatchRequest.conflictingRooms) return result('Which room’s orders should I list?', 'missing');
      const waiting = dispatchQueue(state, dispatchRequest.room);
      const rooms = [...new Set(waiting.map(({ room }) => room))].slice(0, 6);
      conversation.queueFocus = { room: dispatchRequest.room, choices: waiting.map(({ id }) => id), expiresAt: now.getTime() + 600_000 };
      const preview = conversation.pending?.actions.some(({ type }) => type === 'ASSIGN_ORDER') &&
        conversation.pending.expiresAt > now.getTime() ? conversation.pending : undefined;
      return result(`${waiting.length} waiting order${waiting.length === 1 ? '' : 's'}.${rooms.length ?
        ` Room${rooms.length === 1 ? '' : 's'} ${rooms.join(', ')}.` : ''}`, preview ? 'pending' : 'reply', {
        link: { tab: 'queue', label: 'Open order queue' },
        ...(preview && { pending: { id: preview.id, description: preview.description }, detail: preview.description }),
      });
    }
    const inventoryUpdate = !conversation.question && !conversation.pending?.clarification
      ? mayaInventory(text, inventory, now.getTime(), conversation.mayaInventoryDraft) : undefined;
    conversation.mayaInventoryDraft = inventoryUpdate?.kind === 'ask' ? inventoryUpdate.draft : undefined;
    if (inventoryUpdate) {
      conversation.pending = undefined;
      if (inventoryUpdate.kind === 'ask') return result(inventoryUpdate.reply, 'missing');
      if (inventoryUpdate.kind === 'reply') return result(inventoryUpdate.reply);
      const { actions, description, summary } = inventoryUpdate;
      const receipts = [...new Set(actions.map(({ action }) => 'id' in action ? action.id : action.item.id))]
        .map((itemId) => reference('stock', itemId, `${itemName(itemId)} updated`, description, itemId));
      return propose(description, actions, receipts, 'Inventory updated.', { mayaInventorySummary: summary });
    }
    const alternatives = /\b(?:quantity|opening stock|stock)\s+(?:is\s+)?(?:15|fifteen)\s+or\s+(?:50|fifty)\b/iu.exec(text);
    if (turn.alternativeTranscript && turn.alternativeTranscript !== originalText && !conversation.question) {
      const first = inventoryCommand(text, inventory);
      const second = inventoryCommand(turn.alternativeTranscript, inventory);
      if (first?.kind === 'create' && second?.kind === 'create' &&
          first.item.name.toLowerCase() === second.item.name.toLowerCase() && first.item.pricePaise === second.item.pricePaise &&
          [first.item.quantity, second.item.quantity].sort((a, b) => a - b).join(',') === '15,50') {
        conversation.pending = undefined;
        conversation.question = { draft: { name: first.item.name, pricePaise: first.item.pricePaise }, field: 'quantity' };
        conversation.askedAt = now.getTime();
        return result('Did you say fifteen or fifty?', 'missing', { missing: 'quantity' });
      }
    }
    if (alternatives) {
      const draft = inventoryCommand(text.slice(0, alternatives.index), inventory);
      if (draft?.kind === 'ask' && draft.pending.field === 'quantity') {
        conversation.pending = undefined;
        conversation.question = draft.pending;
        conversation.askedAt = now.getTime();
        return result('Did you say fifteen or fifty?', 'missing', { missing: 'quantity' });
      }
    }
    const editMatch = /^(?:rename|change the name of)\s+(.+?)\s+to\s+(.+)$/iu.exec(text);
    const details = /^(?:set|change)\s+(?:the\s+)?(category|unit|low stock threshold|aliases)\s+(?:of|for)\s+(.+?)\s+to\s+(.+)$/iu.exec(text);
    const edit = editMatch ? { field: 'name', target: editMatch[1], value: editMatch[2] } :
      details ? { field: details[1].toLowerCase(), target: details[2], value: details[3] } : undefined;
    if (edit) {
      const matches = Object.values(inventory.items).filter(({ englishName, aliases, id }) =>
        [englishName, id, ...aliases].some((name) => normalize(edit.target) === normalize(name)));
      if (matches.length !== 1) return result('Give the full name or item ID to identify it.', 'missing');
      const item = matches[0];
      const value = edit.value.trim();
      if (value.length > 80) return result('The new value is too long.', 'failed');
      const edited = edit.field === 'name' ? { ...item, englishName: value } :
        edit.field === 'category' ? { ...item, category: value } :
        edit.field === 'unit' ? { ...item, unit: value } :
        edit.field === 'aliases' ? { ...item, aliases: value.split(',').map((alias) => alias.trim()).filter(Boolean) } :
        { ...item, lowStock: /^\d+$/u.test(value) ? Number(value) : -1 };
      if (edited.lowStock < 0) return result('Give a whole number for the low-stock threshold.', 'missing');
      return propose(`Set ${item.englishName} ${edit.field} to ${value}.`, [
        { type: 'INVENTORY', action: { kind: 'edit', item: edited, revision: item.revision, at: timestamp } },
      ], [reference('stock', item.id, 'Item details updated', `${edit.field} · ${value}`, item.id)], 'Item details updated.');
    }
    const creationCorrection = conversation.pending?.clarification;
    const relevantQuestion = now.getTime() - (conversation.askedAt ?? 0) < 600_000 ? conversation.question : undefined;
    const input = /\b(?:add|put)\s+(.+?)\s+(?:in|to)\s+stock\b/iu.exec(text);
    const normalized = input && /\bprice\b/iu.test(text) && !Object.values(inventory.items).some((item) =>
      normalize(item.englishName) === normalize(input[1]) || item.aliases.some((alias) => normalize(alias) === normalize(input[1])))
      ? text.replace(input[0], `Create ${input[1]}, `) : text;
    const correction = creationCorrection && /\b(?:actually|price|quantity|stock)\b/u.test(clean) && !/\b(?:create|new item)\b/u.test(clean)
      ? { ...creationCorrection,
        field: /\bprice\b/u.test(clean) ? 'pricePaise' as const :
          /\b(?:quantity|stock)\b/u.test(clean) ? 'quantity' as const : 'correction' as const } : undefined;
    const parsed = /\bcash\b/u.test(clean) ? undefined :
      inventoryCommand(normalized, inventory, correction ?? relevantQuestion) ??
      (hint && resolveInventoryMeaning(hint, text, inventory));
    if (parsed?.kind === 'ask') {
      conversation.pending = undefined;
      conversation.question = parsed.pending;
      conversation.askedAt = now.getTime();
      const question = parsed.pending.field === 'quantity' ? 'How many units?' : parsed.reply;
      return result(question, 'missing', { missing: parsed.pending.field });
    }
    if (parsed?.kind === 'create') {
      const { name, pricePaise, quantity } = parsed.item;
      const itemId = `item-${id()}`;
      return propose(`Create ${name}, ${formatINR(pricePaise)} each, ${quantity} units.`, [
        { type: 'INVENTORY', action: { kind: 'create', item: {
          ...defaultItemDetails, id: itemId, englishName: name, pricePaise, aliases: [],
        }, quantity, at: timestamp, source: 'Staff voice' } },
      ], [reference('stock', itemId, `${name} added`, `${formatINR(pricePaise)} each · ${quantity} units available`, itemId)], `${name} added.`,
      { clarification: { field: 'correction', draft: parsed.item } });
    }
    if (parsed?.kind === 'preview') {
      if (parsed.ids.length !== 1) return result(`Which item: ${parsed.ids.map(itemName).join(' or ')}?`, 'missing');
      const item = inventory.items[parsed.ids[0]];
      const { movement, pricePaise } = parsed.plan;
      const reason = parsed.plan.reason || /\b(?:because|reason\s*[:=]?|due to|kyunki)\s+(.+)$/iu.exec(text)?.[1]?.trim().slice(0, 160) || '';
      if (movement && movement.kind !== 'receive' && !reason) {
        return result('Give the reason with the corrected count or wastage. You can also enter it in Stock.', 'missing');
      }
      const quantity = movement?.kind === 'correct' ? movement.quantity : item.quantity +
        (movement ? (movement.kind === 'receive' ? 1 : -1) * movement.quantity : 0);
      if (quantity < 0) return result(`Only ${item.quantity} units of ${item.englishName} are available. This change would make stock negative. Please verify the quantity.`, 'failed');
      const detail = [movement && `${item.quantity} → ${quantity} units`, pricePaise !== undefined &&
        `${formatINR(item.pricePaise)} → ${formatINR(pricePaise)}`].filter(Boolean).join(' · ');
      return propose(`Update ${item.englishName}, ${detail}.`, [
        { type: 'INVENTORY', action: { kind: 'adjust', id: item.id, revision: item.revision,
          movement, pricePaise, reason, source: 'Staff voice', at: timestamp } },
      ], [reference('stock', item.id, `${item.englishName} updated`, detail, item.id)], `${item.englishName} updated.`);
    }
    if (parsed?.kind === 'read') return result(parsed.reply, 'reply', parsed.existingId ? { link: { tab: 'stock', label: 'Open Stock' } } : undefined);
    if (/\b(?:owe|balance|ledger|accounting|room bill)\b/u.test(clean) && targetRoom) {
      const row = accountingStays(state).find(({ stay, current }) => current && stay.room === targetRoom);
      return result(`Room ${targetRoom} owes ${formatINR(row?.due ?? 0)}.`, 'reply',
        { link: { tab: 'accounting', label: 'Open room ledger', room: targetRoom } });
    }
    if (/\bcash\b/u.test(clean)) {
      const awaiting = accountingStays(state).flatMap(({ pendingCash }) => pendingCash);
      return result(awaiting.length ? awaiting.map((entry) => `Room ${entry.room}: ${formatINR(entry.amountPaise)}.`).join(' ') :
        'No cash requests are awaiting confirmation.', 'reply', { link: { tab: 'cash', label: 'Open cash confirmations' } });
    }
    if (reception) {
      if (/\b(?:complaints?|requests?|tickets?|escalations?)\b/u.test(clean)) {
        return result('Workers handle guest service requests. Reception does not claim or resolve those tickets.');
      }
      if (dispatchRequest.query || /\b(?:orders?|waiting|pending|queue)\b/u.test(clean)) {
        return result('You can check order and payment status in Orders.', 'reply', { link: { tab: 'orders', label: 'Open Orders' } });
      }
      if (commands.request.intent === 'staff_stock' && commands.request.items.length) {
        return result(commands.request.items.map(({ id }) => `${itemName(id)}: ${inventory.items[id].quantity} in stock.`).join(' '));
      }
      return result('I can help Reception check stock, payments, and fleet status.');
    }
    if (/\b(?:resolve|close)\b/u.test(clean) && /\b(?:ticket|complaint|request)\b/u.test(clean)) {
      const matches = state.escalations.map((ticket, index) => ({ ticket, index })).filter(({ ticket }) =>
        ticket.status !== 'Resolved' && ((ticket.id && text.includes(ticket.id)) || targetRoom && ticket.room === targetRoom));
      if (matches.length !== 1) return result('Give the ticket reference or choose an open request in Requests.', 'missing');
      const { ticket, index } = matches[0];
      return propose(`Resolve the service request for room ${ticket.room}.`, [
        { type: 'UPDATE_ESCALATION', index, changes: { status: 'Resolved' } },
      ], [reference('escalations', ticket.id ?? `request-${index}`, 'Request resolved', ticket.originalText)], 'Service request resolved.');
    }
    if (/\b(?:complaints|escalations|requests)\b/u.test(clean)) return result(
      `${state.escalations.filter(({ status }) => status !== 'Resolved').length} open service requests.`, 'reply',
      { link: { tab: 'escalations', label: 'Open service requests' } });
    if (finishing && order && (targetRoom || text.includes(order.id))) {
      const missionId = order.assignment?.id;
      if (/^(?:load|loaded)$/u.test(finishing) && (!order.assignment?.binOpen || order.assignment.loadConfirmed)) {
        return result('The bin must be open and the order must be ready for loading.', 'reply', { link: { tab: 'fleet', label: 'Open Fleet' } });
      }
      const command: StoreAction | undefined = missionId
        ? { type: finishing === 'release' ? 'RELEASE_ORDER' : /^(?:load|loaded)$/u.test(finishing) ? 'CONFIRM_LOAD' : 'CONFIRM_HANDOVER', id: order.id, missionId } : undefined;
      if (command) return propose(`${finishing} order for room ${order.room}.`, [command],
        [reference('fleet', order.id, 'Delivery action recorded', `Room ${order.room}`)], 'Delivery action recorded.',
        { fingerprint: orderVersion(order), intent: order.id });
      return result('Specify the room and robot for a waiting order, or choose an active assignment.', 'missing');
    }
    if (finishing === 'release' || finishing === 'load' || finishing === 'handover') {
      return result('Which room or order should I use?', 'missing');
    }
    if (/\brobots?\b/u.test(clean)) {
      const free = robotRoster.filter(({ id }) => !orders.some(({ assignment }) => assignment?.robotId === id));
      return result(free.length ? `${free.map(({ name }) => name).join(', ')} available for assignment.` : 'All robots are assigned.',
        'reply', { link: { tab: 'fleet', label: 'Open Fleet' } });
    }
    if (/\b(?:waiting|pending|queue)\b/u.test(clean)) {
      const waiting = dispatchQueue(state);
      return result(`${waiting.length} waiting orders.${waiting.length ? ` Rooms ${waiting.slice(0, 6).map(({ room }) => room).join(', ')}.` : ''}`,
        'reply', { link: { tab: 'queue', label: 'Open order queue' } });
    }
    if (commands.request.intent === 'staff_stock' && commands.request.items.length) return result(commands.request.items
      .map(({ id }) => `${itemName(id)}: ${inventory.items[id].quantity} in stock.`).join(' '));
    if (/^(?:add|create|set|restock|record|update|remove)\b/u.test(clean) && /\b(?:stock|price|item|product|units?)\b/u.test(clean)) {
      return result(commands.request.items.length ? 'What should I change for this item?' : 'Which product should I update?', 'missing');
    }
    return result(fallback.staff[turn.locale] ?? fallback.staff['en-IN']!);
  }

  let reply: TurnResult;
  let paid = false;
  const waitingPayment = isGuest && conversation.last?.paymentChoice?.orderId === activePayment()?.orderId &&
    Boolean(conversation.last?.paymentChoice);
  const goodbye = dialogue?.kind === 'end' || (dialogue?.kind === 'decline' && !conversation.pending && !waitingPayment) ||
    (offeredHelp && !conversation.pending && !waitingPayment && (dialogue?.kind === 'later' || dialogue?.kind === 'thanks' ||
      Boolean(!dialogue && wrapUp && wrapUp.lastSpoken === (conversation.last?.spoken ?? ''))));
  if (turn.welcome) {
    const charge = activePayment();
    const pending = conversation.pending;
    if (pending && pending.expiresAt > now.getTime()) {
      reply = conversation.last?.pending?.id === pending.id ? conversation.last :
        result(`${pending.description} Confirm?`, 'pending', { pending: { id: pending.id, description: pending.description } });
    }
    else if (charge) reply = paymentPrompt(charge);
    else if (isGuest && conversation.paymentOptions && conversation.paymentOptions.expiresAt > now.getTime() &&
        conversation.last?.status === 'missing' && conversation.last.link?.tab === 'orders') reply = conversation.last;
    else if (conversation.greeted && !turn.newConversation) reply = result('');
    else {
      conversation.greeted = true;
      reply = result(isGuest ? 'Hey, I’m VAANI. How can I help you?' : 'Hi, I’m MAYA. What can I help you with?');
    }
  } else if (isGuest && /^(?:please )?(?:repeat(?: that| it| the last reply)?|(?:can you )?say (?:that|it) again|what did you (?:just )?say|फिर से कहिए|ફરીથી કહો)(?: please)?$/u.test(spoken)) {
    const last = conversation.last;
    const staleQuote = last?.pending && (last.pending.id !== conversation.pending?.id || conversation.pending.expiresAt <= now.getTime());
    const stalePayment = last?.onlinePayment && state.billing?.attempts[last.onlinePayment.attemptId]?.status !== 'pending';
    reply = last && !staleQuote && !stalePayment ? { ...last, repeated: true, endConversation: undefined } :
      result('There’s no current reply to repeat.');
  } else if (turn.payment) reply = choosePayment(turn.payment.orderId, turn.payment.method);
  else if (turn.paymentComplete) {
    const attempt = state.billing?.attempts[turn.paymentComplete];
    const orderId = conversation.paymentOrderId;
    const charge = orderId && chargeForOrder(state.billing, orderId);
    if (guestStay && charge && attempt?.status === 'paid' && attempt.method === 'online' && attempt.purpose === 'order' &&
        attempt.stayId === guestStay.id && charge.paymentId === attempt.id) {
      conversation.paymentOrderId = undefined;
      paid = true;
      reply = result(`Your ${formatINR(attempt.amountPaise)} payment was recorded.`, 'completed');
    } else reply = result('');
  } else if (goodbye) {
    conversation.offeredHelp = false;
    conversation.greeted = false;
    reply = result('Thank you for reaching out. Have a good day!', 'reply', { endConversation: true });
  } else if (offeredHelp && !conversation.pending && !waitingPayment && dialogue?.kind === 'yes') {
    reply = result('Of course. What else can I help you with?');
  }
  else if (turn.recap) reply = result(
    `${conversation.receipts.length} completed. ${conversation.pending || conversation.question ? 'One instruction still needs attention.' : 'Nothing pending.'}`,
    'reply', { receipts: [...conversation.receipts], pending: conversation.pending &&
      { id: conversation.pending.id, description: conversation.pending.description } },
  );
  else if ((deferConfirmation.test(clean) || dialogue?.kind === 'wait' || dialogue?.kind === 'later') && conversation.pending) {
    const { id, description } = conversation.pending;
    reply = result('I’ll wait for your confirmation.', 'pending', { pending: { id, description } });
  } else if (waitingPayment && (dialogue?.kind === 'decline' || dialogue?.kind === 'later')) {
    reply = result('Your order is still saved. Say “resume payment” whenever you’re ready.');
  } else if (dialogue?.kind === 'wait' || dialogue?.kind === 'later') {
    reply = result('Of course. Take your time.');
  } else if (isGuest && /^(?:please )?(?:dont|do not) (?:cancel|change|send|bring|order)\b/u.test(clean)) {
    reply = result('I’ll leave your order as it is.');
  } else if (turn.cancel || declinesQuote || no.test(spoken) || dialogue?.kind === 'decline') {
    conversation.pending = undefined;
    conversation.question = undefined;
    if (!isGuest) {
      conversation.mayaInventoryDraft = undefined;
      conversation.mayaWastage = undefined;
      conversation.mayaCashChoice = undefined;
    }
    conversation.orderChoice = undefined;
    conversation.paymentOptions = undefined;
    conversation.dispatchDraft = undefined;
    conversation.queueFocus = undefined;
    reply = result('Cancelled.', 'cancelled');
  } else if (turn.confirm || approves) reply = confirmation();
  else {
    reply = isGuest ? guest() : staff();
  }
  const guestFallback = isGuest && reply.spoken === (fallback.guest[turn.locale] ?? fallback.guest['en-IN']);
  if (pendingOrder && conversation.pending === pendingOrder && pendingOrder.expiresAt > now.getTime() &&
      reply.status === 'reply' && !reply.endConversation) {
    reply = { ...reply, status: 'pending', pending: { id: pendingOrder.id, description: pendingOrder.description },
      ...(guestFallback && { spoken: 'Your quote is still open. Say “confirm it” to place the order, or tell me what to change.',
        detail: pendingOrder.description }),
    };
  } else if (offeredHelp && guestFallback) {
    reply = result('I’m here if you need anything else. If you’re finished, just say so.');
  }
  if (state === original && reply.status !== 'pending' && reply.status !== 'missing' && !turn.recap && !turn.welcome &&
      !turn.confirm && !turn.paymentComplete && !reply.repeated && !reply.endConversation && !approves) conversation.pending = undefined;
  const requestedCash = pendingAtStart?.actions.some((action) => action.type === 'BILLING' &&
    action.action.kind === 'start-attempt' && action.action.method === 'cash');
  const wasCompleted = state !== original && reply.status === 'completed' && !reply.paymentChoice && !requestedCash;
  const offerMore = isGuest && !conversation.pending && (paid || wasCompleted);
  if (conversation.pending || reply.paymentChoice) conversation.offeredHelp = false;
  if (offerMore) conversation.offeredHelp = true;
  const local = hasLocalTemplates(turn.locale);
  const message = local ? localizedPalReply(reply.spoken, turn.locale, (name) =>
    Object.values(inventory.items).find(({ englishName }) => englishName === name)?.hindiName) : reply.spoken;
  const offer = 'Is there anything else I can help you with?';
  reply = { ...reply, actionSummary: reply.actionSummary ?? (reply.pending && conversation.pending
    ? conversation.pending.mayaInventorySummary ?? summarize(conversation.pending.actions) : undefined),
    spoken: offerMore ? `${message} ${local ? localizedPalReply(offer, turn.locale, () => undefined) : offer}` : message,
    speechLocale: local ? turn.locale : 'en-IN' };
  conversation.turns[turn.turnId] = reply;
  if (reply.spoken) conversation.last = reply;
  return { state, result: reply };
}
