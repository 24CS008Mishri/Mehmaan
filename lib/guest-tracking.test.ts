import { expect, test } from 'vitest';
import { acceptsGuestFrame, deliveryScope, guestOrders, guestOrderStatus } from './guest-tracking';
import { storeReducer, type Order } from './store';
import type { DeliveryScope, SimulationFrame } from '../workflows/robotics/simulation-protocol';

const order: Order = {
  id: 'order-a', room: '1002', items: ['towel'], total: 0, phase: 'EN_ROUTE', eta: '10 s', createdAt: '',
  assignment: { id: 'mission-a', robotId: 'robot_1', phase: 'EN_ROUTE', progress: 25 },
};
const scope: DeliveryScope = { orderId: order.id, room: order.room, taskId: 'mission-a', robotId: 'robot_1' };
const frame: SimulationFrame = {
  type: 'frame', robotId: scope.robotId,
  delivery: { orderId: scope.orderId, taskId: scope.taskId, room: scope.room, phase: 'EN_ROUTE', collected: false },
  xpos: new Float64Array(), xmat: new Float64Array(), robot: { x: 0.3, y: 0, yawDeg: 0 }, camera: { name: 'follow' },
};

test('lists only the current room’s orders and tracks each by its own assignment', () => {
  const otherRoom = { ...order, id: 'order-b', room: '2013' };
  const sameRoom = {
    ...order, id: 'order-c',
    assignment: { ...order.assignment!, id: 'mission-c', robotId: 'robot_2' },
  };
  const orders = [order, otherRoom, sameRoom];
  expect(guestOrders(orders, '1002')).toEqual([sameRoom, order]);
  expect(guestOrders(orders, '')).toEqual([]);
  expect(deliveryScope(otherRoom, '1002')).toBeUndefined();
  expect(deliveryScope(order, '1002')).toEqual(scope);
  expect(acceptsGuestFrame(orders, scope, frame)).toBe(true);
  expect(acceptsGuestFrame(orders, deliveryScope(sameRoom, '1002')!, frame)).toBe(false);
});

test('rejects frames from the wrong robot, room, order, or mission and after release or cancellation', () => {
  expect(acceptsGuestFrame([order], scope, { ...frame, robotId: 'robot_2' })).toBe(false);
  for (const mismatch of [{ room: '2013' }, { orderId: 'other-order' }, { taskId: 'another-mission' }]) {
    expect(acceptsGuestFrame([order], scope, { ...frame, delivery: { ...frame.delivery!, ...mismatch } })).toBe(false);
  }
  const waiting = { ...order, phase: 'QUEUED', assignment: undefined };
  expect(guestOrderStatus(waiting)).toContain('Your order has been received');
  expect(acceptsGuestFrame([waiting], scope, frame)).toBe(false);
  expect(acceptsGuestFrame([{ ...order, phase: 'CANCELLED' }], scope, frame)).toBe(false);
  expect(acceptsGuestFrame([{ ...order, assignment: { ...order.assignment!, interrupted: true } }], scope, frame)).toBe(false);
  const reassigned = { ...order, assignment: { ...order.assignment!, id: 'replacement-mission' } };
  expect(acceptsGuestFrame([reassigned], scope, frame)).toBe(false);
  expect(acceptsGuestFrame([reassigned], deliveryScope(reassigned, '1002')!, frame)).toBe(false);
});

test('keeps the collected order visible through return and parking, then detaches', () => {
  const arrived: Order = { ...order, phase: 'ARRIVED' };
  const state = { orders: [arrived], stock: {}, escalations: [] };
  const collected = storeReducer(state, {
    type: 'SYNC_MISSION', id: order.id, robotId: scope.robotId, missionId: scope.taskId,
    phase: 'ARRIVED', binOpen: false, progress: 100, atDesk: false, collected: true,
  });
  expect(guestOrderStatus(collected.orders[0])).toBe('Delivered');
  expect(collected.orders[0].assignment?.robotId).toBe(scope.robotId);
  expect(deliveryScope(collected.orders[0], order.room)).toEqual(scope);
  expect(acceptsGuestFrame(collected.orders, scope, {
    ...frame, delivery: { ...frame.delivery!, phase: 'ARRIVED', collected: true },
  })).toBe(true);
  expect(storeReducer(collected, { type: 'CANCEL_ORDER', id: order.id })).toBe(collected);

  let current = collected;
  for (const phase of ['RETURNING', 'PARKING', 'DONE'] as const) {
    current = storeReducer(current, {
      type: 'SYNC_MISSION', id: order.id, robotId: scope.robotId, missionId: scope.taskId,
      phase, binOpen: false, progress: 100, atDesk: phase === 'DONE', collected: true,
    });
    const returningFrame = { ...frame, delivery: { ...frame.delivery!, phase, collected: true } };
    expect(guestOrderStatus(current.orders[0])).toBe('Delivered');
    expect(acceptsGuestFrame(current.orders, scope, returningFrame)).toBe(phase !== 'DONE');
  }
  expect(deliveryScope(current.orders[0], order.room)).toBeUndefined();
  expect(acceptsGuestFrame(current.orders, scope, frame)).toBe(false);
});
