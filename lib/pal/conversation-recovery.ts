import { currentStay } from '../billing';
import type { StoreState } from '../operations';
import type { TurnResult } from './contracts';
import type { Session } from './database';

export function recoverLastReply(state: StoreState, session: Session, now = Date.now()): TurnResult | undefined {
  const { actor, conversation } = session;
  const { last, pending, lastQuote } = conversation;
  if (actor.role !== 'guest' || !actor.room) return last;
  const stay = currentStay(state.billing, actor.room);
  if (stay.id !== actor.stayId || stay.checkedOutAt) {
    if (last?.pending || last?.paymentChoice) return { spoken: 'This stay has checked out.', status: 'reply', receipts: [] };
    return last;
  }
  if (pending) {
    if (pending.expiresAt <= now) return { spoken: 'Your previous quote has expired. Ask for a fresh quote before confirming.', status: 'missing', receipts: [] };
    if (last?.pending?.id === pending.id) return last;
    if (lastQuote?.pending?.id === pending.id) return lastQuote;
    return {
      spoken: pending.blocked ?? `${pending.description} Confirm?`,
      status: pending.blocked ? 'missing' : 'pending', pending: { id: pending.id, description: pending.description }, receipts: [],
    };
  }
  if (last?.pending) return { spoken: 'That quote is no longer active.', status: 'reply', receipts: [] };
  if (last?.onlinePayment) {
    const attempt = state.billing?.attempts[last.onlinePayment.attemptId];
    if (!attempt || attempt.stayId !== stay.id || attempt.status !== 'pending') {
      return { spoken: attempt?.stayId === stay.id && attempt.status === 'paid' ? 'Your demo payment is recorded.' :
        'That payment screen is no longer active. Review your room bill for its current status.',
        status: 'reply', link: { tab: 'bill', label: 'View room bill' }, receipts: [] };
    }
  }
  return last;
}
