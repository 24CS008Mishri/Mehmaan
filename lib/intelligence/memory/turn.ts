import { z } from 'zod';
import { inventoryFor, orderCatalog, type InventoryItem } from '../../inventory';
import type { StoreState } from '../../operations';
import { guestEmergency } from '../../pal/guest-emergency';
import { recommendGuestOrder } from '../../pal/guest-recommendations';
import type { AssistantActor, Turn } from '../../pal/contracts';
import type { Conversation } from '../../pal/database';
import { applyCorrection, hotelGuideTopic, intentAssistance, previewFingerprint } from './interpretation';
import { memoryRow } from './contracts';
import { optionalMemory, type MemoryScope } from './gateway';
import { recommendationPlan } from './recommendations';

export async function prepareMemoryTurn(auth: MemoryScope, state: StoreState, actor: AssistantActor, conversation: Conversation,
  turn: Turn, interpretation: string | undefined, signal: AbortSignal) {
  if (!turn.transcript || turn.welcome || turn.confirm || turn.cancel || turn.payment || turn.paymentComplete ||
      conversation.turns[turn.turnId] || !z.uuid().safeParse(turn.turnId).success || guestEmergency(turn.transcript)) return;
  const inventory = inventoryFor(state);
  const candidate = recommendGuestOrder(interpretation ?? turn.transcript, orderCatalog(inventory), inventory)?.eligible;
  const phrase = previewFingerprint(turn.transcript, auth);
  if (!candidate && !phrase) return;
  const memory = await optionalMemory(auth, { op: 'retrieve', id: turn.turnId, phrase, locale: turn.locale,
    recommendation: Boolean(candidate) }, z.object({ enabled: z.boolean(), preference: memoryRow.nullish(),
    correction: memoryRow.nullish() }), signal);
  if (!memory?.enabled) return;
  const [plan, intent] = await Promise.all([
    candidate && actor.stayId ? recommendationPlan(auth, candidate, state, actor.stayId, memory.preference?.content.value, signal) : undefined,
    intentAssistance(auth, turn.transcript, state, signal),
  ]);
  const correction = !interpretation && !conversation.pending && !conversation.orderChoice && !conversation.guestOffer &&
    !conversation.allergyContext && !conversation.paymentOptions && !conversation.checkoutInquiry && !conversation.guestOrderFocus
    ? applyCorrection(turn.transcript, memory.correction?.content.canonical, state) : undefined;
  return { auth, phrase, intent, correction, plan, topic: hotelGuideTopic(interpretation ?? turn.transcript, state) };
}

export type RecommendationEvidence = {
  options: { id: string; price: number; stock: number }[];
  shown: readonly string[];
  fallback?: string;
  reason?: string;
};

export function recommendationEvidence(plan: Awaited<ReturnType<typeof recommendationPlan>> | undefined,
  eligible: readonly InventoryItem[], shown: readonly string[]): RecommendationEvidence | undefined {
  if (eligible.some(item => !/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(item.id))) return;
  return plan?.evidence(eligible, shown) ?? { options: eligible.map(item => ({
    id: item.id, price: item.pricePaise, stock: item.quantity,
  })), shown, fallback: 'baseline' };
}
