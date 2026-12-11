import { hasDeliveryRoute, robots, floorNames } from '../../ROS2 Simulation/phase4b/routes';
import { deliveryMotion, dispatchBlock, deliveryAction, hotelEnabled, hotelScope, queueOverview } from '../../ROS2 Simulation/phase2/server';
import { fleetStatus, storeReducer, type StoreAction, type StoreState } from '../operations';
import type { RobotStatus } from './contracts';
import type { RecordState, Session } from './database';
import { workerMayViewOrder } from './service-orchestration';

export function projectHotelFleet(doc: RecordState) {
  // Saved browser assignments can still be resolved by a Worker after retiring the old simulator.
  const orders = doc.state.orders.map(order => order.assignment && !order.ros && !order.assignment.interrupted
    ? { ...order, assignment: { ...order.assignment, interrupted: true } } : order);
  const state = orders.some((order, i) => order !== doc.state.orders[i]) ? { ...doc.state, orders } : doc.state;
  const fleet: RobotStatus[] = [];
  if (hotelEnabled()) for (const robotId of robots) {
    const order = orders.find(o => o.assignment?.robotId === robotId);
    const unavailableReason = dispatchBlock(state, robotId);
    fleet.push({ id: robotId, name: 'Robot ' + robotId.slice(-1) + ' · ' + floorNames[robotId], room: order?.room, available: !unavailableReason, unavailableReason,
      motion: order?.ros?.stage === 'outbound' ? deliveryMotion(hotelScope, order) : undefined,
      battery: queueOverview(state, robotId).battery,
      label: order ? (unavailableReason?.startsWith('ROS offline') ? 'Offline · reservation held' :
        order.ros?.stage === 'recovery' ? 'Recovery · reservation held' : fleetStatus(order)) : unavailableReason ?? 'At charging dock' });
  }
  return { state, fleet };
}

export function runWorkerDelivery(doc: RecordState, session: Session, action: StoreAction): StoreState {
  if (session.actor.role !== 'worker' || !('id' in action)) return doc.state;
  const order = doc.state.orders.find(row => row.id === action.id);
  if (!order || !workerMayViewOrder(order, session.actor.workerId) ||
      order.serviceTask && order.claimedBy !== session.actor.workerId) return doc.state;
  if (action.type === 'RECOVER_ORDER' && order.assignment && !order.ros) {
    if (order.assignment.id !== action.missionId || (action.delivered && order.assignment.phase !== 'ARRIVED')) return doc.state;
    const projected = projectHotelFleet(doc).state;
    const updated = storeReducer(projected, action);
    return updated === projected ? doc.state : updated;
  }
  if (hotelEnabled() && hasDeliveryRoute(order.room) && (!order.assignment || order.ros))
    return deliveryAction(doc.state, session.actor, action, hotelScope) ?? doc.state;
  return doc.state;
}
