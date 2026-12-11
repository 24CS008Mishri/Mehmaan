import layout from '../ws/src/mehmaan_hotel/config/ground-floor.json';
import upper from '../ws/src/mehmaan_hotel/config/upper-gallery.json';
import { floors, isRoom, roomFloor, roomGeometry, type Room } from '../../lib/hotel/layout';

export type GroundRoom = keyof typeof layout.rooms;
export type DeliveryRoom = Room;
export const robots = ['robot_1', 'robot_2', 'robot_3'] as const;
export type RobotId = typeof robots[number];
export const floorNames = Object.fromEntries(floors.map(floor => [floor.robot, floor.name])) as Record<RobotId, string>;
export const floorView = Object.fromEntries(floors.map(floor => [floor.robot, floor.id])) as Record<RobotId, typeof floors[number]['id']>;
export { rooms as configuredRooms } from '../../lib/hotel/layout';
export function hasDeliveryRoute(room: string | undefined): room is DeliveryRoom {
  return Boolean(room && isRoom(room));
}
export function robotForRoom(room?: string): RobotId | undefined {
  return roomFloor(room)?.robot;
}
export function doorForRoom(room: DeliveryRoom) {
  return roomGeometry(room).door;
}
export const groundFloor = layout;
export const upperGallery = upper;
