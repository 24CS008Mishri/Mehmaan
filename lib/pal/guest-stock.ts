import { formatINR, type BillLine } from '../billing';
import { lineTotal, orderLines, type Inventory, type InventoryItem } from '../inventory';
import { speakOrder, spokenItemName, spokenProduct, type DraftOrderLine } from './guest-order';

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function spokenAvailability(item: InventoryItem) {
  const name = spokenItemName(item);
  if (item.availability === 'paused') return `${name} is temporarily unavailable for sale.`;
  if (item.availability === 'archived') return `${name} is no longer on the menu.`;
  if (item.quantity === 0) return `${name} is currently out of stock.`;
  if (item.pricePending) return `Reception can confirm pricing for ${name.toLowerCase()}.`;
}

export type StockReview = { kind: 'available'; items: InventoryItem[] } |
  { kind: 'choose'; index: number; options: InventoryItem[] } |
  { kind: 'unavailable'; message: string; reduced?: { draft: DraftOrderLine[]; total: number; availability: string } };

export function reviewStock(draft: readonly DraftOrderLine[], inventory: Inventory): StockReview {
  const products = draft.map(({ ids }) => ids.flatMap((id) => inventory.items[id] ? [inventory.items[id]] : []));
  const sellable = products.map((items) => items.filter((item) => !spokenAvailability(item)));
  const choices = sellable.map((items, index) => {
    // Different volumes are distinct choices even when only one can fill the entire quantity.
    if (items.length > 1 && items.every(({ volumeMl }) => volumeMl)) return items;
    const inQuantity = items.filter(({ quantity }) => quantity >= draft[index].quantity);
    return inQuantity.length ? inQuantity : items;
  });

  const unavailable = choices.findIndex((items) => !items.length);
  if (unavailable >= 0) {
    const items = products[unavailable];
    if (items.length === 1 && items[0].availability === 'active' && items[0].quantity === 0) {
      const item = items[0];
      const label = spokenProduct(spokenItemName(item), true);
      return { kind: 'unavailable', message: `I’m sorry, ${label} are currently out of stock. You may contact reception to check whether another arrangement can be made.` };
    }
    const reason = items.length ? items.map(spokenAvailability).filter(Boolean).join(' ') : 'I couldn’t find that product on the current menu.';
    return { kind: 'unavailable', message: `${reason} Reception can help with other arrangements.` };
  }

  const index = choices.findIndex((items) => items.length > 1);
  if (index >= 0) return { kind: 'choose', index, options: choices[index] };
  const items = choices.map(([item]) => item);
  const requested = new Map<string, number>();
  for (const [index, item] of items.entries()) requested.set(item.id, (requested.get(item.id) ?? 0) + draft[index].quantity);
  const short = [...new Map(items.filter((item) => requested.get(item.id)! > item.quantity).map((item) => [item.id, item])).values()];
  if (!short.length) return { kind: 'available', items };

  const availableLines = short.map((item) => ({ itemId: item.id, name: item.englishName, quantity: item.quantity, unitPaise: item.pricePaise }));
  const stock = `Only ${speakOrder(availableLines, short)} ${short.length === 1 && short[0].quantity === 1 ? 'is' : 'are'} currently available at Mehmaan.`;
  const remaining = new Map(short.map(({ id, quantity }) => [id, quantity]));
  const reduced = draft.map((line, index) => {
    const { id } = items[index];
    const left = remaining.get(id);
    const quantity = left === undefined ? line.quantity : Math.min(left, line.quantity);
    if (left !== undefined) remaining.set(id, left - quantity);
    return { ...line, ids: [id], quantity };
  });
  const lines = reduced.every(({ quantity }) => quantity > 0) && orderLines(inventory,
    reduced.flatMap(({ ids, quantity }) => Array<string>(quantity).fill(ids[0])));
  return lines ? { kind: 'unavailable', reduced: { draft: reduced, total: lineTotal(lines), availability: stock },
    message: `${stock} I can prepare an order for ${speakOrder(lines, items)} for ${formatINR(lineTotal(lines))}. Would that work for you?` } :
    { kind: 'unavailable', message: `${stock} What quantity would you like instead?` };
}

export function reviewOrderPrices(lines: readonly BillLine[], catalog: readonly InventoryItem[], explainPrices = false) {
  const free = lines.filter(({ unitPaise }) => !unitPaise);
  if (!free.length) {
    if (!explainPrices) return;
    const priced = lines.map((line) =>
      `${capitalize(speakOrder([line], catalog))} ${line.quantity === 1 ? 'costs' : 'cost'} ${formatINR(line.quantity * line.unitPaise)}.`);
    return `${priced.join(' ')} Your total is ${formatINR(lineTotal(lines))}. Shall I place the request?`;
  }
  const paid = lines.filter(({ unitPaise }) => unitPaise > 0);
  const complimentary = `The ${speakOrder(free, catalog)} ${free.length === 1 && free[0].quantity === 1 ? 'is' : 'are'} complimentary.`;
  if (!paid.length) return `${complimentary} Shall I place the request?`;
  const amount = formatINR(lineTotal(paid));
  const paidItems = capitalize(speakOrder(paid, catalog));
  const priced = paid.length === 1 && paid[0].quantity === 1 ? 'costs' : 'cost';
  return `${complimentary} ${paidItems} ${priced} ${amount}, so your total would be ${amount}. Shall I place the request?`;
}
