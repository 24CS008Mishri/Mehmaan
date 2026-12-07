import { currentStay, formatINR, type PaymentAttempt } from '../billing';
import { canDeleteItem, isWhole, parsePrice, type Inventory, type InventoryItem } from '../inventory';
import type { StoreAction, StoreState } from '../operations';
import { numberFrom } from '../voice/inventory-command';
import { explicitRoomNumbers, normalize } from '../voice/parse';
import type { ActionSummary } from './contracts';
import type { RecordState } from './database';
import { matchMayaProducts } from './maya-inventory';

const orderProducts = (state: StoreState) => new Set([
  ...state.orders.flatMap(({ items, lines }) => [...items, ...(lines ?? []).map(({ itemId }) => itemId)]),
  ...Object.values(state.billing?.charges ?? {}).flatMap(({ lines }) => lines.map(({ itemId }) => itemId)),
]);

export function pendingCatalogProducts(doc: RecordState, now = Date.now()) {
  const ids = new Set<string>();
  for (const session of Object.values(doc.sessions)) {
    const pending = session.conversation.pending;
    if (session.expiresAt <= now || !pending || pending.expiresAt <= now) continue;
    for (const action of pending.actions) {
      if (action.type === 'PLACE_ORDER') action.order.items.forEach((id) => ids.add(id));
      if (action.type === 'AMEND_ORDER') action.items.forEach((id) => ids.add(id));
      if (action.type === 'INVENTORY' && action.action.kind !== 'delete') {
        ids.add('item' in action.action ? action.action.item.id : action.action.id);
      }
    }
  }
  return ids;
}

export function mayaDeletionBlock(state: StoreState, inventory: Inventory, item: InventoryItem, pending: ReadonlySet<string>) {
  const ordered = orderProducts(state);
  const reason = ordered.has(item.id) ? 'is associated with existing hotel order or billing records'
    : !canDeleteItem(inventory, item.id, ordered) ? 'has inventory history'
      : pending.has(item.id) ? 'is referenced by an active pending action' : undefined;
  return reason && `${item.englishName} ${reason}. Permanent deletion is blocked. You can pause sales or archive the product while keeping its records.`;
}

type Preview = { kind: 'preview'; description: string; action: StoreAction; summary: ActionSummary; success: string; itemId?: string };
type Reply = { kind: 'reply' | 'missing'; reply: string };
export type WastageDraft = { itemId: string; reason: string; expiresAt: number };
export type CashChoice = { ids: string[]; expiresAt: number; dismiss: boolean; reported?: number };

export function mayaStockOperation(text: string, state: StoreState, inventory: Inventory, now: number,
  pending: ReadonlySet<string>, wastage?: WastageDraft): Preview | (Reply & { wastage?: WastageDraft }) | undefined {
  const clean = normalize(text);
  const items = Object.values(inventory.items);
  const negative = /^(?:please )?(?:dont|do not|never)\b/u.test(clean);
  if (/\b(?:running low|low (?:on|in) stock|low stock|below (?:the |their )?(?:minimum|threshold))\b/u.test(clean) &&
      !/^(?:set|change|update|raise|lower)\b/u.test(clean)) {
    const active = items.filter(({ availability }) => availability === 'active');
    const empty = active.filter(({ quantity }) => quantity === 0);
    const low = active.filter(({ quantity, lowStock }) => quantity > 0 && quantity <= lowStock);
    const lines = [
      empty.length ? `Out of stock: ${empty.map(({ englishName }) => englishName).join(', ')}.` : '',
      low.length ? `At or below the configured minimum: ${low.map(({ englishName, quantity, lowStock }) =>
        `${englishName}, ${quantity} available, minimum ${lowStock}`).join('. ')}.` : '',
    ].filter(Boolean);
    return { kind: 'reply', reply: lines.join(' ') || 'No active products are out of stock or at their configured minimum.' };
  }
  const mode = /^(?:please )?(?:delete|remove permanently|permanently delete)\b/u.test(clean) ? 'delete'
    : /^(?:please )?(?:restore|resume|unpause|reactivate)\b|\b(?:start|resume) (?:selling|accepting)\b/u.test(clean) ? 'active'
      : /^(?:please )?archive\b/u.test(clean) ? 'archived'
        : /^(?:please )?pause\b|\b(?:stop|suspend|halt) (?:selling|accepting|taking)\b|\b(?:stop|pause|suspend|halt)\b.+\bsales\b/u.test(clean) ? 'paused'
          : undefined;
  const waste = text.match(/\b(?:remove|discard|throw away|write off|record wastage of)\s+(.+)/iu);
  const followup = wastage && wastage.expiresAt > now && /^(?:(?:actually|make it|only)\s+)?(?:\d+|[\p{L}]+(?:[- ]+[\p{L}]+){0,2})(?:[.!?])?$/iu.test(text.trim())
    ? numberFrom(text) : undefined;
  if (!mode && !waste && followup === undefined) {
    if (/\b(?:stock|inventory)\b/u.test(clean) && /\b(?:set|correct|adjust)\b/u.test(clean) && /[-−]\s*\d|\bminus\b/iu.test(text)) {
      return { kind: 'reply', reply: 'Stock cannot be set below zero. Please verify the quantity.' };
    }
    return;
  }
  if (negative) return { kind: 'reply', reply: 'No inventory change requested.' };
  if (waste && !mode && !/\b(?:stock|inventory|expired|damaged|spoiled|wastage|discard|throw away)\b/u.test(clean)) return;
  const target = mode ? text.replace(/^(?:please\s+)?(?:permanently\s+delete|delete|remove permanently)\s+/iu, '').split(/[.!?]|\b(?:from the system|completely)\b/iu)[0] : text;
  const matches = followup !== undefined && !mode && !waste
    ? items.filter(({ id }) => id === wastage?.itemId)
    : matchMayaProducts(target, items.filter(({ availability }) => mode === 'active' || mode === 'delete' || availability !== 'archived'));
  if (matches.length !== 1) return { kind: 'missing', reply: matches.length
    ? `Which product: ${matches.map(({ englishName }) => englishName).join(' or ')}?` : 'Give the catalog product name or item ID.' };
  const item = matches[0];
  const at = new Date(now).toISOString();
  if (mode === 'delete') {
    const block = mayaDeletionBlock(state, inventory, item, pending);
    if (block) return { kind: 'reply', reply: block };
    return { kind: 'preview', description: `Permanently delete unused product ${item.englishName}.`,
      action: { type: 'INVENTORY', action: { kind: 'delete', id: item.id, revision: item.revision } },
      summary: { title: 'Permanently delete product', fields: [{ label: 'Product', value: item.englishName }] }, success: 'Unused product deleted.' };
  }
  if (mode) {
    if (mode === item.availability) return { kind: 'reply', reply: `${item.englishName} already has this sales status.` };
    const verb = mode === 'active' ? 'Resume' : mode === 'paused' ? 'Pause' : 'Archive';
    return { kind: 'preview', description: mode === 'paused'
      ? `Pause ${item.englishName} sales while keeping the product and its existing records.`
      : `${verb} ${item.englishName}${mode === 'active' ? ' sales' : ''}.`,
      action: { type: 'INVENTORY', action: { kind: 'availability', id: item.id, revision: item.revision, availability: mode } },
      summary: { title: `${verb} ${item.englishName}`, fields: [
        { label: 'Sales status', value: mode }, { label: 'Available stock', value: String(item.quantity) },
        { label: 'Existing orders', value: 'Handle separately' },
      ] }, success: `${item.englishName} sales status updated.`, itemId: item.id };
  }
  const amount = waste?.[1].split(/\b(?:because|due to|reason)\b/iu)[0].replace(/(?<=\d),(?=\d{3}\b)/gu, '') ?? '';
  const quantity = followup ?? numberFrom(amount.replace(/\b\d+(?:\.\d+)?\s*(?:ml|litres?|liters?)\b/giu, ''));
  const reason = (waste ? text.match(/\b(?:because(?: of)?|due to|reason\s*[:=]?)\s+([^.!?]+)/iu)?.[1] : wastage?.reason)?.trim();
  if (quantity === undefined || !isWhole(quantity) || quantity === 0 ||
      /^\s*(?:[-−]|minus\b)|\b(?:or|cases?|crates?|cartons?|dozen)\b/iu.test(amount)) {
    return { kind: 'reply', reply: 'Please give a single positive whole number of units to remove.' };
  }
  if (quantity > item.quantity) return { kind: 'missing',
    reply: `Only ${item.quantity} units of ${item.englishName} are currently available. Recording wastage of ${quantity} would make inventory negative. Please verify the quantity.`,
    ...(reason && { wastage: { itemId: item.id, reason, expiresAt: now + 600_000 } }),
  };
  if (!reason || reason.length > 160) return { kind: 'missing', reply: 'Give the wastage quantity and a brief reason for removing it.' };
  return { kind: 'preview', description: `Record wastage of ${quantity} units of ${item.englishName}. Reason: ${reason}. Available stock goes from ${item.quantity} to ${item.quantity - quantity}.`,
    action: { type: 'INVENTORY', action: { kind: 'adjust', id: item.id, revision: item.revision, movement: { kind: 'wastage', quantity }, reason, at, source: 'Staff voice' } },
    summary: { title: 'Review wastage', fields: [{ label: 'Reason', value: reason }, { label: 'Available stock', value: `${item.quantity} → ${item.quantity - quantity}` }] },
    success: 'Wastage recorded.', itemId: item.id };
}

export const cashVersion = (attempt: PaymentAttempt) => JSON.stringify([attempt.id, attempt.room, attempt.stayId, attempt.status, attempt.amountPaise, attempt.chargeIds]);
export const cashAlreadyConfirmed = 'This cash payment has already been confirmed. No additional payment record will be created.';

function moneyMentions(text: string) {
  const amounts = [...text.matchAll(/(?:₹\s*|\b(?:rs\.?|inr)\s*)([-−]?[\d,]+(?:\.\d+)?)|(?<![\d.])([-−]?[\d,]+(?:\.\d+)?)\s+rupees?\b/giu)]
    .map((match) => ({ value: parsePrice((match[1] ?? match[2]).replaceAll(',', '')), index: match.index, length: match[0].length, marked: true }));
  const direct = text.matchAll(/\b(?:paid|received|collected|gave|took)\s+(?:(?:only|just|exactly)\s+)?(?:([-−]?[\d,]+(?:\.\d+)?)(?![\d.\p{L}'’])|([\p{L}]+(?:[- ]+[\p{L}]+){0,5})\s+rupees?\b)/giu);
  for (const match of direct) {
    const raw = match[1] ?? match[2];
    const index = match.index + match[0].lastIndexOf(raw);
    if (amounts.some((amount) => index >= amount.index && index < amount.index + amount.length)) continue;
    const value = match[1] ? parsePrice(raw.replaceAll(',', '')) : numberFrom(raw.replace(/^a hundred\b/iu, 'one hundred'));
    amounts.push({ value: !match[1] && value !== undefined ? parsePrice(String(value)) : value, index, length: raw.length, marked: !match[1] });
  }
  return amounts.sort((a, b) => a.index - b.index);
}

export function mayaBillingAdjustment(text: string) {
  const clean = normalize(text);
  const subject = /\b(?:bill|billing|folio|ledger|charges?|balance|amount (?:due|owed)|payments?)\b/u.test(clean);
  const adjustment = /\b(?:waive|discount|write off|credit|comp|forgive)\b/u.test(clean);
  const overwrite = /\b(?:remove|delete|erase|clear|reduce|subtract|deduct|take off|adjust|change|set|zero|void|wipe|modify|overwrite)\b/u.test(clean);
  const inquiry = /^(?:what|which|show|list|how (?:much|many))\b/u.test(clean);
  if (inquiry || !(adjustment && (subject || /\b(?:guest|customer|room|give|apply)\b/u.test(clean)) || subject && overwrite)) return;
  const amount = moneyMentions(text)[0]?.value;
  const action = amount === undefined ? 'Changing the bill' : `Removing or adjusting ${formatINR(amount)}`;
  return `${action} requires an approved discount or billing adjustment. I cannot directly modify the balance or remove ledger entries.`;
}

export function mayaCash(text: string, state: StoreState, now: number, choice?: CashChoice):
  (Preview & { cashVersion: string }) | (Reply & { choice?: CashChoice }) | undefined {
  const clean = normalize(text);
  const amounts = moneyMentions(text);
  const paymentVerb = /\b(?:paid|received|collected|record|confirm|mark|settle|dismiss|handed|took|close)\b/u.test(clean);
  const paidWithoutMethod = (amounts.some(({ marked }) => marked) || amounts.length > 0 && /\b(?:close|settle) (?:the )?payment\b/u.test(clean)) &&
    /\b(?:paid|received|collected)\b/u.test(clean) &&
    /\b(?:room|order|payment)\b/u.test(clean) && !/\b(?:card|online|upi|transfer|cheque|check|wallet)\b/u.test(clean);
  const fresh = paymentVerb && (/\bcash\b/u.test(clean) || paidWithoutMethod);
  const prior = choice && choice.expiresAt > now ? choice : undefined;
  const rooms = [...new Set(explicitRoomNumbers(clean.split(' ')))];
  const option = /^(?:option|number) (\d+)$/u.exec(clean);
  const orderIds = Object.values(state.billing?.charges ?? {}).map(({ orderId }) => orderId)
    .filter((id) => text.toLowerCase().split(/[^a-z0-9-]/u).includes(id.toLowerCase()));
  const email = text.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu)?.[0]?.toLowerCase();
  if (!fresh && (!prior || !rooms.length && !option && !amounts.length && !orderIds.length && !email)) return;
  if (/^(?:please )?(?:dont|do not|never)\b/u.test(clean)) return { kind: 'reply', reply: 'No cash payment change requested.' };
  if (rooms.length > 1) return { kind: 'missing', reply: 'Which room’s cash request should I review?' };
  if (/\broom\b/u.test(clean) && !rooms.length && !orderIds.length) return { kind: 'missing', reply: 'Please give the room number.' };
  if (/\b(?:guest|customer)\b/u.test(clean) && !email && !rooms.length && !orderIds.length && fresh) {
    return { kind: 'missing', reply: 'Please give the room number or the guest email recorded for the stay.' };
  }
  const dismiss = fresh ? /\bdismiss\b/u.test(clean) : prior!.dismiss;
  const reportedAmounts = amounts.filter(({ index, length }) =>
    /\b(?:paid|received|collected|gave|took|handed(?: over)?)\b[^\d₹.!?;]{0,32}$/iu.test(text.slice(0, index)) ||
    /^\s+(?:was|is|has been)\s+(?:paid|received|collected)\b/iu.test(text.slice(index + length)));
  const reported = (amounts.length === 1 ? amounts[0] : reportedAmounts.length === 1 ? reportedAmounts[0] : undefined)?.value
    ?? (!fresh ? prior?.reported : undefined);
  if (!dismiss && (amounts.some(({ value }) => value === undefined) || amounts.length > 1 && reportedAmounts.length !== 1)) {
    return { kind: 'missing', reply: 'Please state a single amount physically received and the room or order it belongs to.' };
  }
  const charges = state.billing?.charges ?? {};
  const matching = Object.values(state.billing?.attempts ?? {}).filter((attempt) => {
    if (attempt.method !== 'cash' || (!fresh && !prior?.ids.includes(attempt.id))) return false;
    const stay = currentStay(state.billing, attempt.room);
    return stay.id === attempt.stayId && !stay.checkedOutAt &&
      (!rooms.length || rooms.includes(attempt.room)) &&
      (!email || stay.guestEmail?.toLowerCase() === email) &&
      (!orderIds.length || attempt.chargeIds.some((id) => orderIds.includes(charges[id]?.orderId)));
  });
  const orders = (payment: PaymentAttempt) => payment.chargeIds.flatMap((id) => charges[id] ? [charges[id].orderId] : []);
  const pending = matching.filter(({ status }) => status === 'pending');
  const paid = matching.filter(({ status, amountPaise }) => status === 'paid' && (reported === undefined || amountPaise === reported));
  const repeat = fresh && /\b(?:again|already|duplicate|repeat)\b/u.test(clean);
  if (!dismiss && (repeat || !pending.length) && paid.length) {
    if (paid.length !== 1) return { kind: 'missing', reply: 'More than one cash payment is already confirmed. Give the room and order reference to identify the receipt.' };
    return { kind: 'reply', reply: cashAlreadyConfirmed };
  }
  if (repeat && !dismiss && pending.length) {
    return { kind: 'reply', reply: 'No confirmed cash receipt matches. If you just received cash for a pending request, give the room and amount.' };
  }
  const reportedMatch = pending.filter(({ amountPaise }) => amountPaise === reported);
  const candidates = pending.length > 1 && amounts.length <= 1 && reportedMatch.length ? reportedMatch : pending;
  const selected = option && !fresh ? pending.find(({ id }) => id === prior?.ids[Number(option[1]) - 1]) : candidates.length === 1 ? candidates[0] : undefined;
  if (!selected) {
    if (!candidates.length) return { kind: 'reply', reply: 'There is no matching pending cash request.' };
    const first = candidates.slice(0, 8);
    return { kind: 'missing', reply: `Which cash request? ${first.map((payment, i) =>
      `Option ${i + 1}, room ${payment.room}, ${formatINR(payment.amountPaise)}`).join('. ')}.`,
      choice: { ids: first.map(({ id }) => id), expiresAt: now + 600_000, dismiss, reported } };
  }
  const value = formatINR(selected.amountPaise);
  if (reported !== undefined && reported !== selected.amountPaise) {
    const difference = formatINR(Math.abs(selected.amountPaise - reported));
    return { kind: 'reply', reply: `The pending payment is ${value}, but you reported receiving ${formatINR(reported)}. There is a ${difference} difference. I cannot mark the full payment as received. Please verify the amount.` };
  }
  const description = dismiss ? `Dismiss the ${value} cash request for room ${selected.room}.`
    : `Room ${selected.room} has a pending cash request for ${value}. Please confirm that you physically received ${value} before I update the payment record.`;
  return { kind: 'preview', description,
    action: { type: 'BILLING', action: dismiss ? { kind: 'cancel-attempt', id: selected.id, method: 'cash' }
      : { kind: 'settle', id: selected.id, method: 'cash', now: new Date(now).toISOString() } },
    summary: { title: dismiss ? 'Dismiss cash request' : 'Confirm cash physically received', fields: [
      { label: 'Room', value: selected.room }, { label: 'Amount', value }, { label: 'Orders', value: orders(selected).join(', ') || 'No associated order listed' },
    ] }, success: dismiss ? 'Cash request dismissed.' : 'Cash receipt recorded.', cashVersion: cashVersion(selected) };
}
