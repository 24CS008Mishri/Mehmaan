import { AsyncLocalStorage } from 'node:async_hooks';
import type { Actor, TurnResult } from '../../pal/contracts';
import type { Conversation } from '../../pal/database';
import type { StoreAction } from '../../operations';

const boundaries: Record<string, string> = {
  'guest.bill': 'bill', 'guest.guide': 'guide', 'guest.order-status': 'delivery', 'guest.service-status': 'service',
  'guest.order': 'order', 'guest.maintenance': 'service', 'worker.housekeeping': 'housekeeping', 'worker.queue': 'queue',
};

type Evidence = {
  role: Actor['role']; intents: string[]; slots?: { items: Record<string, number>; preparation: Record<string, string> };
  actionTypes: string[]; outcome: TurnResult['status']; classification: 'preview' | 'read' | 'write'; clarification: boolean;
  dependentStep: boolean;
};
export const interpretationObserver = new AsyncLocalStorage<{ emit(evidence: Evidence): void; selected: Set<string> }>();
export function markIntent(intent: string) { interpretationObserver.getStore()?.selected.add(intent); }

export function observeInterpretation(actor: Actor, conversation: Conversation, result: TurnResult) {
  const observer = interpretationObserver.getStore();
  if (!observer) return;
  const actions = result.status === 'pending' ? conversation.pending?.actions ?? [] : [];
  const order = actions.find((action): action is Extract<StoreAction, { type: 'PLACE_ORDER' }> => action.type === 'PLACE_ORDER');
  const intents = new Set(result.planSteps?.flatMap(step => boundaries[step.capability] &&
    ['answered', 'awaiting-confirmation', 'committed'].includes(step.status) ? [boundaries[step.capability]] : []));
  for (const selected of observer.selected) intents.add(selected);
  if (result.status === 'cancelled') intents.add('cancel');
  if (order || conversation.orderChoice && result.status === 'missing') intents.add('order');
  if (actions.some(action => action.type === 'CANCEL_ORDER')) intents.add('cancel');
  if (actions.some(action => action.type === 'INVENTORY')) intents.add('stock-write');
  if (result.status === 'pending' && conversation.cleaningPlan) intents.add(conversation.cleaningPlan.operation === 'claim-cleaning' ? 'claim' : 'cleaning-complete');
  const items: Record<string, number> = {};
  for (const item of order?.order.items ?? []) items[item] = (items[item] ?? 0) + 1;
  const preparation = Object.fromEntries((order?.order.preferences ?? []).map(({ itemId, text }) => [itemId, text]));
  observer.emit({ role: actor.role, intents: [...intents].sort(), ...(order && { slots: { items, preparation } }),
    actionTypes: [...actions.map(action => action.type), ...(result.status === 'pending' && conversation.cleaningPlan ? [conversation.cleaningPlan.operation] : [])],
    outcome: result.status, classification: result.status === 'completed' ? 'write' : result.status === 'pending' ? 'preview' : 'read',
    clarification: result.status === 'missing', dependentStep: Boolean(result.planSteps?.some(step => step.capability === 'worker.cleaning-action') &&
      result.planSteps.some(step => step.capability === 'worker.housekeeping' && step.status === 'answered')) });
}
