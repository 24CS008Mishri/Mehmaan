import layout from '../ws/src/mehmaan_hotel/config/ground-floor.json';
import upper from '../ws/src/mehmaan_hotel/config/upper-gallery.json';

export type GroundRoom = keyof typeof layout.rooms;
type Suffix = keyof typeof upper.rooms;
export type DeliveryRoom = GroundRoom | `2${Suffix}` | `3${Suffix}`;
export const robots = ['robot_1', 'robot_2', 'robot_3'] as const;
export type RobotId = typeof robots[number];
export const floorNames = { robot_1: 'Ground floor', robot_2: 'Second floor', robot_3: 'Third floor' };
export const floorView = { robot_1: 'ground', robot_2: 'first', robot_3: 'second' } as const;
export const configuredRooms: readonly DeliveryRoom[] = [
  ...Object.keys(layout.rooms) as GroundRoom[],
  ...(Object.keys(upper.rooms) as Suffix[]).flatMap(suffix => [`2${suffix}`, `3${suffix}`] as const),
];
export function hasDeliveryRoute(room: string | undefined): room is DeliveryRoom {
  return !!room && (/^1\d\d$/.test(room) ? Object.hasOwn(layout.rooms, room) :
    /^[23]\d\d$/.test(room) && Object.hasOwn(upper.rooms, room.slice(1)));
}
export function robotForRoom(room?: string): RobotId | undefined {
  return hasDeliveryRoute(room) ? robots[Number(room[0])-1] : undefined;
}
export function doorForRoom(room: DeliveryRoom) {
  return room[0] === '1' ? layout.rooms[room as GroundRoom].door : upper.rooms[room.slice(1) as Suffix].door;
}
export const groundFloor = layout;
export const upperGallery = upper;
