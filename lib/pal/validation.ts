import { z } from 'zod';
import { replyLocales, voiceLocales } from '../voice/languages';
import { workerUsername } from './worker-accounts';
import { foodFactsSchema } from '../food-facts';

export const key = z.string().regex(/^[a-zA-Z0-9-]{1,100}$/);
const text = z.string().trim().min(1).max(500);
const short = z.string().trim().min(1).max(80);
const whole = z.number().int().min(0).max(10_000_000);
export const roomNumber = z.string().regex(/^\d{1,6}$/u);
const room = roomNumber;
const guestEmail = z.string().trim().max(254).pipe(z.email());

export const hotelCommand = z.discriminatedUnion('op', [
  z.object({ op: z.literal('reception-login'), password: z.string().min(1).max(512) }),
  z.object({ op: z.literal('worker-login'), username: workerUsername, password: z.string().min(1).max(512) }),
  z.object({ op: z.literal('guest-login'), code: z.string().trim().regex(/^[A-Za-z0-9_-]{43}$/u) }),
  z.object({ op: z.literal('sign-out') }),
  z.object({ op: z.literal('add-room'), room }),
  z.object({ op: z.literal('check-in'), room, email: guestEmail, reservation: z.string().uuid().optional() }),
  z.object({ op: z.literal('guest-invite'), room, stayId: key, email: guestEmail.optional() }),
  z.object({ op: z.literal('close-stay'), room, stayId: key }),
  z.object({ op: z.literal('transfer-stay'), room, stayId: key, destination: room }),
  z.object({ op: z.literal('retry-guest-email'), id: key }),
]);
const method = z.enum(['cash', 'online']);
const time = z.iso.datetime();
const line = z.object({ itemId: key, name: short, quantity: whole, unitPaise: whole });
const item = z.object({
  id: key, englishName: short, hindiName: short.optional(), aliases: z.array(short).max(20),
  category: short, unit: short, pricePaise: whole, lowStock: whole,
  foodFacts: foodFactsSchema.nullable().optional(),
});
const inventory = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create'), item, quantity: whole, at: time, source: z.literal('Staff voice').optional() }),
  z.object({ kind: z.literal('edit'), item, revision: whole, at: time }),
  z.object({ kind: z.literal('availability'), id: key, revision: whole, availability: z.enum(['active', 'paused', 'archived']) }),
  z.object({ kind: z.literal('delete'), id: key, revision: whole }),
  z.object({ kind: z.literal('adjust'), id: key, revision: whole,
    movement: z.object({ kind: z.enum(['receive', 'wastage', 'correct']), quantity: whole }).optional(),
    pricePaise: whole.optional(), reason: z.string().max(160).optional(), at: time, source: z.enum(['Staff dashboard', 'Staff voice']) }),
]);
const billing = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('room-charge'), orderId: key, stayId: key }),
  z.object({ kind: z.literal('start-attempt'), id: key, stayId: key, room, method, orderId: key.optional(), now: time }),
  z.object({ kind: z.literal('cancel-attempt'), id: key, method }),
  z.object({ kind: z.literal('settle'), id: key, method, now: time, receipt: z.string().max(160).optional() }),
  z.object({ kind: z.literal('checkout'), room, stayId: key, now: time }),
  z.object({ kind: z.literal('new-stay'), room, stayId: key, id: key, now: time }),
]);
const mission = { id: key, missionId: key };
const robotId = z.enum(['robot_1', 'robot_2', 'robot_3']);
const syncMission = z.object({ type: z.literal('SYNC_MISSION'), ...mission, robotId,
  phase: z.enum(['QUEUED','COLLECTING','EN_ROUTE','ARRIVED','RETURNING','RECALLED','PARKING','DONE','AT_DESK']),
  progress: z.number().min(0).max(100), atDesk: z.boolean(), binOpen: z.boolean(), collected: z.boolean().optional(),
  position: z.object({ x: z.number().min(-10).max(10), y: z.number().min(-10).max(10), yawDeg: z.number().min(-360).max(360) }).optional(),
  scene: z.object({ joints: z.array(z.number().min(-1_000_000).max(1_000_000)).min(7).max(64),
    camera: z.string().regex(/^[a-z0-9_]{1,40}$/u) }).optional() });
export const storeAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('INVENTORY'), action: inventory }),
  z.object({ type: z.literal('BILLING'), action: billing }),
  z.object({ type: z.literal('PLACE_ORDER'), order: z.object({ id: key, room, stayId: key.optional(),
    items: z.array(key).min(1).max(250), total: z.number(), phase: z.string(), eta: z.string(), createdAt: time }), expectedLines: z.array(line).max(100).optional() }),
  z.object({ type: z.literal('ADD_ESCALATION'), escalation: z.object({
    room: z.union([room, z.literal('')]), originalText: text, englishTranslation: z.string().max(1000),
    urgency: z.string().max(20).refine((value) => value.trim().toLowerCase() !== 'emergency'), status: z.literal('Open'), createdAt: time,
  }) }),
  z.object({ type: z.literal('UPDATE_ESCALATION'), index: whole, changes: z.object({
    status: z.literal('Resolved').optional(), englishTranslation: z.string().max(1000).optional(),
  }) }),
  z.object({ type: z.literal('ASSIGN_ORDER'), ...mission, robotId: z.enum(['robot_1', 'robot_2', 'robot_3']) }),
  z.object({ type: z.enum(['CONFIRM_LOAD', 'RELEASE_ORDER', 'INTERRUPT_MISSION', 'CONFIRM_HANDOVER']), ...mission }),
  syncMission,
  z.object({ type: z.literal('RECOVER_ORDER'), id: key, missionId: key.optional(), delivered: z.boolean().optional() }),
  z.object({ type: z.literal('CANCEL_ORDER'), id: key, at: time.optional() }),
  z.object({ type: z.literal('AMEND_ORDER'), id: key, items: z.array(key).min(1).max(250), expectedLines: z.array(line).max(100), at: time }),
  z.object({ type: z.literal('CHANGE_ROOM'), id: key, room }),
]);

const turn = z.object({
  voiceConfidence: z.number().min(0).max(1).optional(),
  voiceMode: z.enum(['automatic', 'manual']).optional(),
  confirmationTarget: key.nullable().optional(),
  turnId: key, locale: z.enum(replyLocales), inputLocale: z.enum(voiceLocales).optional(),
  transcript: text.optional(), alternativeTranscript: text.optional(), confirm: key.optional(), cancel: z.literal(true).optional(), recap: z.literal(true).optional(),
  welcome: z.literal(true).optional(), newConversation: z.literal(true).optional(),
  payment: z.object({ orderId: key, method: z.enum(['online', 'room', 'cash']) }).optional(), paymentComplete: key.optional(),
}).refine((body) => (!body.newConversation || body.welcome) && (body.confirmationTarget === undefined || body.transcript) &&
  [body.transcript, body.confirm, body.cancel, body.recap, body.welcome, body.payment, body.paymentComplete].filter(Boolean).length === 1);
export const requestBody = z.discriminatedUnion('op', [
  z.object({ op: z.literal('local-role'), role: z.enum(['guest', 'staff']) }),
  // Older open tabs can still send these requests. The API rejects both operations.
  z.object({ op: z.literal('local-fleet') }),
  z.object({ op: z.literal('worker-fleet') }),
  z.object({ op: z.literal('worker-availability'), availability: z.enum(['AVAILABLE', 'BUSY', 'OFFLINE']) }),
  z.object({ op: z.literal('service-intervention'), id: key, worker: workerUsername.optional() }),
  z.object({ op: z.literal('manual'), requestId: key, action: storeAction }),
  z.object({ op: z.literal('worker-request'), requestId: key,
    action: z.object({ kind: z.enum(['claim', 'prepare', 'prepared', 'handoff', 'release', 'complete', 'report-missing', 'clear-issue']), type: z.enum(['order', 'service']), id: key,
      completion: z.object({ completed: z.boolean(), note: z.string().max(500) }).optional() }) }),
  z.object({ op: z.literal('turn'), turn, video: z.literal(true).optional() }),
  z.object({ op: z.literal('live-start'), explicit: z.literal(true), locale: z.enum(replyLocales).optional() }),
  z.object({ op: z.literal('live-end') }),
]);
