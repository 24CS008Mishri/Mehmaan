import { belongsToStay } from '../billing';
import { inventoryFor, orderLines, sameLines } from '../inventory';
import type { StoreAction, StoreState } from '../operations';
import { spokenItemName, spokenProduct, type DraftOrderLine } from './guest-order';
import { reviewStock } from './guest-stock';

export const previewLifetimeMs = 10 * 60_000;
type Placement = Extract<StoreAction, { type: 'PLACE_ORDER' }>;

export function reviewPlacement(state: StoreState, placement: Placement, quotedAt: number) {
  const { order, expectedLines } = placement;
  const inventory = inventoryFor(state);
  const quantities = new Map<string, number>();
  for (const itemId of order.items) quantities.set(itemId, (quantities.get(itemId) ?? 0) + 1);
  const draft: DraftOrderLine[] = [...quantities].map(([id, quantity]) => ({
    ids: [id], quantity, note: order.preferences?.find(({ itemId }) => itemId === id)?.text,
  }));
  const stock = reviewStock(draft, inventory);
  const current = orderLines(inventory, order.items);
  const lines = expectedLines ?? order.lines;
  if (current && (!lines || sameLines(current, lines))) return { kind: 'current' as const, draft };
  if (current) return { kind: 'price' as const, draft };
  if (stock.kind !== 'unavailable') return { kind: 'unavailable' as const, draft,
    message: 'Availability has changed. Please review the current menu before trying again.' };

  if (draft.length === 1 && draft[0].quantity === 1) {
    const item = inventory.items[draft[0].ids[0]];
    if (item?.availability === 'active' && item.quantity === 0) {
      const lastMovement = inventory.activity.findLast(({ itemId, change }) => itemId === item.id && change !== 0);
      const sold = lastMovement?.kind === 'order' && lastMovement.after === 0 && Date.parse(lastMovement.at) >= quotedAt &&
        state.orders.some((entry) => entry.id === lastMovement.orderId && !belongsToStay(state.billing, entry, order.room));
      if (sold) {
        const name = spokenProduct(spokenItemName(item), false);
        return { kind: 'unavailable' as const, draft,
          message: `I’m sorry, the last ${name} was ordered by another guest before your confirmation. It is no longer available. Would you like to choose something else?` };
      }
    }
  }
  return { kind: 'unavailable' as const, draft, message: `Availability has changed. ${stock.message}`, reduced: stock.reduced };
}
