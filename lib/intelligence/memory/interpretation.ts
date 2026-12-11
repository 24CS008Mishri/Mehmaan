import { createHmac } from 'node:crypto';
import { inventoryFor, orderCatalog, type InventoryItem } from '../../inventory';
import { currentStay } from '../../billing';
import { createDemoState, type StoreState } from '../../operations';
import { LOCAL_DEMO_ROOM } from '../../pal/access';
import { applyTurn } from '../../pal/conversation';
import { guestEmergency } from '../../pal/guest-emergency';
import type { AssistantActor, Turn } from '../../pal/contracts';
import type { Conversation } from '../../pal/database';
import { allergyReply, dietaryReply } from '../../pal/guest-dietary';
import { scheduledDeliveryReply } from '../../pal/guest-delivery-time';
import { readGuestBudget } from '../../pal/guest-recommendations';
import { spokenAvailability } from '../../pal/guest-stock';
import { interpretUtterance, normalize } from '../../voice/parse';
import { answerHotelQuestion } from '../../voice/agent';
import { prediction } from './contracts';
import { optionalMemory, type MemoryScope } from './gateway';

export function previewFingerprint(text: string, auth: MemoryScope) {
  if (!/^[\p{L}\p{M}\p{Zs}0-9?!.'-]{2,160}$/u.test(text) || /[0-9]{3}|\b(?:email|password|pin|otp|phone|card)\b/iu.test(text)) return;
  return createHmac('sha256', auth.subject).update(normalize(text)).digest('hex');
}

export function hotelGuideTopic(text: string, state: StoreState) {
  const { request } = interpretUtterance(text, orderCatalog(inventoryFor(state)));
  if (request.intent !== 'hotel_info' || !answerHotelQuestion(text, request.language === 'unknown' ? 'english' : request.language)) return;
  const words = normalize(text);
  if (/\bcheck[ -]?in\b|चेक[ -]*इन|ચેક[ -]*ઇન/u.test(words)) return 'checkin';
  if (/\bcheck[ -]?out\b|चेक[ -]*आउट|ચેક[ -]*આઉટ/u.test(words)) return 'checkout';
  if (/\b(?:facilities|amenities)\b|सुविधा|સુવિધા/u.test(words)) return 'facilities';
  if (/\brestaurants?\b|रेस्तरां|રેસ્ટોર/u.test(words)) return 'dining';
  if (/\b(?:auto|rickshaw)\b|रिक्शा|રિક્ષા/u.test(words)) return 'transport';
}

export function canonicalSlots(conversation: Conversation, status: string) {
  if (status !== 'pending' || conversation.pending?.actions.length !== 1 ||
      conversation.pending.budget || conversation.pending.orderCondition) return;
  const action = conversation.pending.actions[0];
  if (action.type !== 'PLACE_ORDER' || action.order.preferences?.length || action.order.items.length < 1 || action.order.items.length > 99 ||
      new Set(action.order.items).size !== 1 || !/^[a-z0-9_-]{1,64}$/u.test(action.order.items[0])) return;
  return action.order.items[0] + ':' + action.order.items.length;
}

export function canonicalText(value: string, menu: readonly InventoryItem[]) {
  const match = /^([a-z0-9_-]{1,64}):([1-9][0-9]?)$/u.exec(value);
  if (!match) return;
  const item = menu.find(row => row.id === match[1]);
  if (!item || spokenAvailability(item) || item.quantity < Number(match[2])) return;
  return `Bring ${match[2]} ${item.englishName}`;
}

export function runPreview(turn: Turn, validatedCorrection?: string, state = createDemoState(), actor?: AssistantActor) {
  const guest = actor ?? { id: 'teaching', role: 'guest', room: LOCAL_DEMO_ROOM,
    stayId: currentStay(state.billing, LOCAL_DEMO_ROOM).id };
  const conversation: Conversation = { receipts: [], turns: {} };
  const { result } = applyTurn(state, guest, conversation, turn, { validatedCorrection });
  return { result, canonical: canonicalSlots(conversation, result.status) };
}

export function applyCorrection(text: string, value: unknown, state: StoreState) {
  const menu = orderCatalog(inventoryFor(state));
  if (typeof value !== 'string' || !/^[a-z][a-z0-9 '\-?!.]{1,119}$/iu.test(text) ||
      /\b(?:no|not|dont|don't|without|except|avoid|allerg\w*|vegan|vegetarian|gluten|cancel|bill|pay\w*|urgent|emergency|hurt|fire|room|help|stop|change|instead|later|only|under|after|before|and|or|price|budget|rupees|cost|charge)\b/iu.test(text) ||
      guestEmergency(text) || allergyReply(text, menu) || dietaryReply(text, menu) || readGuestBudget(text) ||
      scheduledDeliveryReply(text, menu)) return;
  const parsed = interpretUtterance(text, menu);
  if (parsed.mentionedRooms.length || !['unknown', 'order'].includes(parsed.request.intent)) return;
  return canonicalText(value, menu);
}

export async function intentAssistance(auth: MemoryScope, text: string, state: StoreState, signal?: AbortSignal) {
  const menu = orderCatalog(inventoryFor(state));
  const expected = interpretUtterance(text, menu).request;
  if (guestEmergency(text) || !['order', 'availability', 'cancel'].includes(expected.intent) ||
      expected.urgency !== 'normal' || !previewFingerprint(text, auth)) return { status: 'unsupported' as const };
  // A controlled teaching sample exercises multilingual wording. Guest inference uses
  // only structured PAL features rendered as a catalog phrase.
  const sample = auth.audience === 'teaching' ? text : expected.items.length === 1 && expected.intent !== 'cancel'
    ? `${expected.intent === 'order' ? 'Bring ' + expected.items[0].qty : 'Do you have'} ${menu.find(item => item.id === expected.items[0].id)?.englishName ?? ''}` : undefined;
  if (!sample) return { status: 'unsupported' as const };
  const model = await optionalMemory(auth, { task: 'intent', features: { text: sample } }, prediction, signal, 650, 'predict');
  if (!model?.id) return { status: 'fallback' as const };
  if (model.prediction !== expected.intent || (model.uncalibrated_score ?? 0) < .75) {
    return { status: 'abstained' as const, version: model.version };
  }
  return { status: 'supported' as const, version: model.version, intent: expected.intent };
}
