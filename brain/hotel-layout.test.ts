import { expect, test } from 'vitest';
import { capacity, defaultRoom, floors, isRoom, occupancy, roomFloor, roomGeometry, rooms, validateLayout } from '../lib/hotel/layout';
import { hasDeliveryRoute, robotForRoom } from '../ROS2 Simulation/phase4b/routes';

test('validates the physical room registry and the existing navigation destinations', () => {
  expect(validateLayout()).toBe(true);
  expect(floors.map(floor => [floor.name, floor.index, floor.height])).toEqual([
    ['Ground floor', 0, 0], ['First floor', 1, 2.7], ['Second floor', 2, 5.4],
  ]);
  expect(rooms).toEqual([1, 2, 3].flatMap(floor => Array.from({ length: 8 }, (_, index) => String(floor * 100 + index + 1))));
  expect(defaultRoom).toBe('102');
  expect(rooms.every(room => hasDeliveryRoute(room) && robotForRoom(room) === roomFloor(room)?.robot && roomGeometry(room).handoff.length === 3)).toBe(true);
  expect(['1002', '109', '309', '401', 'dock', 'lift'].some(isRoom)).toBe(false);
});

test('counts active canonical stays and excludes previous layout rooms', () => {
  expect(occupancy({ '102': {}, '208': {}, '308': { checkedOutAt: 'closed' }, '1002': {} }))
    .toEqual({ capacity, occupied: 2, available: 22, percent: 8 });
});
