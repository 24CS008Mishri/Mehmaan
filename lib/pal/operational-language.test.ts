import { expect, test } from 'vitest';
import { operationalLanguage } from './operational-language';
import { answerWorkerTurn } from './worker-assistant';
import type { Turn } from './contracts';
import type { WorkerRequest } from '../worker-requests';

test.each([
  ['Room number 102', '102'], ['कमरा नंबर १०२', '102'], ['રૂમ નંબર ૧૦૨', '102'],
  ['खोली क्रमांक १०२', '102'], ['அறை எண் ௧௦௨', '102'],
])('uses one canonical room identifier for %s', (text, room) => {
  expect(operationalLanguage(text).rooms).toEqual([room]);
});

test.each([
  ['नमस्कार, वाई-फाई और चेक आउट का समय बताएं।', 'मेरा ऑर्डर कहाँ है?', 'शिफ्ट की स्थिति बताइए।'],
  ['નમસ્તે, વાઇ ફાઇ અને ચેકઆઉટ કેટલા વાગ્યે છે?', 'મારો ઓર્ડર ક્યાં પહોંચ્યો?', 'શિફ્ટ વિશે જણાવો.'],
  ['नमस्कार, वायफाय आणि चेकआउट किती वाजता?', 'माझी ऑर्डर कुठे आहे?', 'माझ्या पालीची माहिती द्या.'],
  ['வணக்கம், வை ஃபை மற்றும் செக் அவுட் எத்தனை மணிக்கு?', 'என் ஆர்டர் எங்கே?', 'பணி நேர விவரங்கள் என்ன?'],
] as const)('classifies information, live status and the worker queue without a translation provider', (info, tracking, shift) => {
  expect(operationalLanguage(info).information).toMatchObject({ greeting: true, wifi: true, checkout: true });
  expect(operationalLanguage(tracking).delivery).toBe(true);
  expect(operationalLanguage(shift).worker).toBe('shift overview');
});

test.each([
  'हाँ, मेरा ऑर्डर कन्फर्म कर दीजिए।', 'ठीक है, भेज दीजिए।', 'haan, order confirm kar do.',
  'હા, ઓર્ડર કન્ફર્મ કરો.', 'हो, ऑर्डर कन्फर्म करा.', 'ஆம், ஆர்டரை உறுதி செய்யுங்கள்.',
])('extracts explicit order consent from %s', (text) => {
  expect(operationalLanguage(text).confirmation).toBe('order');
});

test.each([
  'हाँ, ऑर्डर कन्फर्म मत करो।', 'हाँ, अगर चाय मिले तो कन्फर्म कर दो।', 'ऑर्डर कन्फर्म कर दो?',
  'हाँ, ठीक से काम नहीं कर रहा।', 'यह ऑर्डर कन्फर्म हो गया है।',
])('does not authorize an operation from %s', (text) => {
  expect(operationalLanguage(text).confirmation).toBeUndefined();
});

test.each([
  ['कमरे का पूरा बिल बताइए', 'itemized'], ['રूमનું આખું બિલ બતાવો', 'itemized'],
  ['खोलीचे बिल किती आहे', 'balance'], ['அறை பில் எவ்வளவு', 'balance'],
  ['इस ऑर्डर की रकम कमरे के खाते में डाल दीजिए', 'room-charge'],
  ['कमरे के बिल में मत जोड़ देना', undefined], ['अगर अच्छा लगे तब कमरे के बिल में जोड़ देना', undefined],
] as const)('separates bill instructions in %s', (text, intent) => {
  expect(operationalLanguage(text).bill).toBe(intent);
});

test.each([
  ['en-IN', 'What do I pack for Room 102?', /Room 102/u],
  ['hi-IN', 'कमरा १०२ के लिए क्या पैक करूँ?', /रूम 102/u],
  ['gu-IN', 'રૂમ ૧૦૨ માટે શું પેક કરવું?', /રૂમ 102/u],
  ['mr-IN', 'खोली १०२ साठी काय पॅक करायचे?', /खोली 102/u],
  ['ta-IN', 'அறை எண் ௧௦௨க்கு என்ன பொதி செய்ய வேண்டும்?', /அறை 102/u],
] as const)('reads a canonical packing list in %s without giving workers access to other assignments', (locale, transcript, room) => {
  const request: WorkerRequest = { id: 'order-102', type: 'order', room: '102', status: 'Claimed', claimedBy: 'worker',
    createdAt: '2026-01-01T00:00:00.000Z', items: [{ name: 'Water bottle 500 ml', quantity: 3 }, { name: 'Tea', quantity: 1 }],
    paymentPending: false, hasRoute: true };
  const turn: Turn = { turnId: 'pack', locale, transcript };
  const answer = (workerId: string) => answerWorkerTurn({ workerId, requests: [request], fleet: [] }, { receipts: [], turns: {} }, turn);
  expect(answer('worker').spoken).toMatch(room);
  expect(answer('worker').spoken).toMatch(/3 × Water bottle 500 ml.*1 × Tea/u);
  expect(answer('another-worker').spoken).not.toMatch(/Water bottle|Tea/u);
});
