import { menu } from '../../workflows/guest-data/room-service-menu';
import { rooms as availableRooms } from '../../workflows/guest-data/property-guide';
import { hasServiceFault } from './escalation-phrases';

export type Intent =
  | 'order' | 'cancel' | 'change_room' | 'status' | 'hotel_info'
  | 'complaint' | 'staff_delivered' | 'staff_pending' | 'staff_stock' | 'unknown';

export interface ParsedRequest {
  intent: Intent;
  room: string;
  items: { id: string; qty: number }[];
  urgency: 'normal' | 'high';
  language: 'english' | 'hindi' | 'hinglish' | 'gujarati' | 'unknown';
  confidence: number;
}

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[०-९૦-૯]/gu, (digit) => String(digit.charCodeAt(0) - (digit < '૦' ? 0x0966 : 0x0ae6)))
    .replace(/['’\u200c\u200d]/gu, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

const numberWords = new Map([
  ['zero oh shunya शून्य ज़ीरो શૂન્ય', 0],
  ['one ek एक એક', 1],
  ['two do be दो બે', 2],
  ['three teen tin tran तीन ત્રણ', 3],
  ['four char chaar चार ચાર', 4],
  ['five paanch panch પાંચ पाँच पांच', 5],
  ['six che chhe chhah छह छः છ', 6],
  ['seven saat सात સાત', 7],
  ['eight aath आठ આઠ', 8],
  ['nine nau nav नौ નવ', 9],
  ['ten das दस દસ', 10],
  ['eleven gyarah ग्यारह અગિયાર', 11],
  ['twelve barah baarah baar बारह બાર', 12],
  ['thirteen terah तेरह તેર', 13],
  ['fourteen chaudah चौदह ચૌદ', 14],
  ['fifteen pandrah पंद्रह પંદર', 15],
  ['sixteen solah सोलह સોળ', 16],
  ['seventeen satrah सत्रह સત્તર', 17],
  ['eighteen atharah अठारह અઢાર', 18],
  ['nineteen unnis उन्नीस ઓગણીસ', 19],
  ['twenty bees vees बीस વીસ', 20],
  ['thirty tees tris तीस ત્રીસ', 30],
].flatMap(([words, value]) => String(words).split(' ').map((word) => [normalize(word), Number(value)] as const)));

function number(token: string | undefined): number | undefined {
  if (!token) return undefined;
  return /^\d{1,4}$/u.test(token) ? Number(token) : numberWords.get(token);
}

const hundred = /^(?:hundred|sau|so|सौ|સો)$/u;
const thousand = /^(?:thousand|hazaar|hazar|हज़ार|हजार|હજાર)$/u;
const conjunction = /^(?:and|aur|और|ane|અને)$/u;
const roomLabel = /^(?:room|कमरा|कमरे|रूम|રૂમ)$/u;
const numberLabel = /^(?:number|no|नंबर|નંબર)$/u;

interface RoomMatch {
  start: number;
  end: number;
  value: string;
}

function roomAt(tokens: string[], start: number): RoomMatch | undefined {
  const explicit = roomLabel.test(tokens[start - 1]) ||
    (numberLabel.test(tokens[start - 1]) && roomLabel.test(tokens[start - 2]));
  if (explicit && /^\d{5,}$/u.test(tokens[start])) {
    return { start, end: start + 1, value: tokens[start] };
  }
  const first = number(tokens[start]);
  if (first === undefined) return undefined;
  if (/^\d{3,4}$/u.test(tokens[start])) {
    return { start, end: start + 1, value: tokens[start] };
  }

  const scale = tokens[start + 1];
  if (hundred.test(scale) || thousand.test(scale)) {
    const multiplier = hundred.test(scale) ? 100 : 1000;
    let value = first * multiplier;
    let end = start + 2;
    let suffixAt = end + Number(conjunction.test(tokens[end]));
    const hundreds = number(tokens[suffixAt]);
    if (multiplier === 1000 && hundreds !== undefined && hundreds < 10 && hundred.test(tokens[suffixAt + 1])) {
      value += hundreds * 100;
      end = suffixAt + 2;
      suffixAt = end + Number(conjunction.test(tokens[end]));
    }
    const suffix = number(tokens[suffixAt]);
    if (suffix !== undefined && suffix < 100) {
      value += suffix;
      end = suffixAt + 1;
      const units = number(tokens[end]);
      if (suffix >= 20 && suffix % 10 === 0 && units !== undefined && units > 0 && units < 10) {
        value += units;
        end++;
      }
    }
    if (value >= 100 && value <= 9999) return { start, end, value: String(value) };
    return undefined;
  }

  if (first < 1 || first > 99) return undefined;
  let value = String(first);
  let end = start + 1;
  while (end < tokens.length && value.length < 4) {
    const next = number(tokens[end]);
    if (next === undefined || next > 9) break;
    value += next;
    end++;
  }
  if (value.length >= 3) return { start, end, value };

  // Paired room numbers such as "twenty thirteen".
  const second = number(tokens[start + 1]);
  if (first >= 10 && second !== undefined && second >= 10 && second <= 99) {
    return { start, end: start + 2, value: String(first * 100 + second) };
  }
  if (explicit && /^\d+$/u.test(tokens[start])) return { start, end: start + 1, value: tokens[start] };
}

const supplementalAliases: Record<string, readonly string[]> = {
  chai: ['ચા'],
  coffee: ['કોફી'],
  'water-bottle': ['water', 'pani', 'પાણી', 'पानी'],
  'extra-blanket': ['blanket', 'kambal', 'dhablo', 'कंबल', 'ધાબળો'],
  pillow: ['oshiku', 'ઓશીકું'],
  towel: ['tuval', 'ટુવાલ', 'टॉवल'],
  toothbrush: ['tooth brush', 'टूथब्रश', 'ટૂથબ્રશ'],
  soap: ['soap', 'sabu', 'साबुन', 'સાબુ'],
  'lime-soda': ['lime soda'],
  samosa: ['સમોસા'],
  dhokla: ['ઢોકળા'],
  'masala-dosa': ['dosa', 'डोसा', 'ઢોસો'],
  'aloo-paratha': ['paratha'],
};

const aliases = menu.flatMap((item) =>
  [...new Set([item.englishName, item.hindiName, ...item.aliases, ...(supplementalAliases[item.id] ?? [])].map(normalize))]
    .map((name) => ({ id: item.id, name, size: name.split(' ').length })),
);
const aliasSizes = [...new Set(aliases.map((alias) => alias.size))].sort((a, b) => b - a);

function editDistance(left: string, right: string): number {
  let row = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i++) {
    const previous = row;
    row = [i];
    for (let j = 1; j <= right.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(left[i - 1] !== right[j - 1]));
    }
  }
  return row[right.length];
}

function itemAt(tokens: string[], start: number, allowFuzzy: boolean) {
  let nearest: { id: string; size: number; distance: number } | undefined;
  let tied = false;
  for (const size of aliasSizes) {
    const phrase = tokens.slice(start, start + size);
    if (phrase.length !== size || phrase.includes('')) continue;
    const name = phrase.join(' ');
    const singular = name.replace(/([a-z]{3,})s$/u, '$1').replace(/(toothbrush|sandwich)es$/u, '$1');
    for (const alias of aliases) {
      if (alias.size !== size) continue;
      if (alias.name === name || alias.name === singular) return { id: alias.id, size, distance: 0 };
      if (!allowFuzzy || name.length < 4 || !/^[a-z ]+$/u.test(name) || !/^[a-z ]+$/u.test(alias.name)) continue;
      const limit = name.length >= 9 && alias.name.length >= 9 ? 2 : 1;
      if (Math.abs(alias.name.length - name.length) > limit) continue;
      const distance = editDistance(name, alias.name);
      if (distance > limit) continue;
      if (!nearest || size > nearest.size || (size === nearest.size && distance < nearest.distance)) {
        nearest = { id: alias.id, size, distance };
        tied = false;
      } else if (size === nearest.size && distance === nearest.distance && alias.id !== nearest.id) {
        tied = true;
      }
    }
  }
  return tied ? undefined : nearest;
}

const rules = {
  change_room: /\b(?:change|switch|move|transfer)\b.*\broom\b|(?:\broom\b|कमरा|कमरे|રૂમ).*(?:badal|badlo|बदल|બદલ|change)/u,
  cancel: /\b(?:cancel|cancle|radd|rad karo|mat bhej|dont send|nahi chahiye|nathi joitu)\b|कैंसल|कैंसिल|रद्द|मत भेज|ન મોકલ|કેન્સલ/u,
  complaint: /\b(?:complaint|broken|dirty|noisy|leak\w*|not working|doesnt work|kharab|gand[ai]|shikayat|taklif|chaltu nathi|badbu)\b|शिकायत|खराब|गंद|काम नहीं|नहीं आया|बदबू|ફરિયાદ|ખરાબ|ગંદ|તકલીફ|કામ નથી/u,
  staff_stock: /\b(?:stock|inventory|stocktake|kitna bacha|ketlu bachu)\b|स्टॉक|भंडार|સ્ટોક/u,
  staff_pending: /\b(?:pending|outstanding|open orders|baaki orders)\b|लंबित|बाकी ऑर्डर|બાકી ઓર્ડર/u,
  status: /\b(?:status|track|where is my order|where is the robot|order kahan|kitni der|order kya hua|order kyare|kyare aavshe|has .+ arrived|(?:when|did|has|is|was)\b.*\b(?:order|delivery|delivered|arrive\w*))\b|कहाँ है|कहां है|कब आएगा|पहुँचा क्या|ક્યાં છે|ક્યારે આવશે/u,
  staff_delivered: /\b(?:delivered|handed over|delivery complete|pahunch gaya|pahunch gayi|mil gaya|pahochi gayu|pahonchi gayu)\b|(?:pahunch|पहुँच|पहुंच)\s+(?:गया|गई)|डिलीवरी हो गई|પહોંચી ગયું/u,
  hotel_info: /\b(?:check ?(?:in|out)|wifi|wi fi|password|breakfast|parking|laundry|facilities|amenities|temple|mandir|restaurants?|auto(?: rickshaw)?|rickshaw|luggage)\b|चेक\s*(?:इन|आउट)|वाई\s*फाई|पासवर्ड|नाश्ता|मंदिर|पार्किंग|सुविधा|रिक्शा|रेस्तरां|ચેક\s*(?:ઇન|આઉટ)|વાઈ\s*ફાઈ|પાસવર્ડ|મંદિર|રિક્શા|રિક્ષા|નાસ્તો|સુવિધા|રેસ્ટોર/u,
  order: /\b(?:send|bring|order|deliver|need|want|can i have|chahiye|bhej\w*|de do|dena|mokl\w*|aapo|apjo|joie|joye|joitu|lavjo|laavo)\b|भेज|चाहिए|दे दो|दीजिए|ला दो|મોકલ|આપો|આપજો|જોઈએ|લાવો/u,
};

function languageOf(original: string, text: string): ParsedRequest['language'] {
  if (/\p{Script=Gujarati}/u.test(original) || /\b(?:mokl\w*|joie|joye|joitu|aapo|apjo|lavjo|laavo|ketl\w*|su|shu|nathi|ane|oshiku|dhablo|pahochi|pahonchi|aavshe)\b/u.test(text)) return 'gujarati';
  if (/\p{Script=Devanagari}/u.test(original)) {
    return /\b(?:pahunch|bhej\w*|mein|mera|mere|mujhe|kya|aur|ka|hai)\b/u.test(text) ? 'hinglish' : 'hindi';
  }
  if (/\b(?:chai|cutting|paani|pani|kambal|takiya|tauliya|mein|mujhe|meri|mera|bhej\w*|chahiye|dena|kitne|baje|hai|hain|aur|kya|kah[ae]n|ab|ka|kharab|gaya|gayi|radd|jaldi|turant|de do)\b/u.test(text)) return 'hinglish';
  if (/\bchhe\b/u.test(text)) return 'gujarati';
  return /[a-z]/u.test(text) ? 'english' : 'unknown';
}

export function interpretUtterance(text: string): { request: ParsedRequest; mentionedRooms: string[]; isRoomOnly: boolean } {
  const normalized = normalize(text);
  const tokens = normalized ? normalized.split(' ') : [];
  const language = languageOf(text, normalized);
  const urgency = /\b(?:urgent(?:ly)?|asap|emergency|immediately|jaldi|turant|tatkal)\b|जल्दी|तुरंत|तत्काल|તરત|જલ્દી/u.test(normalized) ? 'high' : 'normal';
  let intent: Intent = hasServiceFault(normalized) ? 'complaint' : 'unknown';
  const priority = ['complaint', 'change_room', 'cancel', 'staff_stock', 'staff_pending', 'status', 'staff_delivered', 'hotel_info'] as const;
  for (const candidate of priority) {
    if (intent !== 'unknown') break;
    if (!rules[candidate].test(normalized)) continue;
    intent = candidate;
    break;
  }

  const rooms: RoomMatch[] = [];
  const words = [...tokens];
  for (let index = 0; index < tokens.length; index++) {
    const match = roomAt(tokens, index);
    if (!match) continue;
    rooms.push(match);
    words.fill('', match.start, match.end);
    if (roomLabel.test(tokens[match.start - 1])) words[match.start - 1] = '';
    else if (numberLabel.test(tokens[match.start - 1]) && roomLabel.test(tokens[match.start - 2])) {
      words.fill('', match.start - 2, match.start);
    }
    index = match.end - 1;
  }
  const requestedRoom = (intent === 'change_room' ? rooms[rooms.length - 1] : rooms[0])?.value;
  const room = availableRooms.find((available) => available === requestedRoom) ?? '';

  const quantities = new Map<string, number>();
  let fuzzy = false;
  const allowFuzzy = rules.order.test(normalized) || intent === 'cancel' || intent === 'staff_stock';
  let itemWords = 0;
  for (let index = 0; index < words.length; index++) {
    if (number(words[index]) !== undefined) continue;
    const match = itemAt(words, index, allowFuzzy);
    if (!match) continue;
    const qty = number(words[index - 1]) ?? 1;
    if (qty > 0) quantities.set(match.id, (quantities.get(match.id) ?? 0) + qty);
    itemWords += match.size + Number(number(words[index - 1]) !== undefined);
    fuzzy ||= match.distance > 0;
    index += match.size - 1;
  }
  const items = Array.from(quantities, ([id, qty]) => ({ id, qty }));
  const unmasked = words.filter((word) => word && word !== 'please' && !conjunction.test(word)).length;
  if (intent === 'unknown' && items.length && (allowFuzzy || itemWords === unmasked)) intent = 'order';
  const confidence = intent === 'unknown' ? 0 : fuzzy ? 0.78 : intent === 'change_room' && !room ? 0.65 : 0.96;
  return {
    request: { intent, room, items: intent === 'unknown' ? [] : items, urgency, language, confidence },
    mentionedRooms: rooms.map(({ value }) => value),
    isRoomOnly: rooms.length === 1 && !words.some(Boolean),
  };
}

export function parseRequest(text: string): ParsedRequest {
  return interpretUtterance(text).request;
}
