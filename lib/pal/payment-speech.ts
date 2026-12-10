import { normalize, spokenNumber } from '../voice/parse';

export function isRoomBillOptionLabel(text: string) {
  return !/[?？]/u.test(text) &&
    /^(?:room bill|कमरे का बिल|कमरे के बिल में|रूम बिल|रूम बिल में|રૂમનું બિલ|રૂમના બિલમાં|રૂમ બિલમાં|खोलीचे बिल|खोलीच्या बिलात|அறைக் கட்டணம்|அறைக் கட்டணத்தில்)$/u
    .test(normalize(text).replace(/^(?:please|yes|okay) | please$/gu, ''));
}

export function spokenPayment(text: string) {
  const words = normalize(text).replace(/^(?:please |(?:could|can|would) you (?:please )?|(?:id like to|i would like to|i want to|ill|i will) )/u, '');
  if (/[?？]/u.test(text) && isRoomBillOptionLabel(words)) return;
  const online = /^(?:(?:pay|use) )?(?:online|upi|qr|qr code|(?:by|via|with) upi)(?: se| please| payment)?$|^pay now(?: please)?$|^(?:ऑनलाइन|यूपीआई|क्यूआर|ઓનલાઇન|યુપીઆઈ|ક્યૂઆર)(?: से|થી)?$/u.test(words);
  const room = /^(?:room bill|pay at checkout|bill (?:it|that) to my room|(?:add|charge|put) (?:(?:it|this|that|the order|this order|that order) )?(?:to|on) (?:(?:my|the) bill|(?:my |the )?room(?: bill)?))(?: please)?$/u.test(words) ||
    /^(?:कमरे के बिल में|रूम बिल में|રૂમના બિલમાં|રૂમ બિલમાં)(?: जोड़(?: दो| दें)?| ઉમેરો| ઉમેરી દો)?$/u.test(words);
  if (online && !room) return 'online';
  if (room || isRoomBillOptionLabel(words)) return 'room';
}

export const resumePayment = /^(?:please )?(?:resume (?:my |the )?payment|continue (?:my payment|payment|paying)|what am i paying for|(?:show|list) (?:my )?unpaid orders|which orders (?:need payment|are unpaid)|ચુકવણી ચાલુ કરો|भुगतान जारी रखें)$/u;
export const pausePayment = /^(?:please )?(?:(?:pause|cancel|stop) (?:my |the )?payment|(?:dont|do not) pay(?: yet)?)$/u;

export function paymentOption(text: string) {
  const token = /^(?:(?:the|option|order|number|विकल्प|क्रमांक|વિકલ્પ|નંબર) )?([^ ]+)(?: one| option| order| वाला| વાળો)?(?: please)?$/u.exec(normalize(text))?.[1];
  if (!token) return;
  const ordinals: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5,
    pehla: 1, dusra: 2, पहला: 1, दूसरा: 2, પહેલો: 1, બીજો: 2 };
  return Object.hasOwn(ordinals, token) ? ordinals[token] :
    Number(/^([1-9])(?:st|nd|rd|th)$/u.exec(token)?.[1]) || spokenNumber(token);
}
