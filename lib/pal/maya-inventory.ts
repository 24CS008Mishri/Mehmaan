import { formatINR } from '../billing';
import { isWhole, parsePrice, type Inventory, type InventoryItem } from '../inventory';
import type { StoreAction, StoreState } from '../operations';
import { numberFrom } from '../voice/inventory-command';
import { normalize } from '../voice/parse';
import type { ActionSummary } from './contracts';

type Intent =
  | { kind: 'delivery'; received: number; damaged: number; reason: string }
  | { kind: 'count'; quantity: number; reason?: string }
  | { kind: 'price'; mode: 'set' | 'change'; amount: number; previous?: number };
export type MayaInventoryDraft = { intent: Intent; ids: string[]; expiresAt: number; allowAll?: true };
type Action = Extract<StoreAction, { type: 'INVENTORY' }>;
type Outcome =
  | { kind: 'ask'; reply: string; draft: MayaInventoryDraft }
  | { kind: 'reply'; reply: string }
  | { kind: 'preview'; description: string; actions: Action[]; summary: ActionSummary };

const stockNumber = (text: string) => {
  const value = text.trim().replace(/^(?:(?:only|just|a total of)\s+)+/iu, '');
  if (/^[-−]|^(?:minus|negative)\b|\b(?:dozen|cartons?|cases?|crates?|or)\b/iu.test(value)) return NaN;
  const withoutSize = value.replace(/\d+(?:\.\d+)?\s*[- ]?\s*(?:ml|millilit(?:er|re)s?|lit(?:er|re)s?|l)\b/giu, '');
  return numberFrom(withoutSize) ?? NaN;
};
const money = (text: string) => {
  const value = text.trim().replace(/^(?:₹\s*|(?:inr|rs\.?)\s*)/iu, '');
  if (!value || /^[-−]|^(?:minus|negative)\b/iu.test(value)) return NaN;
  const amount = numberFrom(value);
  return amount === undefined ? NaN : parsePrice(String(amount)) ?? NaN;
};
const reasonFrom = (text: string) => text.match(/\b(?:because(?: of)?|due to|reason\s*[:=]?)\s+([^.!?]+)/iu)?.[1]?.trim();

function extract(text: string): Intent | undefined {
  text = text.replace(/(?<=\d),(?=\d{3}\b)/gu, '');
  const receipt = text.match(/\b(?:delivered|received|brought|unloaded|got|delivery of|shipment of)\s+([^,;!?]+)/iu);
  const arrival = text.match(/^\s*([^,;!?]+?)\s+(?:(?:have|had)\s+)?(?:arrived|came in)\b/iu);
  if ((receipt || arrival) &&
      /\b(?:damaged|broken|defective|spoiled|unusable|leaking|rejected)\b/iu.test(text)) {
    const damage = text.match(/(?:[,;]|\bbut\b|\bof (?:them|which)\b|\band\b|\bincluding\b|\.\s+)\s*(?:(?:but|including)\s+)?([^,.;!?]+?)\s+(?:(?:were|are|was|is|came|arrived)\s+)?(?:damaged|broken|defective|spoiled|unusable|leaking|rejected)\b/iu);
    const received = stockNumber(receipt?.[1] ?? arrival?.[1] ?? '');
    return { kind: 'delivery', received, damaged: stockNumber(damage?.[1] ?? ''), reason: reasonFrom(text) ?? 'Delivery damage' };
  }
  const count = text.match(/\b(?:(?:physically\s+)?counted|physical (?:count|stock) (?:is|was|shows)|actual (?:count|stock) (?:is|was)|(?:only|actually) have)\s+(?:only\s+|just\s+)?([^.!?]+)/iu);
  if (count && /\b(?:stock|inventory|count|counted|system|recorded|on hand|on the shelf)\b/iu.test(text)) {
    return { kind: 'count', quantity: stockNumber(count[1]), reason: reasonFrom(text) };
  }
  if (!/\b(?:price|pricing|selling rate|mrp)\b/iu.test(text)) return;
  if (!/\b(?:raise|increase|bump|reduce|decrease|lower|set|change|update|adjust|make)\b/iu.test(text)) return;
  if (/\b(?:stock|quantity|inventory)\b/iu.test(text) && /\b(?:add|restock|receive|create|register)\b/iu.test(text)) return;
  const change = text.match(/\b(raise|increase|bump|reduce|decrease|lower)\b[^.!?]*?\bby\s+(.+)/iu);
  if (change) {
    const amount = money(change[2]);
    return { kind: 'price', mode: 'change', amount: /reduce|decrease|lower/iu.test(change[1]) ? -amount : amount };
  }
  const set = text.match(/\b(?:from\s+(.+?)\s+)?to\s+([^!?]+)/iu);
  if (set) return { kind: 'price', mode: 'set', amount: money(set[2]), previous: set[1] === undefined ? undefined : money(set[1]) };
}

function catalogText(text: string) {
  const capacity = text.replace(/(\d+(?:\.\d+)?)\s*[- ]?\s*(ml|millilit(?:er|re)s?|lit(?:er|re)s?|l)\b/giu,
    (_, size: string, unit: string) => ` ${Math.round(Number(size) * (/^m/iu.test(unit) ? 1 : 1000))}ml `);
  return normalize(capacity).replace(/\b(bottle|pack|can|cup)s\b/gu, '$1').replace(/\bsandwiches\b/gu, 'sandwich');
}

const names = (item: InventoryItem) => [item.englishName, item.id, item.hindiName ?? '', ...item.aliases].map(catalogText).filter(Boolean);
const contains = (text: string, term: string) => ` ${text} `.includes(` ${term} `);
const sizes = (text: string) => text.match(/\b\d+ml\b/gu) ?? [];

export function matchMayaProducts(text: string, items: InventoryItem[], followup = false) {
  const query = catalogText(text);
  const requestedSizes = sizes(query);
  const scored = items.map((item) => {
    const labels = names(item);
    const itemSizes = labels.flatMap(sizes);
    const matchingSize = requestedSizes.some((size) => itemSizes.includes(size));
    if (requestedSizes.length && !matchingSize) return { item, score: 0 };
    const score = Math.max(0, ...labels.flatMap((label) => {
      if (contains(query, label)) return [label.split(' ').length === 1 ? 1 : label.split(' ').length * 10];
      const base = label.replace(/\b\d+ml\b/gu, '').replace(/\b(?:small|large|medium)\b/gu, '').replace(/\s+/gu, ' ').trim();
      if (base && contains(query, base)) return [base.split(' ').length === 1 ? 1 : base.split(' ').length * 10];
      const terms = base.split(' ').filter((word) => word.length >= 3 && !/^(bottle|pack|cup|can)$/u.test(word));
      return terms.some((word) => contains(query, word)) ? [1] : [0];
    }));
    const qualifier = ['small', 'medium', 'large'].some((word) => contains(query, word) && labels.some((label) => contains(label, word)));
    const eligible = score > 0 || followup && (matchingSize || qualifier);
    return { item, score: eligible ? score + (matchingSize ? 100 : 0) + (qualifier ? 100 : 0) : 0 };
  });
  const best = Math.max(0, ...scored.map(({ score }) => score));
  return best ? scored.filter(({ score }) => score === best).map(({ item }) => item) : [];
}

function nextPrice(intent: Extract<Intent, { kind: 'price' }>, item: InventoryItem) {
  return intent.mode === 'set' ? intent.amount : item.pricePaise + intent.amount;
}
const priceLabel = (intent: Extract<Intent, { kind: 'price' }>, item: InventoryItem) => {
  const next = nextPrice(intent, item);
  return `${item.englishName} from ${formatINR(item.pricePaise)}${isWhole(next) ? ` to ${formatINR(next)}` : ' (the requested change is invalid)'}`;
};

export function mayaInventory(text: string, inventory: Inventory, now: number, pending?: MayaInventoryDraft): Outcome | undefined {
  const fresh = extract(text);
  const draft = pending && pending.expiresAt > now ? pending : undefined;
  const intent = fresh ?? draft?.intent;
  if (!intent) return;
  if (/^\s*(?:please\s+)?(?:do not|don['’]t|never)\b/iu.test(text)) return { kind: 'reply', reply: 'No inventory change requested.' };
  const live = Object.values(inventory.items).filter(({ availability }) => availability !== 'archived');
  const available = fresh ? live : live.filter(({ id }) => draft?.ids.includes(id));
  if (intent.kind === 'delivery' && (!isWhole(intent.received) || !intent.received ||
      !isWhole(intent.damaged) || intent.damaged > intent.received)) {
    return { kind: 'reply', reply: 'Give the total delivered and the damaged count. The damaged count cannot exceed the delivery.' };
  }
  if (intent.kind === 'count' && !isWhole(intent.quantity)) return { kind: 'reply', reply: 'Give the physical count as a whole number of units.' };
  if (intent.kind === 'price' && (!Number.isSafeInteger(intent.amount) ||
      (intent.previous !== undefined && !isWhole(intent.previous)))) return { kind: 'reply', reply: 'Give valid prices in rupees and paise.' };

  const answeringReason = !fresh && intent.kind === 'count' && available.length === 1 && !intent.reason;
  const all = !fresh && draft?.allowAll && intent.kind === 'price' &&
    /^(?:please )?(?:both|all)(?: (?:items|of them|variants))?(?: please)?$/u.test(normalize(text));
  const ordinal = !fresh && !answeringReason ? /^(?:option|number) (\d+)$/u.exec(normalize(text)) : null;
  const chosen = ordinal ? inventory.items[draft!.ids[Number(ordinal[1]) - 1]] : undefined;
  const selected = all || answeringReason ? available : chosen && available.includes(chosen) ? [chosen] : matchMayaProducts(text, available, !fresh);
  const ask = (reply: string, candidates: InventoryItem[], allowAll?: true): Outcome => ({
    kind: 'ask', reply, draft: { intent, ids: candidates.map(({ id }) => id), expiresAt: (!fresh && draft?.expiresAt) || now + 600_000, allowAll },
  });
  if (!selected.length || selected.length > 1 && !all) {
    const candidates = selected.length ? selected : available;
    const alternatives = selected.length || !fresh ? candidates : [];
    if (!candidates.length) return { kind: 'reply', reply: 'There are no matching catalog items available to update.' };
    if (intent.kind === 'price' && alternatives.length > 1 && alternatives.length <= 8 && (selected.length || draft?.allowAll)) {
      return ask(`Which should I update: ${alternatives.map((item, i) => `option ${i + 1}, ${priceLabel(intent, item)}`).join(' or ')}? You can also say all.`, alternatives, true);
    }
    const names = alternatives.length && alternatives.length <= 8
      ? ` Choose ${alternatives.map((item) => item.englishName).join(' or ')}.` : '';
    const delivery = intent.kind === 'delivery' ? ` Of the ${intent.received} received, ${intent.received - intent.damaged} are usable and ${intent.damaged} were damaged.` : '';
    return ask(`Which catalog product should I use? ${names}${delivery}`.replace(/\s+/gu, ' ').trim(), candidates);
  }

  const at = new Date(now).toISOString();
  const actions: Action[] = [];
  const adjust = (item: InventoryItem, updates: Partial<Extract<Action['action'], { kind: 'adjust' }>>) => {
    actions.push({ type: 'INVENTORY', action: { kind: 'adjust', id: item.id, revision: item.revision, at, source: 'Staff voice', ...updates } });
  };
  const item = selected[0];
  let description: string;
  const fields: ActionSummary['fields'] = [];
  if (intent.kind === 'delivery') {
    const net = intent.received - intent.damaged;
    const acceptedOnly = process.env.MAYA_INVENTORY_RECEIPT_POLICY?.trim() === 'accepted-only';
    const end = item.quantity + net;
    if (!isWhole(end) || !acceptedOnly && !isWhole(item.quantity + intent.received)) {
      return { kind: 'reply', reply: 'That delivery would exceed the supported stock count.' };
    }
    if (acceptedOnly && !net) return { kind: 'reply', reply: 'All units were rejected. There is no accepted stock to add.' };
    const receipt = acceptedOnly ? net : intent.received;
    adjust(item, { movement: { kind: 'receive', quantity: receipt }, reason: acceptedOnly
      ? `Accepted ${net} of ${intent.received}. Rejected ${intent.damaged}. ${intent.reason}`.slice(0, 160) : 'Supplier delivery' });
    if (!acceptedOnly && intent.damaged) adjust({ ...item, revision: item.revision + 1 }, {
      movement: { kind: 'wastage', quantity: intent.damaged }, reason: intent.reason.slice(0, 160),
    });
    description = `${item.englishName}: ${acceptedOnly ? `receive ${net} accepted units and note ${intent.damaged} rejected` :
      `receive ${receipt} units${intent.damaged ? ` and record ${intent.damaged} as wastage` : ''}`}. ${intent.reason}. Net increase ${net}, taking stock from ${item.quantity} to ${end}.`;
    fields.push({ label: 'Receipt', value: String(receipt) }, { label: acceptedOnly ? 'Rejected' : 'Wastage', value: String(intent.damaged) },
      { label: 'Available stock', value: `${item.quantity} → ${end}` });
  } else if (intent.kind === 'count') {
    const reason = (intent.reason ?? (answeringReason ? text.replace(/^\s*reason\s*[:=]\s*/iu, '') : '')).trim().replace(/[.!?]+$/u, '');
    const change = intent.quantity - item.quantity;
    if (!change) return { kind: 'reply', reply: `${item.englishName} already has ${intent.quantity} units recorded.` };
    description = `${item.englishName} stock correction from ${item.quantity} to ${intent.quantity}, a ${change < 0 ? 'reduction' : 'increase'} of ${Math.abs(change)} units.`;
    if (!reason || reason.length > 160 || !/\p{L}/u.test(reason)) return ask(`${description} Please give the reason for the discrepancy.`, [item]);
    adjust(item, { movement: { kind: 'correct', quantity: intent.quantity }, reason });
    description += ` Reason: ${reason}.`;
    fields.push({ label: 'Recorded → counted', value: `${item.quantity} → ${intent.quantity}` }, { label: 'Reason', value: reason });
  } else {
    const mismatch = selected.find((item) => intent.previous !== undefined && item.pricePaise !== intent.previous);
    if (mismatch) return { kind: 'reply', reply: `${mismatch.englishName} is currently ${formatINR(mismatch.pricePaise)}. Please restate the intended change using the current price.` };
    if (selected.some((item) => !isWhole(nextPrice(intent, item)))) return { kind: 'reply', reply: 'That change would produce an invalid selling price.' };
    const changed = selected.filter((item) => item.pricePaise !== nextPrice(intent, item));
    if (!changed.length) return { kind: 'reply', reply: 'The selected prices already match.' };
    for (const item of changed) {
      const price = nextPrice(intent, item);
      adjust(item, { pricePaise: price });
      fields.push({ label: item.englishName, value: `${formatINR(item.pricePaise)} → ${formatINR(price)}` });
    }
    description = `Update ${changed.map((item) => priceLabel(intent, item)).join(' and ')}.`;
  }
  return { kind: 'preview', description, actions, summary: { title: 'Review inventory update', fields } };
}

export function auditMayaInventory(before: StoreState, after: StoreState, staffId: string, at: string): StoreState {
  const inventory = after.inventory;
  if (!inventory || before === after) return after;
  const start = before.inventory?.activity.length ?? 0;
  return { ...after, inventory: { ...inventory, activity: [
    ...inventory.activity.slice(0, start),
    ...inventory.activity.slice(start).map((row) => ({ ...row, staffId, at })),
  ] } };
}
