import type { InventoryItem } from '../inventory';
import type { StoreState } from '../operations';
import type { ActionReceipt, TurnResult } from '../pal/contracts';
import { orderRequest } from '../pal/guest-order';

// Admit only a complete catalog order and a bounded maintenance clause here.
// Open-ended complaint handling remains in PAL's ordinary guest workflow.
const equipment = 'air conditioner|air conditioning|ac|heater|light|lamp|tap|shower|toilet|door lock';
const repair = new RegExp(`^(?:(?:please|also)\\s+)*(?:fix|repair|check)\\s+(?:the |my )?(?:${equipment})[.!]?$`, 'iu');

export function compoundMaintenance(text: string, catalog: readonly InventoryItem[]) {
  const parts = text.trim().split(/\s+(?:and|also)\s+(?=(?:(?:please|also)\s+)*(?:fix|repair|check)\s)|[;]\s*/iu);
  if (parts.length !== 2) return;
  const [buy, service] = parts;
  if (!repair.test(service)) return;
  const order = orderRequest(buy, catalog);
  if (order?.kind === 'order' && !order.incomplete) return { lines: order.lines, service };
}

export function serviceStatus(text: string, raw: string, state: StoreState, stayId: string, receipts: readonly ActionReceipt[]): TurnResult | undefined {
  const status = /\b(?:status|update(?: on)?|how is|what about|has .* (?:completed|resolved|fixed)|is .* (?:done|fixed|resolved)|where is)\b/u;
  if (!status.test(text) || !/\b(?:ticket|service request|maintenance request|my request|that request|repair)\b/u.test(text) ||
      /^(?:please )?(?:update|resolve|cancel|change|close)\b/u.test(text)) return;
  const link = { tab: 'escalations', label: 'View service requests' };
  const answer = (spoken: string, status: TurnResult['status'] = 'reply'): TurnResult => ({ spoken, status, link, receipts: [] });
  const visible = state.escalations.filter(ticket => ticket.id && ticket.stayId === stayId);
  const reference = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/iu.exec(raw)?.[0]?.toLowerCase();
  const recent = /\b(?:that|this) (?:service )?(?:request|ticket)\b/u.test(text) &&
    [...receipts].reverse().find(row => row.tab === 'escalations');
  const matches = reference ? visible.filter(ticket => ticket.id?.toLowerCase() === reference) : recent ?
    visible.filter(ticket => ticket.id === recent.reference) : visible;
  if (!matches.length) return answer('I could not find a matching service request for your stay.');
  if (matches.length !== 1) return answer('Which service request should I check? Give its reference or open your service requests.', 'missing');
  const [ticket] = matches;
  const label = ticket.status === 'Resolved' ? 'resolved' : ticket.claimedBy ? 'assigned to a worker' : 'open in the hotel queue';
  return { ...answer(`Your service request is ${label}.`), link: { ...link, reference: ticket.id } };
}
