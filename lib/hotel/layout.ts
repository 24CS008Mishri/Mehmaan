import layout from '../../config/hotel/mehmaan-layout.json';
import ground from '../../ROS2 Simulation/ws/src/mehmaan_hotel/config/ground-floor.json';
import upper from '../../ROS2 Simulation/ws/src/mehmaan_hotel/config/upper-gallery.json';

export type FloorId = 'ground' | 'first' | 'second';
type RobotId = 'robot_1' | 'robot_2' | 'robot_3';
export type Room = keyof typeof ground.rooms | `2${keyof typeof upper.rooms}` | `3${keyof typeof upper.rooms}`;
export type HotelFloor = { id: FloorId; index: number; name: string; height: number; rooms: readonly Room[];
  geometry: 'ground' | 'upper'; corridor: string; robot: RobotId };

export const hotelLayout = layout;
export const floors = layout.floors as readonly HotelFloor[];
export const rooms = floors.flatMap(floor => floor.rooms);
export const capacity = rooms.length;
export const defaultRoom = layout.recordedReplayRoom as Room;
export const roomFloor = (room?: string) => floors.find(floor => floor.rooms.some(id => id === room));
export const isRoom = (value: string): value is Room => Boolean(roomFloor(value));
export const vacantRoom = (room: Room) => ({ id: 'initial-' + room, room, checkedOutAt: '1970-01-01T00:00:00.000Z' });

export function roomGeometry(room: Room) {
  const floor = roomFloor(room)!;
  return floor.geometry === 'ground' ? ground.rooms[room as keyof typeof ground.rooms] :
    upper.rooms[room.slice(1) as keyof typeof upper.rooms];
}

export function occupancy(stays: Record<string, { checkedOutAt?: string }> = {}) {
  const occupied = rooms.filter(room => stays[room] && !stays[room].checkedOutAt).length;
  return { capacity, occupied, available: capacity - occupied, percent: Math.round(100 * occupied / capacity) };
}

export function validateLayout() {
  return capacity === 24 && new Set(rooms).size === capacity && floors.length === 3 && isRoom(defaultRoom) &&
    floors.every((floor, index) => floor.index === index && floor.rooms.length === 8 &&
      floor.rooms.every((room, slot) => room === String(100 * (index + 1) + slot + 1) &&
        roomGeometry(room)?.door.every(Number.isFinite) && roomGeometry(room)?.handoff.every(Number.isFinite)));
}

if (!validateLayout()) throw new Error('Invalid MEHMAAN hotel layout.');
