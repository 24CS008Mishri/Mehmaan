import { formatINR } from '../billing';
import { isWhole, parsePrice, type Inventory, type Movement } from '../inventory';
import { normalize, spokenNumber } from './parse';

export type StockPlan = { movement?: Movement; pricePaise?: number; reason: string };
export type CreateDraft = { name?: string; pricePaise?: number; quantity?: number };
export type CreationQuestion = { draft: CreateDraft; field: 'name' | 'pricePaise' | 'quantity' | 'correction'; value?: number };
export type InventoryCommand =
  | { kind: 'read'; reply: string; existingId?: string }
  | { kind: 'ask'; reply: string; pending: CreationQuestion }
  | { kind: 'create'; item: Required<CreateDraft> }
  | { kind: 'preview'; ids: string[]; plan: StockPlan };

const creation = /\b(?:create|introduce|register|launch|new\s+(?:(?:menu|inventory)\s+)?(?:product|item)|(?:naya|nayi|naye)\s+(?:item|product))\b|नया\s+(?:आइटम|सामान)|નવું\s+(?:આઇટમ|વસ્તુ)/iu;
const correction = /\b(?:actually|instead|sorry|i mean|no\b|rather|correction|make that|mera matlab)\b|असल में|मेरा मतलब/u;
const fieldPattern = /\b(?:(?:selling\s+)?price|mrp|cost|rate|opening\s+(?:stock|quantity|balance)|initial\s+(?:stock|quantity|count)|quantity|count|stock|on\s+hand|in\s+stock|qeemat|keemat|daam)\b|कीमत|दाम|मात्रा|स्टॉक|ભાવ|કિંમત|જથ્થો|સ્ટોક/giu;
const isPriceField = /price|mrp|cost|rate|qeemat|keemat|daam|कीमत|दाम|ભાવ|કિંમત/iu;
const skip = /^(?:is|are|to|of|at|as|for|the|it|that|be|make|set|mein|me|hai|hain|ko|ka|karo|kar|do|₹|inr|rs|rupees?|rupaye| रुपये|है|में|करो|છે|માં)$/u;
const tens: Record<string, number> = {
  forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  chalis: 40, chaalis: 40, pachas: 50, pachaas: 50, pachhas: 50, saath: 60,
  sattar: 70, assi: 80, nabbe: 90, पचास: 50, चालीस: 40, पच्चीस: 25, પચાસ: 50, ચાલીસ: 40,
};
const numeral = (word: string) => spokenNumber(word) ?? tens[word];

export function numberFrom(text: string): number | undefined {
  const raw = text.normalize('NFKC').toLowerCase().replace(/[०-९૦-૯]/gu,
    (digit) => String(digit.charCodeAt(0) - (digit < '૦' ? 0x0966 : 0x0ae6)));
  if (/[-−]\s*\d|\bminus\b/u.test(raw)) return;
  const tokens = raw.match(/\d+(?:\.\d+)?|[\p{L}\p{M}]+|₹/gu) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    if (skip.test(tokens[i])) continue;
    if (/^\d+(?:\.\d+)?$/u.test(tokens[i])) return Number(tokens[i]);
    const value = numeral(tokens[i]);
    if (value === undefined) continue;
    if (/^(?:hundred|sau|सौ|સો)$/u.test(tokens[i + 1] ?? '')) {
      return value * 100 + (numeral(tokens[i + (tokens[i + 2] === 'and' ? 3 : 2)] ?? '') ?? 0);
    }
    const next = numeral(tokens[i + 1] ?? '');
    return value >= 20 && value % 10 === 0 && next !== undefined && next > 0 && next < 10 ? value + next : value;
  }
}

function currency(value: number | undefined) {
  return value === undefined ? undefined : parsePrice(String(value));
}

function fields(text: string) {
  const markers = [...text.matchAll(fieldPattern)];
  let pricePaise: number | undefined;
  let quantity: number | undefined;
  let stockText = text;
  for (const [index, marker] of markers.entries()) {
    const begin = marker.index ?? 0;
    const end = markers[index + 1]?.index ?? text.length;
    const part = text.slice(begin + marker[0].length, end);
    const revised = part.split(correction).at(-1) ?? part;
    const value = numberFrom(revised);
    if (isPriceField.test(marker[0])) {
      if (value !== undefined) pricePaise = currency(value);
      stockText = stockText.replace(text.slice(begin, end), ' ');
    } else if (value !== undefined && isWhole(value)) quantity = value;
  }
  if (pricePaise === undefined) {
    const money = /₹\s*(\d+(?:\.\d+)?)/u.exec(text) ??
      /(?:^|\s)((?:\d+(?:\.\d+)?|[\p{L}\p{M}]+(?:[- ]+[\p{L}\p{M}]+)?))\s+(?:rupees?|rupaye|rupay|rs|रुपये|રૂપિયા)\b/iu.exec(text);
    if (money) {
      pricePaise = currency(numberFrom(money[1]));
      stockText = stockText.replace(money[0], ' ');
    }
  }
  return { pricePaise, quantity, stockText, markers };
}

function displayName(name: string) {
  return name.trim().replace(/\s+/g, ' ').replace(/^\p{L}/u, (first) => first.toLocaleUpperCase());
}

function productName(text: string, explicit: boolean) {
  let fragment = text.replace(/^[\s,.:;!?-]*(?:please|kindly)\s+/iu, '');
  if (explicit) {
    const match = creation.exec(fragment);
    if (match) fragment = fragment.slice(match.index + match[0].length);
  } else {
    fragment = fragment.replace(/^.*?\b(?:add|receive|restock|replenish|top\s+up)\b/iu, '');
    fragment = fragment.replace(/^\s*(?:(?:\d+|[a-z-]+)\s+){1,2}(?=(?:cups?|bottles?|pieces?|units?|of)\b)/iu, '');
    fragment = fragment.replace(/^\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|do|bees)\s+/iu, '');
    fragment = fragment.replace(/^\s*(?:(?:cups?|bottles?|pieces?|units?)\s+)?(?:of\s+)?/iu, '');
  }
  const name = fragment
    .replace(/^\s*(?:(?:a|an|the|new|menu|inventory|item|product|called|named|name|is|as)\s+)+/iu, '')
    .split(/[,;.!?]|\b(?:with|priced|price|cost|rate|quantity|stock|count|on\s+hand|at\s+₹|add\s+karo|please|and\s+(?:add|set|start|make))\b|₹/iu)[0]
    .replace(/\s+(?:with|for|and|at|in|ko|karo|add|to)\s*$/iu, '')
    .trim();
  if (!name || !/^\p{L}[\p{L}\p{M}\p{N}'’& -]{0,79}$/u.test(name)) return;
  return displayName(explicit ? name : name.replace(/(burger|bottle|sandwich|item|product|cup|piece)(?:es|s)$/iu, '$1'));
}

function selectedItems(text: string, inventory: Inventory) {
  const clean = normalize(text);
  const hits = Object.values(inventory.items).filter(({ availability }) => availability !== 'archived')
    .flatMap((item) => [item.englishName, item.hindiName ?? '', ...item.aliases].map(normalize).filter(Boolean)
      .flatMap((name) => {
        const phrase = ` ${name} `;
        const targets = [phrase, ` ${name}s `, ` ${name}es `];
        const padded = ` ${clean} `;
        return targets.flatMap((target) => {
          const start = padded.indexOf(target);
          return start < 0 ? [] : [{ id: item.id, start, size: name.length }];
        });
      }));
  return [...new Set(hits.filter((hit) => !hits.some((other) => other.size > hit.size &&
    other.start <= hit.start && other.start + other.size >= hit.start + hit.size)).map(({ id }) => id))];
}

export function completeCreation(draft: CreateDraft, inventory: Inventory, proposed = false): InventoryCommand {
  const existing = draft.name && Object.values(inventory.items).find((item) =>
    [item.englishName, item.hindiName].some((name) => name && normalize(name) === normalize(draft.name!)));
  if (existing) return {
    kind: 'read', existingId: existing.id,
    reply: `${existing.englishName} already exists. Restock it or open its details to edit it.`,
  };
  if (!draft.name) return { kind: 'ask', reply: 'What is the item called?', pending: { draft, field: 'name' } };
  if (draft.pricePaise === undefined) return {
    kind: 'ask', reply: proposed ? `Create ${draft.name}? What price should it sell for?` : `What price should ${draft.name} sell for?`,
    pending: { draft, field: 'pricePaise' },
  };
  if (draft.quantity === undefined) return { kind: 'ask', reply: 'How many units are in stock?', pending: { draft, field: 'quantity' } };
  return { kind: 'create', item: { name: draft.name, pricePaise: draft.pricePaise, quantity: draft.quantity } };
}

const mutation = /\b(?:add|receive|received|restock|replenish|top up|set|correct|update|change|reduce|remove|waste|wastage|damaged|spoiled|discard|badhao|kharab|kar do|kar dena)\b|जोड़ो|खराब|घटाओ|કરો/u;

export function inventoryCommand(text: string, inventory: Inventory, pending?: CreationQuestion): InventoryCommand | undefined {
  const clean = normalize(text);
  const raw = text.normalize('NFKC').toLowerCase();
  const isCreate = creation.test(raw);
  const values = fields(raw);
  if (pending && !isCreate && (!mutation.test(clean) || Boolean(values.markers.length && !selectedItems(text, inventory).length))) {
    const value = numberFrom(raw);
    const draft = { ...pending.draft };
    if (pending.field === 'correction') {
      if (/price|cost|rate|daam|कीमत|ભાવ/u.test(clean)) draft.pricePaise = currency(pending.value);
      else if (/\b(?:stock|count|quantity|units)\b|मात्रा|જથ્થો/u.test(clean) && pending.value !== undefined && isWhole(pending.value)) draft.quantity = pending.value;
      else return { kind: 'ask', pending, reply: 'Is that the selling price or the opening quantity?' };
    } else {
      if (values.pricePaise !== undefined) draft.pricePaise = values.pricePaise;
      if (values.quantity !== undefined) draft.quantity = values.quantity;
      if (pending.field === 'name') draft.name = productName(raw, true);
      if (!values.markers.length && pending.field === 'pricePaise') draft.pricePaise = values.pricePaise ?? currency(value);
      if (!values.markers.length && pending.field === 'quantity' && value !== undefined && isWhole(value)) draft.quantity = value;
    }
    return completeCreation(draft, inventory);
  }

  if (isCreate) {
    const draft = { name: productName(raw, true), pricePaise: values.pricePaise, quantity: values.quantity };
    const lastCorrection = [...raw.matchAll(new RegExp(correction.source, 'gu'))].at(-1);
    if (lastCorrection && values.markers.some((field) => isPriceField.test(field[0]) && field.index < lastCorrection.index) &&
        values.markers.some((field) => !isPriceField.test(field[0]) && field.index < lastCorrection.index) &&
        values.markers.every((field) => field.index < lastCorrection.index)) {
      const value = numberFrom(raw.slice(lastCorrection.index + lastCorrection[0].length));
      const previous = fields(raw.slice(0, lastCorrection.index));
      if (value !== undefined) return {
        kind: 'ask', reply: 'Is that the selling price or the opening quantity?',
        pending: { draft: { name: draft.name, pricePaise: previous.pricePaise, quantity: previous.quantity }, field: 'correction', value },
      };
    }
    return completeCreation(draft, inventory);
  }

  if (/\b(?:running low|low stock|stock low|stock kam|kam stock)\b/u.test(clean) && !mutation.test(clean)) {
    const low = Object.values(inventory.items).filter((item) => item.availability === 'active' && item.quantity <= item.lowStock);
    return { kind: 'read', reply: low.length ? low.map((item) => `${item.englishName}: ${item.quantity} ${item.unit}`).join('. ') + '.' :
      'No active items are at or below their low-stock threshold.' };
  }

  const ids = selectedItems(text, inventory);
  if (!mutation.test(clean)) {
    if (ids.length && /\b(?:what|how much|how many|kitna|kitni|ketlu|current)\b/u.test(clean) &&
      /\b(?:price|cost|stock|count|left|available)\b/u.test(clean)) {
      const price = /\b(?:price|cost)\b/u.test(clean);
      return { kind: 'read', reply: ids.map((id) => {
        const item = inventory.items[id];
        return price ? `${item.englishName}: ${formatINR(item.pricePaise)} per ${item.unit}.` :
          `${item.englishName}: ${item.quantity} in stock.`;
      }).join(' ') };
    }
    return;
  }
  const stockText = normalize(values.stockText);
  const kind = /\b(?:wastage|damaged|waste|spoiled|discard|kharab|reduce|remove)\b|खराब|घटाओ/u.test(stockText) ? 'wastage' :
    /\b(?:receive|received|add|restock|replenish|top up|badhao)\b|जोड़ो/u.test(stockText) ? 'receive' :
      /\b(?:stock|count|quantity|on hand)\b|स्टॉक|જથ્થો/u.test(stockText) ? 'correct' : undefined;
  const corrected = values.stockText.split(correction);
  const quantity = kind === 'correct' ? values.quantity :
    kind ? numberFrom(corrected.at(-1) ?? '') : undefined;
  if (!ids.length && kind === 'receive') return completeCreation({
    name: productName(raw, false), quantity: quantity !== undefined && isWhole(quantity) && quantity > 0 ? quantity : undefined,
    pricePaise: values.pricePaise,
  }, inventory, true);
  if (!ids.length) return { kind: 'read', reply: 'Which item should I change? Say its full name or an alias.' };
  if (kind && (quantity === undefined || !isWhole(quantity) || (kind !== 'correct' && quantity === 0))) {
    return { kind: 'read', reply: 'Specify a whole-unit quantity for the stock change.' };
  }
  if (!kind && values.pricePaise === undefined) {
    return { kind: 'read', reply: 'What selling price or stock change would you like?' };
  }
  return {
    kind: 'preview', ids,
    plan: {
      movement: kind && quantity !== undefined ? { kind, quantity } : undefined,
      pricePaise: values.pricePaise,
      reason: kind === 'wastage' && /\bdamaged\b/u.test(clean) ? 'Damaged stock' : '',
    },
  };
}
