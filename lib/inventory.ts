import { menu } from '../workflows/guest-data/room-service-menu';
import type { BillLine } from './billing';
import { foodFactsSchema, type FoodFacts } from './food-facts';

export type CatalogName = { id: string; englishName: string; hindiName?: string; aliases: readonly string[]; unit?: string };
export type ItemDetails = CatalogName & { category: string; unit: string; pricePaise: number; lowStock: number; foodFacts?: FoodFacts | null };
export type InventoryItem = ItemDetails & {
  volumeMl?: number;
  temperature?: 'hot' | 'cold';
  recommendationRank?: number;
  pricePending?: true;
  quantity: number; availability: 'active' | 'paused' | 'archived'; revision: number;
};
export type Activity = {
  id: string; itemId: string; before: number; after: number; change: number; at: string;
  source: 'Opening stock' | 'Staff dashboard' | 'Staff voice' | 'Guest order' | 'Order cancellation';
  kind: 'opening' | 'receive' | 'wastage' | 'correct' | 'price' | 'order' | 'return' | 'amendment';
  reason?: string; orderId?: string; oldPrice?: number; newPrice?: number;
};
export type Inventory = { items: Record<string, InventoryItem>; activity: Activity[] };
export const defaultItemDetails = { category: 'Snack', unit: 'piece', lowStock: 2 };
const itemName = (name: string) => name.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, ' ');
export type Movement = { kind: 'receive' | 'wastage' | 'correct'; quantity: number };
export type InventoryAction =
  | { kind: 'create'; item: ItemDetails; quantity: number; at: string; source?: 'Staff voice' }
  | { kind: 'edit'; item: ItemDetails; revision: number; at: string }
  | { kind: 'availability'; id: string; availability: InventoryItem['availability']; revision: number }
  | { kind: 'delete'; id: string; revision: number }
  | { kind: 'adjust'; id: string; revision: number; movement?: Movement; pricePaise?: number;
      reason?: string; at: string; source: 'Staff dashboard' | 'Staff voice' };

const extraAliases: Record<string, readonly string[]> = {
  chai: ['ચા'], coffee: ['કોફી'], 'water-bottle': ['water', 'pani', 'પાણી', 'पानी'],
  'extra-blanket': ['blanket', 'kambal', 'dhablo', 'कंबल', 'ધાબળો'], pillow: ['oshiku', 'ઓશીકું'],
  towel: ['tuval', 'ટુવાલ', 'टॉवल'], toothbrush: ['tooth brush', 'टूथब्रश', 'ટૂથબ્રશ'],
  soap: ['soap', 'sabu', 'साबुन', 'સાબુ'], 'lime-soda': ['lime soda'], samosa: ['સમોસા'],
  dhokla: ['ઢોકળા'], 'masala-dosa': ['dosa', 'डोसा', 'ઢોસો'], 'aloo-paratha': ['paratha'],
};

export function parsePrice(value: string): number | undefined {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/u.exec(value.trim());
  if (!match) return;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return isWhole(paise) ? paise : undefined;
}

export const isWhole = (value: number) => Number.isSafeInteger(value) && value >= 0;
export function seedInventory(stock: Readonly<Record<string, number>> = {}): Inventory {
  return { items: Object.fromEntries(menu.map((item) => [item.id, {
    id: item.id, englishName: item.englishName, hindiName: item.hindiName,
    aliases: [...item.aliases, ...(extraAliases[item.id] ?? [])], category: item.category,
    unit: item.unit ?? (item.category === 'Beverage' ? 'cup' : item.category === 'Meal' ? 'plate' : 'piece'),
    ...(item.volumeMl && { volumeMl: item.volumeMl }),
    ...(item.temperature && { temperature: item.temperature }),
    ...(item.recommendationRank !== undefined && { recommendationRank: item.recommendationRank }),
    pricePaise: item.price === null ? 0 : parsePrice(item.price.slice(1))!,
    ...(item.price === null && { pricePending: true }), quantity: stock[item.id] ?? item.stock, lowStock: 5,
    availability: 'active', revision: 0,
  }])), activity: [] };
}

const defaults = seedInventory();
export const defaultCatalog: readonly CatalogName[] = Object.values(defaults.items);
export function inventoryFor(state: { inventory?: Inventory; stock?: Readonly<Record<string, number>> }) {
  return state.inventory ?? (state.stock ? seedInventory(state.stock) : defaults);
}

export function orderCatalog(inventory: Inventory) {
  // Keep unavailable names recognizable so they cannot fall through to a similar item.
  return Object.values(inventory.items).map((item) => {
    const configured = defaults.items[item.id];
    const localizedAliases: Record<string, readonly string[]> = {
      'water-bottle': ['પાણીની બોટલ', 'પાણીની બોટલો', 'पानी की बोतलें', 'पाण्याची बाटली', 'தண்ணீர் பாட்டில்'],
      chai: ['தேநீர்', 'चहा'], tea: ['चाय', 'चहा', 'தேநீர்', 'टी', 'ચા'], coffee: ['कॉफी', 'காபி', 'காப்பி'],
      sandwich: ['सँडविच', 'सॅंडविच', 'सॅन्डविच', 'सँडविचेस'],
      towel: ['टॉवेल'],
    };
    const aliases = [...new Set([...item.aliases, ...(localizedAliases[item.id] ?? [])])];
    return { ...item, aliases, temperature: item.temperature ?? configured?.temperature,
      recommendationRank: item.recommendationRank ?? configured?.recommendationRank, volumeMl: item.volumeMl ?? configured?.volumeMl };
  });
}

export function adjustedQuantity(quantity: number, movement?: Movement) {
  if (!movement) return quantity;
  if (movement.kind === 'correct') return movement.quantity;
  return quantity + (movement.kind === 'receive' ? movement.quantity : -movement.quantity);
}

function validDetails(item: ItemDetails) {
  return /^[a-z0-9-]{1,80}$/u.test(item.id) && !['constructor', 'prototype'].includes(item.id) &&
    [item.englishName, item.category, item.unit].every((value) => value.trim().length > 0 && value.length <= 80) &&
    isWhole(item.pricePaise) && isWhole(item.lowStock) && item.aliases.length <= 20 &&
    item.aliases.every((alias) => alias.trim().length > 0 && alias.length <= 80) &&
    (item.foodFacts == null || foodFactsSchema.safeParse(item.foodFacts).success);
}

export function canDeleteItem(inventory: Inventory, id: string, orderedIds: ReadonlySet<string>) {
  return !orderedIds.has(id) && !inventory.activity.some(({ itemId }) => itemId === id);
}

export function updateInventory(inventory: Inventory, action: InventoryAction, orderedIds: ReadonlySet<string>): Inventory {
  const id = 'item' in action ? action.item.id : action.id;
  const item = inventory.items[id];
  if (action.kind === 'create') {
    if (item || !validDetails(action.item) || !isWhole(action.quantity) ||
        Object.values(inventory.items).some((other) => itemName(other.englishName) === itemName(action.item.englishName))) return inventory;
    const created: InventoryItem = { ...action.item, quantity: action.quantity, revision: 0, availability: 'active' };
    const opening: Activity = {
      id: `${id}:opening`, itemId: id, kind: 'opening', before: 0, after: action.quantity, change: action.quantity,
      source: action.source ?? 'Opening stock', at: action.at,
    };
    return {
      items: { ...inventory.items, [id]: created },
      activity: action.quantity ? [...inventory.activity, opening] : inventory.activity,
    };
  }
  if (!item || item.revision !== action.revision) return inventory;
  if (action.kind === 'delete') {
    if (!canDeleteItem(inventory, id, orderedIds)) return inventory;
    const items = { ...inventory.items };
    delete items[id];
    return { ...inventory, items };
  }
  if (action.kind === 'availability') {
    if (action.availability === item.availability) return inventory;
    return { ...inventory, items: { ...inventory.items, [id]: { ...item, availability: action.availability, revision: item.revision + 1 } } };
  }
  if (action.kind === 'edit' && (!validDetails(action.item) || Object.values(inventory.items).some((other) =>
    other.id !== id && itemName(other.englishName) === itemName(action.item.englishName)))) return inventory;
  const movement = action.kind === 'adjust' ? action.movement : undefined;
  const quantity = adjustedQuantity(item.quantity, movement);
  const price = (action.kind === 'edit' ? action.item.pricePaise : action.pricePaise) ?? item.pricePaise;
  const reason = action.kind === 'adjust' ? action.reason?.trim() : undefined;
  if (!isWhole(quantity) || !isWhole(price) || (movement && (!isWhole(movement.quantity) ||
      (movement.kind !== 'correct' && !movement.quantity) || (movement.kind !== 'receive' && !reason)))) return inventory;
  const revision = item.revision + 1;
  const source = action.kind === 'adjust' ? action.source : 'Staff dashboard';
  const entry = { itemId: id, before: item.quantity, after: quantity, change: quantity - item.quantity, source, at: action.at };
  const activity = [...inventory.activity];
  if (movement) activity.push({ ...entry, id: `${id}:${revision}:stock`, kind: movement.kind, reason });
  const priceConfigured = action.kind === 'edit' ? price !== item.pricePaise : action.pricePaise !== undefined;
  if (price !== item.pricePaise || (priceConfigured && item.pricePending)) activity.push({
    ...entry, before: quantity, change: 0, id: `${id}:${revision}:price`, kind: 'price', oldPrice: item.pricePaise, newPrice: price,
  });
  if (action.kind === 'adjust' && !movement && price === item.pricePaise && !(priceConfigured && item.pricePending)) return inventory;
  const updated: InventoryItem = {
    ...item, ...(action.kind === 'edit' ? action.item : {}), quantity, pricePaise: price, revision,
    ...(priceConfigured && { pricePending: undefined }),
  };
  return { items: { ...inventory.items, [id]: updated }, activity };
}

export function orderLines(inventory: Inventory, items: readonly string[]): BillLine[] | undefined {
  if (!items.length) return;
  const counts = new Map<string, number>();
  for (const id of items) counts.set(id, (counts.get(id) ?? 0) + 1);
  const lines: BillLine[] = [];
  for (const [id, quantity] of counts) {
    const item = inventory.items[id];
    if (item?.availability !== 'active' || item.pricePending || item.quantity < quantity) return;
    lines.push({ itemId: id, name: item.englishName, quantity, unitPaise: item.pricePaise });
  }
  return lines;
}

export const lineTotal = (lines: readonly BillLine[]) => lines.reduce((sum, line) => sum + line.quantity * line.unitPaise, 0);
export function sameLines(left: readonly BillLine[], right: readonly BillLine[]) {
  return left.length === right.length && left.every((line, i) => line.itemId === right[i].itemId &&
    line.quantity === right[i].quantity && line.name === right[i].name && line.unitPaise === right[i].unitPaise);
}

export function moveOrderStock(inventory: Inventory, orderId: string, at: string, units: readonly string[], direction: 'order' | 'return') {
  const counts = new Map<string, number>();
  for (const id of units) counts.set(id, (counts.get(id) ?? 0) + 1);
  const items = { ...inventory.items };
  const activity = [...inventory.activity];
  for (const [id, quantity] of counts) {
    const item = items[id];
    if (!item) continue;
    const change = direction === 'order' ? -quantity : quantity;
    const after = item.quantity + change;
    items[id] = { ...item, quantity: after, revision: item.revision + 1 };
    activity.push({
      id: `${orderId}:${id}:${direction}`, itemId: id, orderId, kind: direction, before: item.quantity, after, change, at,
      source: direction === 'order' ? 'Guest order' : 'Order cancellation',
    });
  }
  return { items, activity };
}

export function amendOrderStock(inventory: Inventory, orderId: string, at: string, reserved: readonly string[], units: readonly string[]) {
  const restored = moveOrderStock(inventory, orderId, at, reserved, 'return');
  const lines = orderLines(restored, units);
  if (!lines) return;
  const revised = moveOrderStock(restored, orderId, at, units, 'order');
  const items = { ...inventory.items };
  const activity = [...inventory.activity];
  for (const id of new Set([...reserved, ...units])) {
    const item = inventory.items[id];
    const after = revised.items[id]?.quantity;
    if (!item || after === undefined || item.quantity === after) continue;
    const revision = item.revision + 1;
    items[id] = { ...item, quantity: after, revision };
    activity.push({
      id: `${orderId}:${id}:amend:${revision}`, itemId: id, orderId, kind: 'amendment',
      before: item.quantity, after, change: after - item.quantity, at, source: 'Guest order',
    });
  }
  return { lines, inventory: { items, activity } };
}
