import { z } from 'zod';
import type { InventoryItem } from '../inventory';

const catalogId = z.string().regex(/^[a-z0-9-]{1,100}$/iu);
const schema = z.strictObject({
  items: z.array(z.strictObject({ id: catalogId, qty: z.number().int().min(1).max(250) })).max(5),
  choices: z.array(catalogId).max(2),
});
export type GuestGuess = z.infer<typeof schema>;

export function validateGuestGuess(input: unknown, catalog: readonly InventoryItem[]) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return;
  const { items, choices } = parsed.data;
  if ((items.length && choices.length) || items.reduce((total, { qty }) => total + qty, 0) > 250) return;
  const ids = [...items.map(({ id }) => id), ...choices];
  const active = new Set(catalog.filter(({ availability, pricePending }) => availability === 'active' && !pricePending).map(({ id }) => id));
  if (ids.length !== new Set(ids).size || ids.some((id) => !active.has(id))) return;
  return parsed.data;
}
