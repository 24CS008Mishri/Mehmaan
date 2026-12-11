import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { applyRoomOperation, entryError, queueCleaning, roomOperations } from './lifecycle';
import type { RecordState } from '../pal/database';
import type { Actor } from '../pal/contracts';
import { commitStayChanges } from '../pal/guest-mail-outbox';

const now = Date.UTC(2026, 11, 10, 8);
const reception: Actor = { role: 'staff', id: 'staff' };
const worker: Actor = { role: 'worker', id: 'worker', workerId: 'a' };
const other: Actor = { role: 'worker', id: 'other', workerId: 'b' };
const session: Actor = { role: 'guest', id: 'guest', room: '102', stayId: 'guest-stay' };
const hotel = (): RecordState => ({ revision: 0, sessions: {}, rates: {}, state: {
  orders: [], stock: {}, escalations: [], billing: { stays: {}, charges: {}, attempts: {} },
} });

describe('hotel lifecycle', () => {
  test('blocks overlapping reservations and unverified admission, then releases expired or cancelled dates', () => {
    const doc = hotel();
    const reservation = { op: 'reserve' as const, room: '102' as const, id: randomUUID(), arrival: now + 1000, departure: now + 2000 };
    expect(applyRoomOperation(doc, session, reservation, now).status).toBe(403);
    expect(applyRoomOperation(doc, reception, reservation, now).status).toBe(200);
    expect(applyRoomOperation(doc, reception, { ...reservation, id: randomUUID() }, now).status).toBe(409);
    expect(entryError(doc, '102', now)).toMatch(/reservation/u);
    expect(entryError(doc, '102', now, reservation.id)).toMatch(/arrival/u);
    expect(entryError(doc, '102', now + 1000, reservation.id)).toBeUndefined();
    expect(entryError(doc, '102', now + 2000)).toBeUndefined();
    expect(applyRoomOperation(doc, reception, { op: 'cancel-reservation', id: reservation.id }, now).status).toBe(200);
    expect(entryError(doc, '102', now)).toBeUndefined();
    expect(applyRoomOperation(doc, reception, { op: 'maintenance', room: '102' }, now).status).toBe(200);
    expect(entryError(doc, '102', now)).toMatch(/maintenance/u);
    expect(applyRoomOperation(doc, reception, { op: 'release-maintenance', room: '102', inspected: true }, now).status).toBe(200);
  });

  test('checkout revokes sessions and creates one private-data-free cleaning task that requires worker completion and Reception inspection', () => {
    const doc = hotel();
    const stay = { id: session.stayId!, room: '102' };
    const billing = doc.state.billing!;
    billing.stays['102'] = stay;
    doc.sessions.example = { actor: session, expiresAt: now + 5000, conversation: { turns: {}, receipts: [] }, writes: {} };
    doc.invites = { code: { room: '102', stayId: stay.id, expiresAt: now + 5000 } };
    const next = { ...doc.state, billing: { ...billing, stays: { '102': { ...stay, checkedOutAt: new Date(now).toISOString() } } } };
    commitStayChanges(doc, next);
    commitStayChanges(doc, next);
    queueCleaning(doc, '102', stay.id, now);
    expect(doc.sessions).toEqual({});
    expect(doc.invites).toEqual({});
    const [task] = roomOperations(doc, reception, now).tasks;
    expect(roomOperations(doc, reception, now).tasks).toHaveLength(1);
    expect(task.id).not.toBe(stay.id);
    expect(entryError(doc, '102', now)).toMatch(/cleaning/u);
    expect(applyRoomOperation(doc, reception, { op: 'approve-readiness', id: task.id, inspected: true }, now).status).toBe(409);
    expect(applyRoomOperation(doc, worker, { op: 'claim-cleaning', id: task.id }, now).status).toBe(200);
    expect(roomOperations(doc, other, now).tasks).toEqual([]);
    expect(applyRoomOperation(doc, other, { op: 'complete-cleaning', id: task.id, inspected: true }, now).status).toBe(409);
    expect(applyRoomOperation(doc, worker, { op: 'complete-cleaning', id: task.id, inspected: true }, now).status).toBe(200);
    expect(entryError(doc, '102', now)).toMatch(/cleaning/u);
    expect(applyRoomOperation(doc, reception, { op: 'approve-readiness', id: task.id, inspected: true }, now).status).toBe(200);
    expect(entryError(doc, '102', now)).toBeUndefined();
  });
});
