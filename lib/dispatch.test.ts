import { inventoryFor } from './inventory';
import { describe, expect, test, vi } from 'vitest';
import { robotRoster } from './order-details';
import { needsRecovery, restoreOrders, storeReducer, type Order, type StoreAction, type StoreState } from './store';
import type { Phase } from '../workflows/robotics/delivery-controller';

function order(id: string, room: string): Order {
  return { id, room, items: ['chai'], total: 25, phase: 'QUEUED', eta: '—', createdAt: '' };
}

function setup() {
  let state: StoreState = { orders: [], escalations: [], stock: { chai: 3 } };
  const apply = (action: StoreAction) => { state = storeReducer(state, action); return state; };
  for (const [id, room] of [['a', '3005'], ['b', '1002'], ['c', '3014']]) {
    apply({ type: 'PLACE_ORDER', order: order(id, room) });
    apply({ type: 'BILLING', action: { kind: 'room-charge', orderId: id, stayId: `initial-${room}` } });
  }
  return { apply, read: () => state };
}

const assign = (id: string, robotId: string, missionId = `mission-${id}`): StoreAction =>
  ({ type: 'ASSIGN_ORDER', id, robotId, missionId });

const sync = (id: string, robotId: string, phase: Phase, progress: number, atDesk = false, binOpen = false): StoreAction =>
  ({ type: 'SYNC_MISSION', id, missionId: `mission-${id}`, robotId, phase, progress, atDesk, binOpen });

describe('staff dispatch', () => {
  test('one reservation per robot and order, with no extra stock deduction on release and retry', () => {
    const { apply, read } = setup();
    const waiting = read();
    expect(apply({ type: 'PLACE_ORDER', order: order('a', '3005') })).toBe(waiting);
    expect(apply({ type: 'PLACE_ORDER', order: order('d', '2013') })).toBe(waiting);
    const reserved = apply(assign('b', 'robot_1'));
    expect(apply(assign('b', 'robot_2'))).toBe(reserved);
    expect(apply(assign('a', 'robot_1'))).toBe(reserved);
    expect(apply(assign('b', 'robot_1'))).toBe(reserved);
    expect(apply({ type: 'CONFIRM_LOAD', id: 'b', missionId: 'mission-b' })).toBe(reserved);
    apply({ type: 'RELEASE_ORDER', id: 'b', missionId: 'mission-b' });
    expect(read().orders[1]).toMatchObject({ phase: 'QUEUED', assignment: undefined });
    const retried = apply(assign('b', 'robot_1', 'retry-b'));
    expect(apply(sync('b', 'robot_1', 'EN_ROUTE', 20))).toBe(retried);
    expect(apply({ type: 'RELEASE_ORDER', id: 'b', missionId: 'mission-b' })).toBe(retried);
    expect(inventoryFor(read()).items.chai.quantity).toBe(0);
  });

  test('advances two missions separately and keeps a returning or recalled robot occupied until parked', () => {
    const { apply, read } = setup();
    apply(assign('b', 'robot_1'));
    apply(assign('c', 'robot_2'));
    apply(sync('b', 'robot_1', 'COLLECTING', 0, false, true));
    const loaded = apply({ type: 'CONFIRM_LOAD', id: 'b', missionId: 'mission-b' });
    expect(apply({ type: 'CONFIRM_LOAD', id: 'b', missionId: 'mission-b' })).toBe(loaded);
    apply(sync('c', 'robot_2', 'COLLECTING', 0, false, true));
    apply({ type: 'CONFIRM_LOAD', id: 'c', missionId: 'mission-c' });
    apply(sync('b', 'robot_1', 'EN_ROUTE', 20));
    const moving = apply(sync('c', 'robot_2', 'EN_ROUTE', 50));
    expect(apply(sync('c', 'robot_1', 'ARRIVED', 100))).toBe(moving);
    expect(moving.orders[0]).toMatchObject({ phase: 'QUEUED', assignment: undefined });
    expect(moving.orders[1].assignment?.progress).toBe(20);
    expect(moving.orders[2].assignment?.progress).toBe(50);
    apply(sync('b', 'robot_1', 'RETURNING', 80));
    const parking = apply(sync('b', 'robot_1', 'PARKING', 100));
    expect(apply(assign('a', 'robot_1'))).toBe(parking);
    apply(sync('b', 'robot_1', 'DONE', 100, true));
    expect(read().orders[2]).toBe(moving.orders[2]);
    apply({ type: 'CANCEL_ORDER', id: 'c' });
    const recalling = apply(sync('c', 'robot_2', 'RECALLED', 30));
    expect(apply(assign('a', 'robot_2'))).toBe(recalling);
    apply(sync('c', 'robot_2', 'AT_DESK', 100, true));
    expect(read().orders[2]).toMatchObject({ phase: 'CANCELLED', assignment: undefined });
    expect(read().orders[1]).toMatchObject({ phase: 'DONE', assignment: undefined });
    expect(inventoryFor(read()).items.chai.quantity).toBe(0);
  });

  test('restores legacy demo orders and preserves interrupted progress without replay or stock changes', () => {
    const { apply, read } = setup();
    apply(assign('b', 'robot_1'));
    apply(sync('b', 'robot_1', 'EN_ROUTE', 30));
    const state = read();
    const restored = restoreOrders({ ...state, orders: [
      ...state.orders,
      { ...order('legacy', '2013'), items: ['Water bottle'], phase: 'Queued' },
      { ...order('legacy-2', '3014'), phase: 'En route' },
      { ...order('legacy-3', '3014'), phase: 'Delivered' },
    ] });
    expect(restored.orders[1].assignment).toMatchObject({ progress: 30, interrupted: true });
    expect(storeReducer(restored, sync('b', 'robot_1', 'ARRIVED', 100))).toBe(restored);
    expect(restored.orders[3]).toMatchObject({ phase: 'QUEUED', items: ['water-bottle'] });
    expect(needsRecovery(restored.orders[4])).toBe(true);
    expect(restored.orders[5].phase).toBe('DONE');
    const recovered = storeReducer(restored, { type: 'RECOVER_ORDER', id: 'b' });
    expect(recovered.orders[1]).toMatchObject({ phase: 'QUEUED', assignment: undefined });
    expect(recovered.inventory).toBe(state.inventory);
  });

  test('uses the same assignment rules with one configured robot', async () => {
    vi.stubEnv('NEXT_PUBLIC_MEHMAAN_ROBOT_COUNT', '1');
    vi.resetModules();
    try {
      const { robotRoster: single } = await import('./order-details');
      const { storeReducer: reduce } = await import('./store');
      expect(single).toEqual([robotRoster[0]]);
      const { read } = setup();
      const assigned = reduce(read(), assign('b', 'robot_1'));
      expect(reduce(assigned, assign('c', 'robot_1'))).toBe(assigned);
      expect(reduce(assigned, assign('c', 'robot_2'))).toBe(assigned);
      expect(assigned.orders[1].assignment?.robotId).toBe('robot_1');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
