import { chargeForOrder, currentStay, type Billing } from './billing';
import { orderPhase, type Order } from './operations';

export function guestCollectionRecorded(order: Order) {
  return Boolean(order.collected || order.handedOverBy || order.assignment?.handedOverBy ||
    order.collected === undefined && ['DONE', 'RETURNING', 'PARKING'].includes(orderPhase(order.phase)));
}

export function guestOrderActive(order: Order) {
  return !guestCollectionRecorded(order) && ['QUEUED', 'COLLECTING', 'EN_ROUTE', 'ARRIVED'].includes(orderPhase(order.phase));
}

export function guestCancellationBlock(order: Order, billing?: Billing) {
  if (guestCollectionRecorded(order)) return 'already collected';
  const phase = orderPhase(order.phase);
  if (phase === 'EN_ROUTE') return 'already out for delivery';
  if (phase === 'ARRIVED') return 'already at your room';
  if (!guestOrderActive(order) || currentStay(billing, order.stayRoom ?? order.room).checkedOutAt) return 'closed';
  if (order.ros && order.assignment) return 'already reserved for robot delivery';
  if (order.loaded || order.assignment?.loadConfirmed) return 'already loaded for delivery';
  if (chargeForOrder(billing, order.id)?.status === 'paid') return 'already paid and needs reception to review the payment';
}

export function guestAmendmentBlock(order: Order, billing?: Billing) {
  if (guestCollectionRecorded(order)) return 'already collected';
  const phase = orderPhase(order.phase);
  if (phase === 'EN_ROUTE') return 'already out for delivery';
  if (phase === 'ARRIVED') return 'already at your room';
  if (!guestOrderActive(order) || currentStay(billing, order.stayRoom ?? order.room).checkedOutAt) return 'closed';
  if (order.assignment || phase !== 'QUEUED') return 'already assigned for delivery';
  if (chargeForOrder(billing, order.id)?.status !== 'choice') return 'past the payment-choice step';
  if (!order.stayId || !order.stockReserved) return 'missing a stock reservation';
}

export function guestOrderVersion(order: Order, billing?: Billing) {
  const charge = chargeForOrder(billing, order.id);
  return JSON.stringify([order.room, order.stayId, order.phase, order.items, order.lines, order.total, order.loaded, order.stockReserved,
    order.collected, order.handedOverBy, order.assignment?.id, order.assignment?.loadConfirmed, order.assignment?.handedOverBy,
    charge?.id, charge?.status, charge?.amountPaise]);
}
