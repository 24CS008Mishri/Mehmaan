import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { z } from 'zod';
import { hotelEnabled, hotelRooms } from '../../ROS2 Simulation/phase2/server';
import { applyBilling, currentStay, type Stay } from '../billing';
import { holdStayDeliveries, orderPhase } from '../operations';
import { digest, sessionForRequest } from './access';
import type { Actor, AssistantActor } from './contracts';
import type { RecordState, Session } from './database';
import type { hotelCommand } from './validation';
import { workerAccounts } from './worker-accounts';
import { guestAppOrigin } from './hotel-mode';
import { guestInviteLink } from './guest-links';
import { isRoom, vacantRoom } from '../hotel/layout';
import { entryError, convertReservation, queueCleaning } from '../hotel/lifecycle';
import { commitStayChanges, queueWelcomeEmail, retireWelcomeEmails, retryGuestEmail } from './guest-mail-outbox';

type Command = z.infer<typeof hotelCommand>;
type Result = { status?: number; error?: string; code?: string; expiresAt?: number; token?: string; maxAge?: number; previous?: Session;
  guestOrigin?: string; sharedDatabase?: boolean };
const receptionSeconds = 12 * 3600;
const guestSeconds = 30 * 86400;
const inviteMillis = 24 * 3600 * 1000;
const invalidInvite = { status: 401, error: 'This guest code is invalid, expired, or already used. Ask Reception for a new code.' };
const vacantStay = (room: string): Stay => ({
  ...currentStay(undefined, room), checkedOutAt: new Date(0).toISOString(),
});

export function receptionRooms(billing: RecordState['state']['billing']) {
  const available = new Set(hotelRooms());
  return {
    rooms: [...available].map(room => billing?.stays[room] ?? vacantStay(room)),
    formerRooms: Object.values(billing?.stays ?? {}).filter(stay => !stay.checkedOutAt && !available.has(stay.room)),
  };
}

type Identity = Omit<AssistantActor, 'id'> | Omit<Extract<Actor, { role: 'worker' }>, 'id'>;

function signIn(doc: RecordState, actor: Identity, maxAge: number, oldKey?: string, workerCredential?: string): Result {
  const token = randomBytes(32).toString('base64url');
  const previous = oldKey ? doc.sessions[oldKey] : undefined;
  for (const [key, session] of Object.entries(doc.sessions)) {
    if (key === oldKey || session.expiresAt <= Date.now()) delete doc.sessions[key];
  }
  doc.sessions[digest(token)] = {
    actor: { ...actor, id: randomUUID() }, expiresAt: Date.now() + maxAge * 1000,
    conversation: { receipts: [], turns: {} }, writes: {}, workerCredential,
  };
  return { token, maxAge, previous };
}

export function applyHotelCommand(doc: RecordState, command: Command, request: Request, key?: string): Result {
  const now = Date.now();
  const billing = doc.state.billing;
  if (command.op === 'reception-login') {
    const secret = process.env.PAL_RECEPTION_PASSWORD;
    if (!secret || secret.length < 32) return { status: 503, error: 'Reception sign-in is not configured.' };
    const limit = doc.rates.receptionLogin;
    if (limit && limit.until > now && limit.attempts >= 10) return { status: 429, error: 'Too many sign-in attempts. Try again shortly.' };
    if (!timingSafeEqual(Buffer.from(digest(secret)), Buffer.from(digest(command.password)))) {
      doc.rates.receptionLogin = limit && limit.until > now ? { ...limit, attempts: limit.attempts + 1 } : { attempts: 1, until: now + 60_000 };
      return { status: 401, error: 'Incorrect Reception password.' };
    }
    delete doc.rates.receptionLogin;
    return signIn(doc, { role: 'staff' }, receptionSeconds, key);
  }
  if (command.op === 'worker-login') {
    const accounts = workerAccounts();
    if (!accounts.size) return { status: 503, error: 'Worker sign-in is not configured.' };
    const expected = accounts.get(command.username);
    const invalid = { status: 401, error: 'Incorrect Worker username or password.' };
    if (!expected) return invalid;
    const rateKey = `worker-login:${command.username}`;
    const limit = doc.rates[rateKey];
    if (limit && limit.until > now && limit.attempts >= 10) return { status: 429, error: 'Too many sign-in attempts. Try again shortly.' };
    if (command.password.length < 32 || !timingSafeEqual(Buffer.from(expected), Buffer.from(digest(command.password)))) {
      doc.rates[rateKey] = limit && limit.until > now ? { ...limit, attempts: limit.attempts + 1 } : { attempts: 1, until: now + 60_000 };
      return invalid;
    }
    delete doc.rates[rateKey];
    return signIn(doc, { role: 'worker', workerId: command.username }, receptionSeconds, key, expected);
  }
  if (command.op === 'guest-login') {
    const hash = digest(command.code);
    const invite = doc.invites?.[hash];
    if (!invite) return invalidInvite;
    const stay = billing?.stays[invite.room];
    delete doc.invites![hash];
    if (invite.expiresAt <= now || stay?.id !== invite.stayId || stay.checkedOutAt) return invalidInvite;
    retireWelcomeEmails(doc, invite.stayId);
    return signIn(doc, { role: 'guest', room: invite.room, stayId: invite.stayId }, guestSeconds, key);
  }
  if (command.op === 'sign-out') {
    const previous = key ? doc.sessions[key] : undefined;
    if (key) delete doc.sessions[key];
    return { token: '', maxAge: 0, previous };
  }
  if (sessionForRequest(doc, key, request)?.actor.role !== 'staff') return { status: 403, error: 'Sign in to Reception first.' };
  if (command.op === 'retry-guest-email') {
    return retryGuestEmail(doc, command.id, now) ? {} : { status: 409, error: 'This email can no longer be retried. For a used or expired code, issue a fresh invitation.' };
  }
  if (!billing) return { status: 503, error: 'Room records are unavailable.' };
  const { room } = command;
  const registered = isRoom(room);
  const stay = billing.stays[room] ?? (registered ? vacantRoom(room) : undefined);
  const timestamp = new Date(now).toISOString();
  if (command.op === 'add-room') {
    return { status: 409, error: 'Room capacity is fixed by the hotel layout.' };
  }
  if (command.op === 'check-in' && !registered && !hotelEnabled()) {
    return { status: 422, error: 'Choose a canonical guest room.' };
  }
  if ((command.op === 'check-in' || command.op === 'guest-invite') && !hotelRooms().includes(room)) {
    return { status: 409, error: hotelEnabled() ? 'This room is unavailable in the connected ROS 2 simulation.' :
      'This room is outside the configured hotel.' };
  }
  if (!stay) return { status: 404, error: 'Room not found.' };
  if (command.op === 'transfer-stay') {
    const destination = command.destination;
    if (!registered || !isRoom(destination) || destination === room) {
      return { status: 422, error: 'Choose a different canonical guest room.' };
    }
    if (!hotelRooms().includes(destination)) {
      return { status: 409, error: 'The destination is unavailable in the connected ROS 2 simulation.' };
    }
    const target = billing.stays[destination] ?? vacantRoom(destination);
    if (stay.checkedOutAt || stay.id !== command.stayId || !target.checkedOutAt) {
      return { status: 409, error: 'The stay changed or the destination is occupied.' };
    }
    const blocked = entryError(doc, destination, now);
    if (blocked) return { status: 409, error: blocked };
    if (doc.state.orders.some(order => order.stayId === stay.id && (order.assignment || !['DONE', 'CANCELLED'].includes(orderPhase(order.phase))) ||
        order.stayId === target.id && order.assignment) ||
        doc.state.escalations.some(request => request.stayId === stay.id && request.status !== 'Resolved') ||
        Object.values(billing.charges).some(charge => charge.stayId === stay.id && charge.status === 'choice') ||
        Object.values(billing.attempts).some(attempt => attempt.stayId === stay.id && attempt.status === 'pending')) {
      return { status: 409, error: 'Resolve active orders, robot assignments, payment attempts and open service requests before transferring the stay.' };
    }
    const next = { ...stay, room: destination };
    const origin = vacantRoom(room);
    const vacancy = { ...origin, id: 'vacant-' + randomUUID(), checkedOutAt: timestamp };
    doc.state = { ...doc.state, billing: { ...billing, archivedStays: { ...billing.archivedStays, [target.id]: target },
      stays: { ...billing.stays, [room]: vacancy, [destination]: next } } };
    for (const session of Object.values(doc.sessions)) {
      if (session.actor.role !== 'guest' || session.actor.stayId !== stay.id) continue;
      session.actor.room = destination;
      session.memoryContext = randomUUID();
      session.conversation = { receipts: [], turns: {} };
      session.writes = {};
    }
    for (const [hash, invite] of Object.entries(doc.invites ?? {})) if (invite.stayId === stay.id) delete doc.invites![hash];
    retireWelcomeEmails(doc, stay.id);
    queueCleaning(doc, room, randomUUID(), now);
    doc.revision++;
    return {};
  }
  if (command.op === 'close-stay') {
    if (doc.state.orders.some(o => o.stayId === command.stayId && o.ros && o.assignment))
      return { status: 409, error: 'Wait for the delivery robot to return to its dock before checkout.' };
    const updated = applyBilling(billing, { kind: 'checkout', room, stayId: command.stayId, now: timestamp });
    if (updated === billing) return { status: 409, error: 'This stay has changed or has unpaid charges.' };
    commitStayChanges(doc, holdStayDeliveries({ ...doc.state, billing: updated }, command.stayId));
    return {};
  }
  let active: Stay;
  if (command.op === 'check-in') {
    if (!stay.checkedOutAt) return { status: 409, error: 'Check out the current guest before starting another stay.' };
    if (!isRoom(room)) return { status: 409, error: 'Choose a canonical guest room.' };
    const blocked = entryError(doc, room, now, command.reservation);
    if (blocked) return { status: 409, error: blocked };
    if (doc.state.orders.some((order) => order.stayId === stay.id && !order.collected && order.assignment &&
      !['DONE', 'CANCELLED'].includes(orderPhase(order.phase)))) {
      return { status: 409, error: 'Resolve the previous stay’s active deliveries before checking in another guest.' };
    }
    const before = billing.stays[room] ? billing : { ...billing, stays: { ...billing.stays, [room]: stay } };
    const updated = applyBilling(before, { kind: 'new-stay', room, stayId: stay.id, id: randomUUID(), now: timestamp, guestEmail: command.email });
    if (!updated || updated === before) return { status: 409, error: 'The room could not be checked in.' };
    commitStayChanges(doc, { ...doc.state, billing: updated });
    convertReservation(doc, command.reservation);
    active = updated.stays[room];
  } else {
    if (stay.checkedOutAt || command.stayId !== stay.id) return { status: 409, error: 'This stay has ended or changed.' };
    const guestEmail = command.email ?? stay.guestEmail;
    if (!guestEmail) return { status: 400, error: 'Enter the guest’s email before issuing an invite.' };
    active = { ...stay, guestEmail };
    if (guestEmail !== stay.guestEmail) {
      commitStayChanges(doc, { ...doc.state, billing: { ...billing, stays: { ...billing.stays, [room]: active } } });
    }
  }
  const code = randomBytes(32).toString('base64url');
  const expiresAt = now + inviteMillis;
  const invites = doc.invites ??= {};
  for (const [hash, invite] of Object.entries(invites)) {
    if (invite.expiresAt <= now || invite.room === room) delete invites[hash];
  }
  const inviteHash = digest(code);
  invites[inviteHash] = { room, stayId: active.id, expiresAt };
  const guestOrigin = guestAppOrigin();
  const sharedDatabase = Boolean(process.env.PAL_DATABASE_URL?.trim());
  const origin = request.headers.get('origin') ?? new URL(request.url).origin;
  const { url } = guestInviteLink(code, origin, guestOrigin, sharedDatabase);
  queueWelcomeEmail(doc, active, { code, expiresAt, inviteHash, link: url.href }, now);
  return { code, expiresAt, guestOrigin, sharedDatabase };
}
