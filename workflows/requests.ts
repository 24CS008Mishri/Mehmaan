import { hasDeliveryRoute, type DeliveryRoom } from '../ROS2 Simulation/phase4b/routes';

export { configuredRooms as rooms, type DeliveryRoom as Room } from '../ROS2 Simulation/phase4b/routes';
export const isRoom = (value: string): value is DeliveryRoom => hasDeliveryRoute(value);

export const languages = {
  'en-IN': 'English',
  'hi-IN': 'Hindi',
  'gu-IN': 'Gujarati',
  hinglish: 'Hinglish',
} as const;
export type Language = keyof typeof languages;
export const speechLocale = (language: Language) => language === 'hinglish' ? 'hi-IN' : language;

export const catalog = {
  water: /\b(water|paan?ni|jal)\b|पानी|પાણી/iu,
  towel: /\b(towels?|tauliya|toliya)\b|तौलिय|टॉवल|ટુવાલ|ટાવલ/iu,
  soap: /\b(soap|sabun|saabun)\b|साबुन|સાબુ/iu,
  toothbrush: /\b(toothbrush(?:es)?|tooth brush(?:es)?)\b|टूथ\s*ब्रश|ટૂથ\s*બ્રશ/iu,
  blanket: /\b(blankets?|kambal|dhablo|chadar)\b|कंबल|कम्बल|धाबળ|ધાબળ|બ્લેન્કેટ/iu,
  pillow: /\b(pillows?|takiya|oshiku)\b|तकिय|ઓશીક|તકિય/iu,
};
export type Item = keyof typeof catalog;
export const items = Object.keys(catalog) as Item[];

const complaint = /\b(complaint|broken|dirty|leak(?:ing)?|noise|noisy|problem|not working|doesn.t work|smell|refund|billing|manager|kharab|ganda|gandi|shikayat|taklif|nathi|nahi|missing)\b|शिकायत|खराब|गंद|काम नहीं|नहीं आया|लीक|समस्या|बदबू|ફરિયાદ|ખરાબ|ગંદ|તકલીફ|કામ નથી|આવ્યું નથી|સમસ્યા|લીક|દુર્ગંધ/iu;
const question = /\b(what|when|where|which|why|how|can i|do you|price|charge|kya|kab|kahan|ketla|kyare)\b|क्या|कहाँ|कब|कितन|कैसे|ક્યાં|ક્યારે|કેટલ|કેવી રીતે|શું/iu;
const request = /\b(send|bring|deliver|need|want|get|can i have|chahiye|bhej\w*|de\s*do|dena|mokl\w*|joie|joye|aapo|laavo)\b|भेज|चाहिए|ला दो|दे दो|દીજો|મોકલ|જોઈએ|આપો|લાવો/iu;
const negation = /\b(no|without|cancel|mat|nahi)\b|मत भेज|ન મોકલ/iu;

export function interpret(text: string) {
  const normalized = text
    .replace(/[०-९૦-૯]/gu, (digit) => String(digit.charCodeAt(0) - (digit.charCodeAt(0) < 0x0ae6 ? 0x0966 : 0x0ae6)))
    .replace(/\b(\d)\s+(\d)\s+(\d)\s+(\d)\b/gu, '$1$2$3$4');
  const explicitRoom = /(?:\broom\b|कमरा|कमरे|रूम|રૂમ)\s*(?:(?:number|no\.?|नंबर|નંબર)\s*)?#?\s*(\d+)/iu;
  const numbers = [...new Set([
    ...(normalized.match(/\b\d{3,}\b/g) ?? []).filter((number) => number.length > 3 || isRoom(number)),
    ...Array.from(normalized.matchAll(new RegExp(explicitRoom, 'giu')), (match) => match[1]),
  ])];
  const room = numbers.length === 1 && isRoom(numbers[0]) ? numbers[0] : undefined;
  const invalidRoom = numbers.length > 0 && !room;
  const matched = items.filter((item) => catalog[item].test(normalized));
  const isComplaint = complaint.test(normalized) || negation.test(normalized);
  const delivery = matched.length > 0 && !isComplaint && (request.test(normalized) || !question.test(normalized) && normalized.trim().split(/\s+/u).length <= 5);
  const isNumberOnly = /^\s*\d+[.!।]?\s*$/u.test(normalized);
  const isRoomOnly = Boolean(room && (isNumberOnly || new RegExp('^\\s*' + explicitRoom.source + '[.!।]?\\s*$', 'iu').test(normalized)));
  return { room, invalidRoom, isComplaint, items: delivery ? matched : [], isNumberOnly, isRoomOnly };
}
