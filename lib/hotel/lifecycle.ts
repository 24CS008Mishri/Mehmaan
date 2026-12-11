import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { isRoom, rooms, roomFloor, type Room } from './layout';
import type { RecordState } from '../pal/database';
import type { Actor } from '../pal/contracts';

type Reservation = { id: string; room: Room; arrival: number; departure: number; status: 'booked' | 'cancelled' | 'converted' };
type Task = { id: string; room: Room; floor: string; createdAt: number; priority: 'standard'; status: 'pending' | 'claimed' | 'cleaned' | 'ready';
  worker?: string; claimedAt?: number; completedAt?: number; reviewedAt?: number; evidence?: string; openCleaningAtCreation?: number };
export type HotelLifecycle = {
  readiness: Partial<Record<Room, 'cleaning' | 'maintenance'>>;
  reservations: Record<string, Reservation>;
  housekeeping: Record<string, Task>;
};

const room = z.string().refine(isRoom);
const id = z.string().uuid();
export const roomOperation = z.discriminatedUnion('op', [
  z.object({ op: z.literal('reserve'), room, id, arrival: z.number().int().positive(), departure: z.number().int().positive() }),
  z.object({ op: z.literal('cancel-reservation'), id }),
  z.object({ op: z.literal('maintenance'), room }),
  z.object({ op: z.literal('release-maintenance'), room, inspected: z.literal(true) }),
  z.object({ op: z.literal('claim-cleaning'), id }),
  z.object({ op: z.literal('complete-cleaning'), id, inspected: z.literal(true) }),
  z.object({ op: z.literal('approve-readiness'), id, inspected: z.literal(true) }),
]);
export type RoomCommand = z.input<typeof roomOperation>;

const initial = (): HotelLifecycle => ({ readiness: {}, reservations: {}, housekeeping: {} });
const lifecycle = (doc: RecordState) => doc.hotel ??= initial();
const occupied = (doc: RecordState, room: Room) => Boolean(doc.state.billing?.stays[room] && !doc.state.billing.stays[room].checkedOutAt);

function bookings(doc: RecordState, room: Room, now: number) {
  return Object.values(doc.hotel?.reservations ?? {}).filter(booking => booking.room === room && booking.status === 'booked' && booking.departure > now);
}

export function entryError(doc: RecordState, room: Room, now: number, reservation?: string) {
  const readiness = doc.hotel?.readiness[room];
  if (readiness) return `Room ${room} is ${readiness === 'cleaning' ? 'awaiting cleaning and inspection' : 'under maintenance'}.`;
  const active = bookings(doc, room, now);
  if (reservation && !active.some(booking => booking.id === reservation && booking.arrival <= now)) return 'The reservation is unavailable or has not reached its arrival time.';
  if (!reservation && active.length) return 'This room has a reservation. Use a matching booking or choose another room.';
}

export function convertReservation(doc: RecordState, id?: string) {
  if (id && doc.hotel?.reservations[id]) doc.hotel.reservations[id].status = 'converted';
}

export function queueCleaning(doc: RecordState, room: string, id: string, now: number) {
  if (!isRoom(room)) return;
  const hotel = lifecycle(doc);
  if (hotel.housekeeping[id]) return;
  const floor = roomFloor(room)!.id;
  const openCleaningAtCreation = Object.values(hotel.housekeeping).filter(task => task.floor === floor && task.status !== 'ready').length;
  hotel.readiness[room] = 'cleaning';
  hotel.housekeeping[id] = { id: randomUUID(), room, floor, priority: 'standard', createdAt: now, status: 'pending', openCleaningAtCreation };
}

export function roomOperations(doc: RecordState, actor: Actor, now = Date.now()) {
  const tasks = Object.values(doc.hotel?.housekeeping ?? {}).filter(task => actor.role === 'staff' ||
    actor.role === 'worker' && (task.status === 'pending' || task.worker === actor.workerId));
  return { rooms: (actor.role === 'staff' ? rooms : []).map(room => ({ room, floor: roomFloor(room)!.id, status: occupied(doc, room) ? 'occupied' :
    doc.hotel?.readiness[room] ?? (bookings(doc, room, now).length ? 'reserved' : 'available') })), tasks,
  reservations: actor.role === 'staff' ? Object.values(doc.hotel?.reservations ?? {}).map(booking => ({ ...booking,
    status: booking.status === 'booked' && booking.departure <= now ? 'expired' : booking.status })) : [] };
}

export function applyRoomOperation(doc: RecordState, actor: Actor, command: z.infer<typeof roomOperation>, now = Date.now()) {
  const taskAction = command.op === 'claim-cleaning' || command.op === 'complete-cleaning';
  if (taskAction ? actor.role !== 'worker' : actor.role !== 'staff') return { status: 403, error: 'This role cannot perform the requested operation.' };
  const hotel = lifecycle(doc);
  const conflict = (error: string) => ({ status: 409, error });
  if (command.op === 'reserve') {
    const { room, arrival, departure, id } = command;
    if (occupied(doc, room) || hotel.readiness[room] || departure <= Math.max(arrival, now) || id in hotel.reservations ||
        bookings(doc, room, now).some(booking => booking.arrival < departure && arrival < booking.departure)) {
      return conflict('The room or reservation dates are unavailable.');
    }
    hotel.reservations[id] = { id, room, arrival, departure, status: 'booked' };
  } else if (command.op === 'cancel-reservation') {
    const reservation = hotel.reservations[command.id];
    if (reservation?.status !== 'booked' || reservation.departure <= now) return conflict('The reservation is no longer open.');
    reservation.status = 'cancelled';
  } else if (command.op === 'maintenance' || command.op === 'release-maintenance') {
    const { room } = command;
    if (occupied(doc, room)) return conflict('Resolve the active stay before taking this room out of service.');
    if (command.op === 'maintenance') {
      if (hotel.readiness[room] || bookings(doc, room, now).length) return conflict('Resolve room readiness and outstanding reservations first.');
      hotel.readiness[room] = 'maintenance';
    } else {
      if (hotel.readiness[room] !== 'maintenance') return conflict('This room is not under maintenance.');
      delete hotel.readiness[room];
    }
  } else {
    const task = Object.values(hotel.housekeeping).find(task => task.id === command.id);
    if (!task || hotel.readiness[task.room] !== 'cleaning') return conflict('This task is no longer active.');
    if (command.op === 'claim-cleaning') {
      if (actor.role !== 'worker' || task.status !== 'pending') return conflict('This task is already claimed.');
      task.status = 'claimed';
      task.worker = actor.workerId;
      task.claimedAt = now;
    } else if (command.op === 'complete-cleaning') {
      if (actor.role !== 'worker' || task.status !== 'claimed' || task.worker !== actor.workerId) return conflict('Only the claiming worker can complete this task.');
      task.status = 'cleaned';
      task.completedAt = now;
      task.evidence = 'Worker confirmed room cleaning.';
    } else {
      if (task.status !== 'cleaned') return conflict('A worker must complete cleaning before inspection.');
      task.status = 'ready';
      task.reviewedAt = now;
      delete hotel.readiness[task.room];
    }
  }
  doc.revision++;
  return { status: 200 };
}
