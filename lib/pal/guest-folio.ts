import { formatINR, type Charge, type PaymentAttempt } from '../billing';
import type { InventoryItem } from '../inventory';
import { normalize } from '../voice/parse';
import { catalogMentions } from './guest-order';
import { paymentLabelForOrder, statedAmount, withoutPaymentAmounts } from './guest-payment';

export const checkoutComplete = 'Your checkout is complete. Thank you for staying at Hotel Mehmaan. Have a safe journey!';

export function checkoutRequested(text: string) {
  const words = normalize(text);
  if (/\b(?:dont|do not|not ready to|cant|cannot|if|unless|what time|when (?:can|should|do)|(?:late|early) check ?out|check ?out (?:late|early|at|on|tomorrow|later))\b/u.test(words)) return false;
  return /\b(?:(?:check me out|check us out|(?:complete|confirm|finish|process|start) (?:my |our |the )?check ?out)|(?:id like to|i would like to|i want to|we want to|i need to|we need to|can i|can we|ready to) (?:check ?out|end (?:my|our) stay)|ready to (?:leave|depart)(?: the hotel)?(?: now)?$)\b/u.test(words);
}

export function checkoutRequirementsReply({ balancePaise, choices, roomCharges }: {
  balancePaise: number; choices: readonly Charge[]; roomCharges: readonly Charge[];
}) {
  const requirements = [
    ...(roomCharges.length ? [`your outstanding balance of ${formatINR(balancePaise)}`] : []),
    ...(choices.length === 1 ? ['the pending payment choice for your order'] : choices.length ?
      [`the pending payment choices for ${choices.length} orders`] : []),
  ];
  if (requirements.length) return `Before completing checkout, ${requirements.join(' and ')} ${requirements.length === 1 ? 'needs' : 'need'} to be resolved. Would you like to review ${requirements.length === 1 ? 'it' : 'them'} now?`;
}

export function paymentStatusRequested(text: string) {
  const words = normalize(text);
  if (/\b(?:cash|downstairs|front desk|reception(?:ist)?)\b/u.test(words)) return false;
  return /\b(?:(?:pay|try (?:the )?payment) again|(?:ive|weve|i have|we have|i|we) (?:already |just )?(?:paid|scanned (?:the |my |your )?(?:qr|code))|(?:payment|upi|transaction) (?:went through|is done|is complete|was successful|has gone through)|(?:did|has) (?:my |the |that )?(?:payment|upi|transaction) (?:go(?:ne)? through|work|succeed)|(?:is|was) (?:my |the |that )?(?:payment|upi|transaction) (?:verified|confirmed|successful))\b/u.test(words);
}

export function recordedOrderPayment(charge: Charge) {
  const label = paymentLabelForOrder(charge);
  const order = label === 'order' ? 'order' : `${label} order`;
  if (charge.status === 'paid') return `Your ${order} is already marked as paid. You do not need to pay for it again.`;
  if (charge.status === 'room') return `Your ${order} is already on your room bill. You can settle it with the rest of your room balance.`;
}

export function onlinePaymentStatus(charge: Charge | undefined, attempts: readonly PaymentAttempt[]) {
  const relevant = attempts.filter(({ method, chargeIds }) => method === 'online' && (charge ? chargeIds.includes(charge.id) : true));
  if (charge?.status === 'void') return 'That order was cancelled and has no payable charge.';
  if (!relevant.some(({ status }) => status === 'pending')) {
    const latest = [...relevant].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (latest?.status === 'paid') return `Your demo online payment of ${formatINR(latest.amountPaise)} was recorded.`;
    if (latest?.status === 'cancelled' || latest?.status === 'inactive') return 'That demo payment attempt is closed. Review your current bill before starting another payment.';
  }
  return 'I haven’t received a successful payment confirmation yet. Your bill will update when the payment is verified.';
}

export function billingDispute(text: string, charges: readonly Charge[], menu: readonly InventoryItem[]) {
  const words = normalize(text);
  const denies = /\b(?:never ordered|didnt order|did not order|never bought|didnt buy|did not authorize|didnt authorize|not mine|isnt mine|not my order)\b/u.test(words);
  const bill = /\b(?:bill|charge[ds]?|ledger|transaction)\b/u.test(words);
  const questions = /\b(?:why|disput\w*|incorrect|wrong|unrecogniz\w*|dont recognize|do not recognize)\b/u.test(words);
  if (!((bill && questions) || (denies && (bill || statedAmount(text) !== undefined)))) return;
  const amount = statedAmount(text);
  const products = catalogMentions(withoutPaymentAmounts(text), menu).flatMap(({ ids }) => ids);
  const transactions = charges.flatMap((charge) => {
    if (charge.status !== 'room' && charge.status !== 'paid') return [];
    const lines = charge.lines.filter(({ itemId, name }) => products.includes(itemId) || (name && ` ${words} `.includes(` ${normalize(name)} `)));
    if (lines.length) return lines.filter(({ unitPaise, quantity }) => amount === undefined || unitPaise * quantity === amount)
      .map(({ name, quantity, unitPaise }) => ({ name: name.toLowerCase(), amount: quantity * unitPaise }));
    if (products.length || amount === undefined || charge.amountPaise !== amount) return [];
    return [{ name: paymentLabelForOrder(charge), amount: charge.amountPaise }];
  });
  const match = transactions[0];
  if (transactions.length === 1) return `I can see a ${formatINR(match.amount)} ${match.name} charge associated with your stay. If you believe it is incorrect, reception will need to review the transaction. I cannot remove the charge without authorization.`;
  if (transactions.length > 1) return 'I found more than one matching charge on your stay. Please review the entries on your room bill with reception.';
  return 'I couldn’t find a matching charge on your stay. You can review the recorded charges on your room bill with reception.';
}
