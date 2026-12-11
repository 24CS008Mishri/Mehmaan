import { needsRecovery, orderPhase, type Order } from './operations';
import type { DeliveryScope, SimulationFrame } from '../workflows/robotics/simulation-protocol';
import { belongsToStay, chargeForOrder, type Billing } from './billing';
import { guestCollectionRecorded } from './guest-order-policy';

const livePhases = ['COLLECTING', 'EN_ROUTE', 'ARRIVED'];
const returnPhases = ['RETURNING', 'PARKING'];

export function guestOrders(orders: readonly Order[], room: string, billing?: Billing) {
  return orders.filter((order) => !order.serviceTask && belongsToStay(billing, order, room)).reverse();
}

export function guestOrderStatus(order: Order, billing?: Billing) {
  const phase = orderPhase(order.phase);
  if (phase === 'CANCELLED') return 'Cancelled';
  if (chargeForOrder(billing, order.id)?.status === 'choice') return 'Choose how to pay before dispatch.';
  if (guestCollectionRecorded(order)) return 'Delivered';
  if (order.serviceProgress?.some(task => task.status === 'Completed')) return 'Partially fulfilled';
  if (order.serviceProgress?.length) return 'In progress';
  if (needsRecovery(order)) return 'Live tracking is unavailable. Please check with the front desk.';
  switch (phase) {
    case 'QUEUED': return 'Your order has been received. You can track your robot here once it’s assigned.';
    case 'COLLECTING': return 'Being loaded';
    case 'EN_ROUTE': return 'On the way';
    case 'ARRIVED': return 'At your door';
    case 'DONE': case 'RETURNING': case 'PARKING': return 'Collection has not been confirmed. Please check with the front desk.';
    default: return 'Please check your order status with the front desk.';
  }
}

export function deliveryScope(order: Order, room: string): DeliveryScope | undefined {
  const assignment = order.assignment;
  const phase = orderPhase(order.phase);
  if (!room || order.room !== room || !assignment || assignment.interrupted ||
      !(livePhases.includes(phase) || (order.collected && returnPhases.includes(phase)))) return;
  return { robotId: assignment.robotId, orderId: order.id, taskId: assignment.id, room };
}

export function acceptsGuestFrame(orders: readonly Order[], scope: DeliveryScope, frame: SimulationFrame) {
  const delivery = frame.delivery;
  if (frame.robotId !== scope.robotId || delivery?.orderId !== scope.orderId || delivery.taskId !== scope.taskId ||
      delivery.room !== scope.room ||
      !(livePhases.includes(delivery.phase) || (delivery.collected && returnPhases.includes(delivery.phase)))) return false;
  const order = orders.find(({ id }) => id === scope.orderId);
  const active = order && deliveryScope(order, scope.room);
  return active?.robotId === scope.robotId && active.taskId === scope.taskId;
}
