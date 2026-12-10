import { formatINR, type Charge, type PaymentAttempt } from '../billing';
import { parsePrice, type InventoryItem } from '../inventory';
import { normalize } from '../voice/parse';
import { catalogMentions } from './guest-order';
import { pausePayment, paymentOption, resumePayment, spokenPayment } from './payment-speech';
import type { GuestPaymentMethod } from './contracts';

export type PaymentOptions = {
  choices: { orderId: string; amountPaise: number }[];
  method?: GuestPaymentMethod;
  detailed?: boolean;
  expiresAt: number;
};

export type GuestPaymentCommand = { kind: 'method'; method: GuestPaymentMethod; target: string; detailed: boolean } |
  { kind: 'resume'; target: string; detailed: boolean } | { kind: 'pause'; detailed: boolean } |
  { kind: 'cash-claim'; amountPaise?: number };

const currency = /(?:₹\s*|\b(?:inr|rs\.?)[ \t]*)(\d+(?:,\d{2,3})*(?:\.\d{1,2})?)|\b(\d+(?:,\d{2,3})*(?:\.\d{1,2})?)\s+rupees?\b/giu;
const cashTerms = /\b(?:cash|downstairs|reception(?:ist)?|front desk|hotel desk)\b|नकद|રોકડ/u;
const pastPayment = /\b(?:already (?:paid|gave|handed|settled)|(?:paid|gave|handed|settled) .*\b(?:already|downstairs|reception(?:ist)?|front desk)|i (?:paid|gave|handed)|we (?:paid|gave|handed)|cash (?:was )?(?:given|paid)|(?:received|recorded) (?:my|our|the) cash)\b/u;
const pause = /\b(?:(?:ill|i will|well|we will|i can|can i|lets) (?:pay|settle(?: it)?) (?:later|another time)|pay (?:for it )?(?:later|another time)|(?:upi|qr(?: code)?|payment app) (?:isnt|is not|not|stopped) working|(?:upi|payment)(?: keeps)? fail(?:ed|ing|s)|(?:pay|payment) not right now)\b/u;

export const withoutPaymentAmounts = (text: string) => text.replace(currency, ' ');

export function statedAmount(text: string) {
  const matches = [...new Set([...text.matchAll(currency)].map((match) => parsePrice((match[1] ?? match[2]).replaceAll(',', ''))))];
  return matches.length === 1 ? matches[0] : undefined;
}

export function readGuestPayment(text: string): GuestPaymentCommand | undefined {
  const words = normalize(text);
  if (cashTerms.test(words) && pastPayment.test(words)) return { kind: 'cash-claim', amountPaise: statedAmount(text) };
  if (pausePayment.test(words)) return { kind: 'pause', detailed: false };
  // If a separate clause tells us which working method to use, prefer that explicit instruction.
  const clauses = text.split(/(?<=[!?;])\s+|(?<!\d)\.(?!\d)\s+|\s+but\s+/iu);
  if (/\b(?:if|unless|only when)\b/u.test(words) || /\b(?:did i|did we|have i|have we) (?:already )?(?:paid|pay|settle)\b/u.test(words)) return;
  if (/\b(?:finish|resume|continue) (?:with )?(?:(?:my|the|that) )?(?:paying|payment|settling up)\b/u.test(words) && !/\b(?:dont|do not|not now)\b/u.test(words)) {
    return { kind: 'resume', target: text, detailed: !resumePayment.test(words) };
  }
  if (resumePayment.test(words)) return { kind: 'resume', target: text, detailed: false };
  for (const clause of [...clauses].reverse()) {
    const cleaned = normalize(clause).replace(/^(?:just|please|okay|yes|no)\s+/u, '');
    if (/\b(?:dont|do not|never|not going to|cant|cannot)\b/u.test(cleaned) || pause.test(cleaned)) continue;
    const basic = spokenPayment(clause);
    const room = /^(?:(?:id like to|i would like to|i want to|ill|i will|could you|can you|would you|please) )?(?:(?:put|add|charge|bill) (?:.+? )?(?:on|to) (?:my|our|the) (?:room(?: bill)?|bill)|(?:settle|pay)(?: (?:it|that|this|the bill|the order|.+?))? (?:at|on) check ?out)(?: please)?$/u.test(cleaned);
    const online = /^(?:(?:id like to|i would like to|i want to|ill|i will|lets|can i|could i|please) )?(?:pay|settle)(?: (?:for )?.+?)? (?:online|(?:by|via|with) (?:upi|qr(?: code)?))(?: please)?$/u.test(cleaned);
    const cash = /^(?:(?:i want to|id like to|ill|i will|please|can i) )?(?:pay(?: (?:for )?.+?)? (?:in|by|with) cash(?: at (?:the )?reception)?|pay(?: for (?:it|that|this order))? cash at (?:the )?reception|cash at (?:the )?reception|cash)(?: please)?$/u.test(cleaned);
    const method = basic ?? (room ? 'room' : online ? 'online' : cash ? 'cash' : undefined);
    if (method) return { kind: 'method', method, target: clause, detailed: !basic };
  }
  if (pause.test(words) && !/\b(?:arriv\w*|deliver\w*)\s+later\b/u.test(words)) return { kind: 'pause', detailed: true };
}

// A payment instruction attached to confirmation may only target the pending order as a whole.
export function roomBillConfirmation(text: string, approves: (clause: string) => boolean) {
  const words = normalize(text);
  const split = /^(.*?)\s+(?:and|then)\s+(.+)$/u.exec(words);
  if (!split || !approves(split[1])) return false;
  const payment = split[2].replace(/\b(?:the|my|our|this|that) (?:room service order|food and (?:the )?drinks?|food|drinks?)\b/u, 'it');
  if (!/^(?:(?:please|also|could you|can you|would you) )*(?:(?:add|put|charge|bill)(?: (?:it|this|that|(?:my|our|the|this|that) order))? (?:on|to) (?:my|our|the) (?:room(?: bill)?|bill)|(?:ill |i will )?(?:pay|settle)(?: (?:it|this|that|the order))? (?:at|on) check ?out)(?: please)?$/u.test(payment)) return false;
  return readGuestPayment(payment)?.kind === 'method';
}

export function paymentLabelForOrder(charge: Charge) {
  return new Intl.ListFormat('en-IN').format(charge.lines.map(({ name, quantity }) => {
    const label = name.toLowerCase();
    if (quantity === 1) return label;
    const size = /^(.* bottle)\s+\d+(?:\.\d+)?\s*(?:ml|l)$/iu.exec(label);
    if (size) return `${size[1]}s`;
    return /(?:ch|sh|x|s)$/u.test(label) ? `${label}es` : `${label}s`;
  })) || 'order';
}

export function paymentReference(text: string, orderIds: string[], charges: readonly Charge[], menu: readonly InventoryItem[]) {
  const short = /\border (?:number |ref )?([a-f0-9]{8,})\b/iu.exec(text)?.[1];
  const refs = short ? [...orderIds, short] : orderIds;
  if (refs.length) return { named: true, matches: charges.filter(({ orderId }) => refs.some((ref) => orderId.toLowerCase().startsWith(ref.toLowerCase()))) };
  const products = catalogMentions(withoutPaymentAmounts(text), menu);
  const amount = statedAmount(text);
  const words = normalize(text);
  const otherNamed = /\b(?:for|put|charge|add|bill) ([\p{L}][\p{L} ]{1,60}?)\s+(?:online\b|(?:on|to) (?:my|our|the) (?:room|bill)\b|(?:in|by|with) cash\b|order$)/u.exec(words)?.[1];
  const target = otherNamed?.trim();
  const hasUnknownName = Boolean(target && !/^(?:it|this|that|everything|all of (?:it|this|that)|(?:this|that|the|my|our)(?: order)?|order)$/u.test(target));
  if (!products.length && amount === undefined && !hasUnknownName) return { named: false, matches: [] };
  const normalized = normalize(withoutPaymentAmounts(text));
  const matches = charges.filter((charge) => (amount === undefined || charge.amountPaise === amount) &&
    (products.length ? products.every(({ ids, quantity, explicitQuantity }) => charge.lines.some((line) => ids.includes(line.itemId) &&
      (!explicitQuantity || line.quantity === quantity))) : !hasUnknownName || charge.lines.some(({ name }) =>
        ` ${normalized} `.includes(` ${normalize(name)} `))));
  return { named: true, matches };
}

export function paymentSelection(text: string, options: PaymentOptions, charges: readonly Charge[], menu: readonly InventoryItem[], refs: string[]) {
  const shown = charges.filter(({ orderId }) => options.choices.some((choice) => choice.orderId === orderId));
  const ordinal = statedAmount(text) === undefined ? paymentOption(text) : undefined;
  if (ordinal !== undefined) return { choice: options.choices[ordinal - 1], recognized: true };
  const words = normalize(text);
  const nominal = /^(?:(?:the|my|that|this|option) )?[\p{L}\p{N}][\p{L}\p{N} ]{0,66}$/u.test(words) &&
    !/\b(?:no|not|never|send|bring|how|what|is|are|do|cancel|change|remove|track|add|please give|price|cost|where)\b/u.test(words);
  if (!nominal && !refs.length) return { recognized: false };
  const reference = paymentReference(text, refs, shown, menu);
  const chosen = reference.matches.length === 1 ? options.choices.find(({ orderId }) => orderId === reference.matches[0].orderId) : undefined;
  return { choice: chosen, recognized: reference.named };
}

export function cashClaimReply(attempts: readonly PaymentAttempt[], amountPaise: number | undefined, balancePaise: number) {
  const matches = attempts.filter((attempt) => attempt.method === 'cash' && (amountPaise === undefined || attempt.amountPaise === amountPaise));
  const pending = matches.filter(({ status }) => status === 'pending');
  const paid = matches.filter(({ status, confirmedBy }) => status === 'paid' && Boolean(confirmedBy));
  if (paid.length === 1 && !pending.length) {
    return `Reception confirmed a cash payment of ${formatINR(paid[0].amountPaise)}. Your recorded outstanding room balance is ${formatINR(balancePaise)}.`;
  }
  if (pending.length) return `Your cash payment request is awaiting reception confirmation. Your recorded outstanding room balance is ${formatINR(balancePaise)}.`;
  if (paid.length > 1) return `I found ${paid.length} cash receipts confirmed by reception. Your recorded outstanding room balance is ${formatINR(balancePaise)}.`;
  return 'I can check your payment records, but I cannot mark a cash payment as received until reception confirms it. Your outstanding balance will update once the payment is verified.';
}
