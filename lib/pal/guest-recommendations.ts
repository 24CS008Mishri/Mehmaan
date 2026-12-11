import { formatINR } from '../billing';
import { lineTotal, orderLines, parsePrice, type Inventory, type InventoryItem } from '../inventory';
import { normalize, spokenNumber } from '../voice/parse';
import { catalogMentions, spokenItemName, spokenProduct, type DraftOrderLine } from './guest-order';
import { spokenAvailability } from './guest-stock';
import type { OrderCondition } from './guest-dietary';

export type GuestBudget = { paise: number; strict: boolean };
type Advice = { message: string; offer: GuestOffer; eligible?: InventoryItem[] };
export type GuestOffer = ({ kind: 'proposal' | 'unavailable'; lines: DraftOrderLine[]; replacement?: { index: number; ids: string[] } } |
  { kind: 'options'; ids: string[]; quantity?: number } | { kind: 'quantity'; id: string }) & {
    budget?: GuestBudget; condition?: OrderCondition; exposureId?: string;
  };

const amountWords = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)';
const quantityWords = `(?:\\d+|${amountWords})`;
const amountPattern = `(?:\\d+(?:,\\d{2,3})*(?:\\.\\d{1,2})?|${amountWords}(?:(?:[ -]| and )${amountWords})*)`;
const budgetMarker = /\b(?:budget(?:\s+(?:of|is))?|under|less\s+than|below|up\s+to|no\s+more\s+than|at\s+most|can\s+spend|spend\s+(?:up\s+to|at\s+most)|maximum(?:\s+of)?)\s+/iu;
const namedAmount = new RegExp(`^\\s*(?:₹\\s*|(?:inr|rs\\.?)\\s*)?(${amountPattern})(?:\\s*(?:rupees?|only)\\b)?`, 'iu');
const currencyAmount = new RegExp(`(?:₹\\s*|\\b(?:inr|rs\\.?)\\s*)(${amountPattern})|\\b(${amountPattern})\\s+rupees?\\b`, 'iu');
const food = /\b(?:eat|hungry|food|meal|meals|snack|snacks|dinner|lunch|breakfast)\b/u;
const drink = /\b(?:drink|drinks|beverage|beverages|thirsty|thirst)\b/u;
const indirect = /\b(?:could use|feel like|feeling|something|anything|forgot|left .+ at home|ran out|looking for|suggest|recommend|need .+ to (?:eat|drink))\b/u;
const restriction = /\b(?:no|without|avoid|except|anything but)\b([^,.;!?]+)/iu;

function rupees(value: string) {
  if (/^\d/u.test(value)) return parsePrice(value.replaceAll(',', ''));
  const extra = new Map([['forty', 40], ['fifty', 50], ['sixty', 60], ['seventy', 70], ['eighty', 80], ['ninety', 90]]);
  let group = 0;
  let total = 0;
  for (const token of normalize(value).split(' ')) {
    if (token === 'hundred') group *= 100;
    else if (token === 'thousand') { total += group * 1000; group = 0; }
    else if (token !== 'and') group += spokenNumber(token) ?? extra.get(token) ?? 0;
  }
  return (total + group) * 100;
}

export function readGuestBudget(text: string): { limit?: GuestBudget; rest: string } | undefined {
  const marker = budgetMarker.exec(text);
  const offset = marker ? marker.index + marker[0].length : 0;
  const tail = marker && namedAmount.exec(text.slice(offset));
  const standalone = !marker && /\b(?:i (?:only )?have|we (?:only )?have|i(?:'ve| have) got|keep it)\b/iu.test(text) && currencyAmount.exec(text);
  if (!marker && !standalone) return;
  const matched = tail || standalone;
  const mode = marker?.[0] ?? '';
  if (!matched) return { rest: text };
  const paise = rupees(matched[1] ?? matched[2]);
  const start = marker ? marker.index : matched.index;
  const end = marker ? offset + matched[0].length : matched.index + matched[0].length;
  const rest = `${text.slice(0, start)} ${text.slice(end)}`;
  if (!Number.isSafeInteger(paise) || /\s+or\s+(?:₹|\d)/iu.test(text.slice(end))) return { rest };
  return { limit: { paise: paise!, strict: /\b(?:under|less\s+than|below)\b/iu.test(mode) }, rest };
}

const cap = (budget: GuestBudget) => budget.paise - Number(budget.strict);
export const withinGuestBudget = (amount: number, budget: GuestBudget) => amount <= cap(budget);
const describeBudget = (budget: GuestBudget) => `${budget.strict ? 'under' : 'up to'} ${formatINR(budget.paise)}`;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function rank(a: InventoryItem, b: InventoryItem) {
  return (a.recommendationRank ?? Number.MAX_SAFE_INTEGER) - (b.recommendationRank ?? Number.MAX_SAFE_INTEGER) ||
    a.pricePaise - b.pricePaise || a.englishName.localeCompare(b.englishName);
}

export function refreshmentsRequested(text: string) {
  const words = normalize(text);
  return /\b(?:what|which|any|suggest|recommend|show|see|browse)\b.*\b(?:refreshments?|snacks? and drinks?|room service menu|menu options)\b|\b(?:refreshments?|room service menu)\b.*\b(?:available|options)\b/u.test(words) ||
    /(?:जलपान|नाश्ता|खाने पीने|નાસ્તો|અલ્પાહાર|अल्पोपहार|खाण्यापिण्याचे|சிற்றுண்டி|பானங்கள்).*(?:क्या|कौन|उपलब्ध|क्या क्या|શું|કયા|મળે|काय|कोणते|என்ன|கிடைக்கும்)|(?:क्या|कौन|શું|काय|என்ன).*(?:जलपान|नाश्ता|નાસ્તો|अल्पोपहार|சிற்றுண்டி)/u.test(words);
}

export function refreshmentOptions(catalog: readonly InventoryItem[]) {
  const active = catalog.filter(({ category, availability, quantity }) =>
    availability === 'active' && quantity > 0 && /^(?:drink|beverage|snack|meal|food)s?$/iu.test(category))
    .filter((item) => !item.pricePending).sort(rank);
  const drinks = active.filter(({ category }) => /^(?:drink|beverage)s?$/iu.test(category));
  const food = active.filter((item) => !drinks.includes(item));
  const groups = new Set<string>();
  return [drinks[0], food[0], ...drinks.slice(1), ...food.slice(1)].filter((item): item is InventoryItem => {
    if (!item) return false;
    const group = item.volumeMl ? normalize(item.englishName).replace(/\s+\d+\s*(?:ml|l)$/u, '') : item.id;
    if (groups.has(group)) return false;
    groups.add(group);
    return true;
  }).slice(0, 3);
}

function categoryQuantity(text: string, category: 'food' | 'drink') {
  const name = category === 'food' ? '(?:meals?|snacks?|dinners?|lunches?|food items?)' : '(?:drinks?|beverages?)';
  return spokenNumber(new RegExp(`\\b(${quantityWords})\\s+(?:(?:hot|cold)\\s+)?${name}\\b`, 'u').exec(text)?.[1]);
}

export function offeredQuantity(text: string) {
  const clean = normalize(text);
  const match = new RegExp(`^(?:(?:please|make it|i want|id like|can i get) )?(${quantityWords})(?: (?:please|thanks|cups?|bottles?|servings?|pieces?))*$`, 'u').exec(clean);
  return spokenNumber(match?.[1]);
}

export function substituteGuestOption(text: string, draft: readonly DraftOrderLine[], catalog: readonly InventoryItem[]) {
  if (!/\b(?:instead|rather|prefer|switch to)\b/u.test(normalize(text))) return;
  const [replacement, other] = catalogMentions(text, catalog);
  if (!replacement || other) return;
  const type = ({ category }: InventoryItem) => /^(?:snack|meal|food|breakfast|lunch|dinner)$/iu.test(category) ? 'food' : category.toLowerCase();
  const types = new Set(catalog.filter(({ id }) => replacement.ids.includes(id)).map(type));
  if (types.size !== 1) return;
  const matching = draft.flatMap(({ ids }, index) =>
    catalog.some((item) => ids.includes(item.id) && types.has(type(item))) ? [index] : []);
  if (matching.length !== 1) return;
  return draft.map((line, index) => index === matching[0] ? { ...line, ids: replacement.ids,
    quantity: replacement.explicitQuantity ? replacement.quantity : line.quantity } : line);
}

type Slot = { items: InventoryItem[]; quantity: number; note?: string };

function pickWithin(slots: Slot[], budget: GuestBudget): DraftOrderLine[] | undefined {
  if (!slots.length || slots.some(({ items, quantity }) => !items.length || quantity < 1) || slots.reduce((sum, { quantity }) => sum + quantity, 0) > 250) return;
  const minimum = slots.map(({ items, quantity }) => Math.min(...items.map(({ pricePaise }) => pricePaise)) * quantity);
  const used = new Map<string, number>();
  const lines: DraftOrderLine[] = [];
  let remainingChecks = 20_000;

  function place(index: number, left: number): boolean {
    if (index === slots.length) return true;
    if (remainingChecks-- <= 0 || minimum.slice(index).reduce((sum, price) => sum + price, 0) > left) return false;
    const { items, quantity, note } = slots[index];
    for (const item of items) {
      const before = used.get(item.id) ?? 0;
      const price = item.pricePaise * quantity;
      if (before + quantity > item.quantity || price > left) continue;
      used.set(item.id, before + quantity);
      lines.push({ ids: [item.id], quantity, ...(note && { note }) });
      if (place(index + 1, left - price)) return true;
      lines.pop();
      used.set(item.id, before);
    }
    return false;
  }
  return place(0, cap(budget)) ? lines : undefined;
}

export function recommendGuestOrder(text: string, catalog: readonly InventoryItem[], inventory: Inventory,
  budgetRequest?: ReturnType<typeof readGuestBudget>,
  sortEligible?: (items: readonly InventoryItem[]) => InventoryItem[]): Advice | undefined {
  const budget = budgetRequest?.limit;
  const instruction = budgetRequest?.rest ?? text;
  const words = normalize(instruction);
  const temperature = /\b(?:hot|warm)\b/u.test(words) ? 'hot' : /\b(?:cold|chilled|iced)\b/u.test(words) ? 'cold' : undefined;
  const categories = [...(food.test(words) ? ['food' as const] : []), ...(drink.test(words) ? ['drink' as const] : [])];
  if (!budgetRequest && !indirect.test(words)) return;

  const excluded = new Set(catalogMentions(restriction.exec(instruction)?.[1] ?? '', catalog).flatMap(({ ids }) => ids));
  const requested = catalogMentions(instruction.replace(restriction, ''), catalog);
  const sellable = catalog.filter((item) => !excluded.has(item.id) && !spokenAvailability(item)).sort(rank);
  const byCategory = (category: 'food' | 'drink') => sellable.filter((item) => category === 'food' ?
    /^(?:snack|meal|food|breakfast|lunch|dinner)$/iu.test(item.category) :
    /^beverage$/iu.test(item.category) && (!temperature || item.temperature === temperature));
  const unavailable = (message: string): Advice => ({ message, offer: { kind: 'unavailable', lines: [], budget } });

  if (budgetRequest && !budget) return unavailable('What is your budget in rupees?');
  if (!requested.length && !categories.length) {
    if (budget) return unavailable('Would you like food, a drink, or both within that budget?');
    if (temperature) return unavailable(`Would you like a ${temperature} drink or something to eat?`);
    return;
  }
  const matchesCategory = (item: InventoryItem, category: 'food' | 'drink') => byCategory(category).some(({ id }) => id === item.id);
  const slots: Slot[] = requested.map(({ ids, quantity }) => ({ items: sellable.filter((item) => ids.includes(item.id) && item.quantity >= quantity), quantity }));
  for (const category of categories) {
    if (requested.some(({ ids }) => ids.some((id) => catalog.some((item) => item.id === id && matchesCategory(item, category))))) continue;
    const quantity = categoryQuantity(words, category) ?? 1;
    slots.push({ items: byCategory(category).filter((item) => item.quantity >= quantity), quantity });
  }

  if (budget) {
    const draft = pickWithin(slots, budget);
    if (!draft) return unavailable(`I couldn’t find an available combination ${describeBudget(budget)} for that request. Would you like to change the items or the budget?`);
    const lines = orderLines(inventory, draft.flatMap(({ ids, quantity }) => Array<string>(quantity).fill(ids[0])))!;
    const combination = new Intl.ListFormat('en-IN').format(lines.map(({ itemId, name, quantity }) => {
      const item = inventory.items[itemId];
      const product = spokenProduct(item ? spokenItemName(item) : name, quantity !== 1);
      return quantity === 1 ? `${/^[aeiou]/iu.test(product) ? 'an' : 'a'} ${product}` : `${quantity} ${product}`;
    }));
    return { message: `${capitalize(combination)} would cost ${formatINR(lineTotal(lines))}, which is within your budget. Would you like that combination?`,
      offer: { kind: 'proposal', lines: draft, budget } };
  }

  if (requested.length === 1 && !slots[0].items.length && requested[0].ids.length === 1) {
    const item = catalog.find(({ id }) => id === requested[0].ids[0]);
    const reason = item && spokenAvailability(item);
    return unavailable(`${reason ?? 'That quantity is unavailable.'} Reception can help with other arrangements.`);
  }
  if (slots.length > 1) {
    const kinds = new Intl.ListFormat('en-IN').format(categories.length ? categories.map((kind) => kind === 'drink' ? 'a drink' : 'something to eat') : ['the listed items']);
    return unavailable(`Which items would you like for ${kinds}? I can also suggest a combination if you give me a budget.`);
  }
  const eligible = !requested.length && !restriction.test(instruction) && slots[0]?.items.length >= 2 &&
    slots[0].items.length <= 12 ? slots[0].items : undefined;
  const options = (eligible && sortEligible ? sortEligible(eligible) : slots[0]?.items)?.slice(0, 2) ?? [];
  if (!options.length) return unavailable(`I don’t see an available option${temperature ? ` for a ${temperature} drink` : ''} on the current menu. Reception can help.`);
  const names = new Intl.ListFormat('en-IN').format(options.map((item) => {
    const name = spokenProduct(spokenItemName(item), false);
    return item.pricePaise ? `${name} for ${formatINR(item.pricePaise)}` : `complimentary ${name}`;
  }));
  const quantity = requested[0]?.explicitQuantity || categoryQuantity(words, categories[0] ?? 'food') !== undefined ? slots[0].quantity : undefined;
  return options.length === 1 && quantity === undefined
    ? { message: `We currently have ${names}. How many would you like?`, offer: { kind: 'quantity', id: options[0].id } }
    : { message: `We currently have ${names}. Which would you prefer?`,
      offer: { kind: 'options', ids: options.map(({ id }) => id), quantity }, eligible };
}
