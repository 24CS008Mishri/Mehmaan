import type { InventoryItem } from '../inventory';
import { normalize, spokenNumber } from '../voice/parse';
import { competingOrderTranscripts, normalizeGuestLanguage } from './guest-language';
import { orderRequest } from './guest-order';
import { readGuestPayment } from './guest-payment';

const nativeCounts: Record<string, number> = {
  ஒன்று: 1, ஒரு: 1, இரண்டு: 2, இரு: 2, மூன்று: 3, நான்கு: 4, ஐந்து: 5,
  এক: 1, দুই: 2, দুটো: 2, তিন: 3, চার: 4, পাঁচ: 5,
  ఒకటి: 1, ఒక: 1, రెండు: 2, మూడు: 3, నాలుగు: 4, ఐదు: 5,
  ಒಂದು: 1, ಎರಡು: 2, ಮೂರು: 3, ನಾಲ್ಕು: 4, ಐದು: 5,
};
const negation = /\b(?:no|not|never|dont|without|nahi|nahin|nathi)\b|नहीं|बिना|નથી|નહીં|વગર|வேண்டாம்|இல்லை|ছাড়া|ಬೇಡ|వద్దు/u;

function values(text: string) {
  const tokens = normalize(text).split(' ');
  return tokens.flatMap((token, index) => {
    if (token === 'do' && /^(?:not|you|we|i|it)$/u.test(tokens[index + 1] ?? '')) return [];
    const value = toIndicNumber(token) ?? spokenNumber(token) ?? nativeCounts[token];
    return value === undefined ? [] : [value];
  }).sort((a, b) => a - b);
}

function toIndicNumber(word: string) {
  if (!/^\p{Nd}+$/u.test(word) || word.length > 12) return;
  const bases = [0x30, 0x660, 0x6f0, 0x966, 0x9e6, 0xae6, 0xbe6, 0xc66, 0xce6, 0xd66];
  const digits = [...word].map((digit) => {
    const point = digit.codePointAt(0)!;
    const zero = bases.find((base) => point >= base && point <= base + 9);
    return zero === undefined ? 10 : point - zero;
  });
  if (digits.every((digit) => digit < 10)) return Number(digits.join(''));
}

export function translationConflict(source: string, translated: string, catalog: readonly InventoryItem[]) {
  const original = normalizeGuestLanguage(source, catalog);
  const candidate = normalizeGuestLanguage(translated, catalog);
  const proposed = orderRequest(candidate.wording, catalog);
  const originalOrder = orderRequest(original.wording, catalog);
  const payment = readGuestPayment(translated);
  if (proposed?.kind !== 'order' && originalOrder?.kind !== 'order' && payment?.kind !== 'method') return false;
  if (negation.test(normalize(source)) !== negation.test(normalize(translated))) return true;
  // A translation can suggest wording, but it cannot authorize discarding
  // part of a source request the local catalog parser could not resolve.
  if (originalOrder?.kind === 'order' && originalOrder.incomplete &&
      proposed?.kind === 'order' && !proposed.incomplete) return true;
  if (competingOrderTranscripts(source, translated, catalog)) return true;
  const signature = (order: typeof originalOrder) => order?.kind === 'order' && !order.incomplete &&
    order.lines.every(line => line.ids.length === 1) ? JSON.stringify(order.lines.map(line =>
      JSON.stringify([line.ids[0], line.quantity, line.note ?? ''])).sort()) : undefined;
  const originalItems = signature(originalOrder);
  if (originalItems && originalItems === signature(proposed) && original.preference === candidate.preference &&
      payment?.kind !== 'method') return false;
  const before = values(original.wording);
  const after = values(candidate.wording);
  if (!before.length && proposed?.kind === 'order' && proposed.lines.some(({ quantity }) => quantity > 1)) return true;
  return before.length > 0 && (before.length !== after.length || before.some((value, index) => value !== after[index]));
}
