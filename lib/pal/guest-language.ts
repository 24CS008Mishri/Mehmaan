import { formatINR, type BillLine } from '../billing';
import type { InventoryItem } from '../inventory';
import { normalize, spokenNumber } from '../voice/parse';
import type { Turn } from './contracts';
import { catalogMentions, orderRequest } from './guest-order';
import { normalizePackageWording } from './operational-products';

export type OrderPaymentPreference = 'room' | 'deferred';

const edge = '[\\p{L}\\p{M}\\p{N}]';
const phrase = (source: string) => new RegExp(`(?<!${edge})(?:${source})(?!${edge})`, 'giu');
const substitutions: [RegExp, string][] = [
  [phrase('(?:पानी की (?:सबसे )?छोटी बोतल(?:ें|ों)?|छोटी पानी की बोतल(?:ें|ों)?|(?:chh?oti|chh?oti wali) (?:paani|pani) (?:ki )?bottles?|(?:paani|pani) ki chh?oti bottles?|પાણીની નાની બોટલ(?:ો)?|નાની પાણીની બોટલ(?:ો)?)'), 'small water bottle'],
  [phrase('पानी की बड़ी बोतल(?:ें|ों)?|बड़ी पानी की बोतल(?:ें|ों)?|(?:badi|badi wali) (?:paani|pani) (?:ki )?bottles?|પાણીની મોટી બોટલ(?:ો)?'), 'large water bottle'],
  [phrase('(?:छोट(?:ी|्या)|लहान) (?:पाण्याच(?:ी|्या) )?बाटल(?:ी|्या)|पाण्याच(?:ी|्या) (?:छोट(?:ी|्या)|लहान) बाटल(?:ी|्या)'), 'small water bottle'],
  [phrase('(?:मोठ(?:ी|्या)) (?:पाण्याच(?:ी|्या) )?बाटल(?:ी|्या)'), 'large water bottle'],
  [phrase('(?:अर्धा|अर्ध्या) लिटर(?:ची|च्या)? (?:पाण्याच(?:ी|्या) )?बाटल(?:ी|्या)|500 मिलीलीटर(?:ची|च्या)? (?:पाण्याच(?:ी|्या) )?बाटल(?:ी|्या)'), '500 ml water bottle'],
  [phrase('कॉफ़ी|कॉफी|काफ़ी|કૉફી|કોફી'), 'coffee'],
  [phrase('मुझे|हमें|मुझको|हमको|मला|आम्हाला|મારે|અમારે|எனக்கு|எங்களுக்கு'), 'I want'],
  [phrase('चाहिए|चाहिये|पाहिजे|हव्यात|हवे|हवी|જોઈએ છે|જોઈએ|joie chhe|வேண்டும்'), 'please'],
  [phrase('भेज (?:दो|दें|दीजिए|देना)|भेजिए|भेजना|bhej(?:\\s+(?:do|dena|dijiye|dijiyega))?|मँगवा (?:दो|दीजिए)|મોકલી (?:આપો|દો)|મોકલો|મોકલજો'), 'send'],
  [phrase('पाठवा|पाठवून द्या|आणून द्या'), 'send'],
  [phrase('और|तथा|आणि|અને|ane|aur|மற்றும்'), 'and'],
  [phrase('रूम का एसी|कमरे का एसी|खोलीचा एसी|રૂમનું એસી|રૂમનો એસી|એસી|एसी|ए सी|ஏசி'), 'room AC'],
  [phrase('भी|પણ'), 'also'],
  [phrase('काम नहीं (?:कर रहा|कर रही|करता|करती)(?: है)?|काम करत नाही|नीट चालत नाही|કામ નથી કરતું|કામ નથી કરતી|ચાલતું નથી|ચાલુ નથી થતું|வேலை செய்யவில்லை|சரியாக இயங்கவில்லை|kaam nahi(?:n)? kar (?:raha|rahi)(?: hai)?|kaam nathi kartu'), 'is not working'],
  [phrase('असल में|वास्तव में|ખરેખર|matlab'), 'actually'],
  [phrase('सिर्फ़|सिर्फ|केवल|માત્ર|ફક્ત|sirf'), 'only'],
  [phrase('नहीं|नही|નહીં|nahi|nahin'), 'no'],
];
const informalCounts: [RegExp, number][] = [
  [phrase('(?:(?:a|one|ek|एक|એક)\\s+)?(?:half(?:\\s+a)?|aadha|adha|आधा|अध(?:ा|ी)|અડધ(?:ો|ી|ું))[-\\s]+(?:dozen|darjan|दर्जन|ડઝન)'), 6],
  [phrase('(?:(?:a|one|ek|एक|એક)\\s+)?(?:dozen|darjan|दर्जन|ડઝન)'), 12],
  [phrase('(?:(?:a|one|ek|एक|એક)\\s+)?(?:pair|jodi|joड़ी|जोड़ी|जोड़ी|જોડી)(?:\\s+of)?'), 2],
];

function orderPayment(text: string): { text: string; preference?: OrderPaymentPreference } {
  const room = /(?:[ ,.;।]+|^)(?:(?:and|but|also|और|અને|aur)\s+)?(?:please\s+)?(?:(?:पैसे|रकम|कीमत|भुगतान|इसे|इसका पैसा|यह रकम)\s+)?(?:(?:रूम|कमरे)(?:\s+के)?\s+(?:बिल|खाते)\s+में\s+(?:जोड़|जोड़|डाल|लगा)\s*(?:देना|दीजिए|दो|दें|दिजिए)?|(?:રૂમના|રૂમના?)(?:\s+બિલમાં)\s+(?:ઉમેરો|ઉમેરી દો)|(?:add|put|charge)\s+(?:it|that|this|the amount|the order|the cost)\s+(?:on|to)\s+(?:my|the)\s+room(?: bill)?|(?:paise|isko|amount)\s+(?:room|kamre)(?:\s+ke)?\s+bill\s+(?:me|mein)\s+(?:jod|jor|add)\s*(?:do|dena|kar do)?)\s*[.।!?]*$/iu;
  const deferred = /(?:[ ,.;।]+|^)(?:(?:and|but|लेकिन|aur|lekin|અને)\s+)?(?:(?:payment|paise|भुगतान|पैसे|ચુકવણી)\s+(?:main\s+|mai\s+|मैं\s+)?(?:baad m(?:e|ein)|बाद में|પછી)\s+(?:kar(?:ungi|unga|enge|unga|ungi)|de(?:dungi|dunga| dungi| dunga)|करूँगी|करूंगी|करूँगा|करूंगा|करेंगे|કરીશ)|(?:i will|i’ll|i'll|we will|we’ll|we'll)\s+pay\s+later|(?:main|mai)\s+baad\s+m(?:e|ein)\s+(?:pay|payment)\s+kar(?:ungi|unga|enge))\s*[.।!?]*$/iu;
  const roomSuffix = room.exec(text);
  const match = roomSuffix ?? deferred.exec(text);
  if (match && match.index > 0) return { text: text.slice(0, match.index).trim(), preference: roomSuffix ? 'room' : 'deferred' };
  return { text };
}

export function normalizeGuestLanguage(source: string, catalog: readonly InventoryItem[]) {
  const payment = orderPayment(source);
  let wording = normalizePackageWording(payment.text);
  let count: number | undefined;
  for (const [pattern, value] of informalCounts) {
    wording = wording.replace(pattern, () => { count = value; return String(value); });
  }
  for (const [pattern, substitution] of substitutions) wording = wording.replace(pattern, substitution);
  if (/வேண்டும்[.।!]*$/u.test(payment.text.trim()) && !/\bi want\b/iu.test(wording) &&
      catalogMentions(wording, catalog).length && !/[?？]/u.test(source)) {
    wording = `I want ${wording}`;
  }
  if (wording !== payment.text && /\band\b|\b(?:1 litre|500 ml) water bottle\b/u.test(wording)) {
    wording = wording.replace(/^(?:તો\s+)?([^.!?।]+?)\s+send[.!?।]*$/iu, 'send $1');
  }
  wording = wording.replace(/(?:[.!?।;,]\s*)?\bno\s*[, ]*actually\b/giu, '. actually')
    .replace(/\b(actually|make it)\s+(\S+)\s+(?:hi\b|ही|જ)(?:\s+send)?/giu, '$1 $2');
  const correction = /^(?:(?:no|actually)[\s,]+)?(?:only|just)\s+(\S+)(?:\s+send)?[.।!?]*$/iu.exec(wording.trim());
  const revised = correction && spokenNumber(normalize(correction[1]));
  if (typeof revised === 'number') wording = `actually ${revised}`;
  // The operational parser accepts leading verbs. Move a trailing translated order verb past its catalog phrase.
  wording = wording.split(/((?<=[.!?।;])\s+|\s+and\s+)/iu).map((clause, index) => {
    if (index % 2) return clause;
    const operand = /^(.+?)\s+send[.।]?$/iu.exec(clause)?.[1];
    return operand && !/\b(?:actually|no|dont|do not)\b/iu.test(operand) && catalogMentions(operand, catalog).length
      ? `send ${operand}` : clause;
  }).join('');
  const recognized = orderRequest(wording, catalog);
  return { wording: payment.preference && !recognized ? source : wording,
    preference: recognized?.kind === 'order' ? payment.preference : undefined, informalCount: count };
}

export function fractionalOrderQuantity(text: string, menu: readonly InventoryItem[]) {
  const match = phrase('dedh|derh|dhai|dhaai|डेढ़|डेढ़|ढाई|દોઢ|અઢી|half(?: a)?|आध[ाी]|અડધ[ુંોી]|[०-९૦-૯0-9]+[.,][०-९૦-૯0-9]+|[½¼¾]').exec(text);
  if (!match || !/\b(?:send|bring|order|deliver|i want|i need|bhej)\b|भेज|चाहिए|જોઈએ|મોકલ/u.test(text.toLowerCase())) return;
  if (/(?:₹|\binr|\brs\.?)\s*$/iu.test(text.slice(0, match.index))) return;
  const suffix = text.slice(match.index + match[0].length).trim();
  const measurement = /^(?:l\b|ml\b|lit(?:re|er)s?\b|kg\b|grams?\b|लीटर|લિટર)(?:\s+(?:of|की|ની))?\s*/iu.exec(suffix)?.[0];
  const product = suffix.slice(measurement?.length ?? 0).replace(/^(?:of\s+|an?\s+)/iu, '');
  if (catalogMentions(product, menu)[0]?.start !== 0) return;
  return measurement ? 'size' : 'count';
}

export function incompleteOrderQuantity(text: string, menu: readonly InventoryItem[]) {
  const words = normalize(text.replace(/\([^)]*(?:noise|inaudible|unclear|crosstalk)[^)]*\)|\[(?:noise|inaudible|unclear|crosstalk)[^\]]*\]|\b(?:background noise|inaudible|crosstalk)\b/giu, ' '));
  const quantity = /^(?:please )?(?:send|bring|order|deliver|i want|i need)(?: (?:me|us))? ([^ ]+)(?: (?:items?|units?|bottles?|servings?|cups?))?$/u.exec(words)?.[1];
  const count = spokenNumber(quantity);
  return count && !catalogMentions(words, menu).length ? count : undefined;
}

export function competingOrderTranscripts(primary: string, alternative: string, catalog: readonly InventoryItem[]) {
  const extract = (transcript: string) => {
    const input = normalizeGuestLanguage(transcript, catalog);
    const request = orderRequest(input.wording, catalog);
    if (request?.kind !== 'order' || request.incomplete || request.lines.some(({ ids }) => ids.length !== 1)) return;
    return JSON.stringify([request.lines.map(({ ids, quantity }) => `${ids[0]}:${quantity}`).sort(), input.preference]);
  };
  const first = extract(primary);
  const second = extract(alternative);
  return Boolean(first && second && first !== second);
}

export function describeCount(count: number) {
  return ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'][count] ?? String(count);
}

export function guestRepeat(text: string) {
  const words = normalize(text);
  if (/\b(?:total|how much (?:was|is) (?:that|it|the order)|price again)\b|कुल कितना|टोटल|કુલ કેટલ/u.test(words) &&
      /\b(?:what|how much|repeat|tell me|again)\b|कितना|बताओ|बताइ|કેટલ|ફરી/u.test(words)) return 'quote';
  if (/^(?:(?:sorry|please|excuse me) )?(?:repeat(?: that| it| the last reply)?|(?:can you |could you )?say (?:that|it) again|what did you (?:just )?say|i (?:didnt|couldnt) hear(?: you| that)?|fir se (?:bolo|boliye|kaho)|फिर से (?:कहिए|बताइए|बोलिए)|ફરીથી (?:કહો|બોલો))(?: please)?$/u.test(words)) return 'reply';
}

export function guestHesitates(text: string) {
  const words = normalize(text);
  return /\b(?:let me (?:ask|check|think|decide|find out)|give me (?:a|one) (?:moment|minute|second)|i need (?:a moment|to think)|(?:actually|just) (?:wait|hold on)|(?:abhi|thoda) (?:ruko|ruk jao)|ek minute)\b|ज़रा रुक|सोचने दो|એક મિનિટ|જરા રોકા/u.test(words) &&
    !/\b(?:go ahead|ive decided|i have decided|on second thought|send it now|confirm it now)\b/u.test(words);
}

const counts = {
  'hi-IN': ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'ग्यारह', 'बारह'],
  'gu-IN': ['શૂન્ય', 'એક', 'બે', 'ત્રણ', 'ચાર', 'પાંચ', 'છ', 'સાત', 'આઠ', 'નવ', 'દસ', 'અગિયાર', 'બાર'],
  'hi-IN-x-hinglish': ['Zero', 'Ek', 'Do', 'Teen', 'Chaar', 'Paanch', 'Chhe', 'Saat', 'Aath', 'Nau', 'Das', 'Gyarah', 'Barah'],
  'mr-IN': ['शून्य', 'एक', 'दोन', 'तीन', 'चार', 'पाच'],
  'ta-IN': ['பூஜ்யம்', 'ஒரு', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐந்து'],
};
type LocalOrderLocale = keyof typeof counts;
export function localizedOrderProposal(lines: readonly BillLine[], catalog: readonly InventoryItem[], locale: Turn['locale'],
  preference?: OrderPaymentPreference, serviceIssue?: string) {
  const maintenance = Boolean(serviceIssue);
  if (!(locale in counts) || (!preference && !maintenance && (locale === 'hi-IN-x-hinglish' || locale === 'gu-IN'))) return;
  const language = locale as LocalOrderLocale;
  const items = lines.map(({ itemId, name, quantity }) => {
    const item = catalog.find(({ id }) => id === itemId);
    const count = counts[language][quantity] ?? String(quantity);
    const size = item?.volumeMl ? `${item.volumeMl} ml ` : '';
    const label = language === 'gu-IN' ? (item?.volumeMl ? 'પાણીની બોટલ' : ({ tea: 'ચા', chai: 'ચા', coffee: 'કોફી' })[itemId] ?? name) :
      language === 'hi-IN' ? (item?.volumeMl ? quantity === 1 ? 'पानी की बोतल' : 'पानी की बोतलों' : itemId === 'tea' ? name : item?.hindiName ?? name) :
        language === 'mr-IN' ? (item?.volumeMl ? 'पाण्याच्या बाटल्या' : name) : language === 'ta-IN' ? (item?.volumeMl ? 'தண்ணீர் பாட்டில்' : name) :
        item?.volumeMl ? 'water bottle' : name.toLowerCase();
    return `${count} ${size}${label}`;
  }).join(({ 'gu-IN': ' અને ', 'hi-IN': ' और ', 'mr-IN': ' आणि ', 'ta-IN': ' மற்றும் ', 'hi-IN-x-hinglish': ' aur ' })[language]);
  const total = formatINR(lines.reduce((sum, line) => sum + line.quantity * line.unitPaise, 0));
  if (language === 'hi-IN') return `${items} की कीमत ${total} है। ${maintenance ? 'सर्विस रिक्वेस्ट भी बना सकती हूँ। ' : ''}${preference === 'room'
    ? 'क्या मैं ऑर्डर कन्फर्म कर दूँ और इसे आपके रूम बिल में जोड़ दूँ?' : preference === 'deferred'
      ? 'आप बाद में भुगतान कर सकते हैं। क्या मैं ऑर्डर कन्फर्म कर दूँ?' : maintenance ? 'क्या मैं दोनों कन्फर्म कर दूँ?' : 'क्या मैं ऑर्डर कन्फर्म कर दूँ?'}`;
  if (language === 'gu-IN') return `${items}ની કિંમત ${total} છે. ${maintenance ? `${serviceIssue === 'air-conditioning' ? 'એસી માટે પણ' : 'રૂમની સમસ્યા માટે પણ'} સર્વિસ રિક્વેસ્ટ બનાવી શકું છું. ` : ''}${preference === 'room'
    ? 'ઓર્ડર કન્ફર્મ કરીને રકમ રૂમના બિલમાં ઉમેરું?' : preference === 'deferred' ? 'તમે પછી ચૂકવી શકો છો. ઓર્ડર કન્ફર્મ કરું?' : maintenance ? 'શું બંને કન્ફર્મ કરું?' : 'ઓર્ડર કન્ફર્મ કરું?'}`;
  if (language === 'mr-IN') return `${items} यांची किंमत ${total} आहे. ऑर्डरची पुष्टी करू का?`;
  if (language === 'ta-IN') return `${items} மொத்தம் ${total}. ஆர்டரை உறுதி செய்யவா?`;
  return `${items} ${total} ki hai. ${maintenance ? 'Service request bhi bana sakti hoon. ' : ''}${preference === 'room'
    ? 'Order confirm karke room bill mein add kar doon?' : preference === 'deferred' ? 'Aap payment baad mein kar sakte hain. Order confirm kar doon?' : 'Dono confirm kar doon?'}`;
}
