import { isWhole, type Inventory } from '../inventory';
import { completeCreation, inventoryCommand, type InventoryCommand } from './inventory-command';
import { normalize } from './parse';

const actions = ['create', 'receive', 'correct', 'wastage', 'price', 'low', 'stock', 'unknown'] as const;
type Action = typeof actions[number];
export type InventoryMeaning = {
  action: Action; itemId: string | null; name: string | null;
  quantity: number | null; pricePaise: number | null; reason: string | null;
};
const keys = ['action', 'itemId', 'name', 'quantity', 'pricePaise', 'reason'];
export const inventoryMeaningSchema = {
  type: 'object', additionalProperties: false, required: keys,
  properties: {
    action: { type: 'string', enum: actions }, itemId: { type: ['string', 'null'] }, name: { type: ['string', 'null'] },
    quantity: { type: ['integer', 'null'], minimum: 0 }, pricePaise: { type: ['integer', 'null'], minimum: 0 },
    reason: { type: ['string', 'null'] },
  },
};

export function isInventoryMeaning(value: unknown): value is InventoryMeaning {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Object.keys(row).length === keys.length && keys.every((key) => Object.hasOwn(row, key)) &&
    actions.some((action) => action === row.action) &&
    [row.itemId, row.name, row.reason].every((entry) => entry === null || typeof entry === 'string' && entry.length <= 160) &&
    [row.quantity, row.pricePaise].every((entry) => entry === null || typeof entry === 'number' && isWhole(entry));
}

export function resolveInventoryMeaning(meaning: InventoryMeaning, text: string, inventory: Inventory): InventoryCommand | undefined {
  if (meaning.action === 'create') return completeCreation({
    name: meaning.name?.trim().slice(0, 80),
    quantity: meaning.quantity ?? undefined,
    pricePaise: meaning.pricePaise ?? undefined,
  }, inventory);
  if (meaning.action === 'low') return inventoryCommand('Which items are running low?', inventory);
  const name = (meaning.name ?? '').trim();
  const transcript = ` ${normalize(text)} `;
  // The model can propose a meaning, but cannot select an unrelated catalog entry.
  const ids = Object.values(inventory.items).filter((item) => item.availability !== 'archived' &&
    [item.englishName, item.hindiName ?? '', ...item.aliases].some((alias) => {
      const key = normalize(alias);
      return key && (key === normalize(name) && transcript.includes(` ${key}`) ||
        item.id === meaning.itemId && transcript.includes(` ${key} `));
    })).map(({ id }) => id);
  if (!ids.length || meaning.action === 'unknown') return;
  if (meaning.action === 'stock') return inventoryCommand(`How many ${inventory.items[ids[0]].englishName} are in stock?`, inventory);
  const kind = meaning.action === 'price' ? undefined : meaning.action;
  if ((kind && (meaning.quantity === null || (kind !== 'correct' && !meaning.quantity))) ||
      (!kind && meaning.pricePaise === null)) return;
  return {
    kind: 'preview', ids,
    plan: { movement: kind && meaning.quantity !== null ? { kind, quantity: meaning.quantity } : undefined,
      pricePaise: meaning.pricePaise ?? undefined, reason: meaning.reason?.trim() ?? '' },
  };
}
