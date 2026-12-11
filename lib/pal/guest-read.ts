import { normalize } from '../voice/parse';

export function guestGuideWording(text: string) {
  return text.replace(/वा[ईइ][\s-]*फ\u093c?ा[ईइ]|વા[ઈઇ][\s-]*ફા[ઈઇ]/giu, ' Wi-Fi ')
    .replace(/पासवर्ड|પાસવર્ડ|password/giu, 'password')
    .replace(/चेक[\s-]*आउट|ચેક[\s-]*આઉટ/gu, 'checkout')
    .replace(/चेक[\s-]*इन|ચેક[\s-]*ઇન/gu, 'check-in')
    .replace(/कब|समय|ક્યારે|કેટલા વાગ્યે|સમય/gu, ' time ');
}

export function guestAsksBalance(text: string) {
  const words = normalize(text);
  if (/\b(?:pay|payment|refund|email|send|cancel|checkout|check out|cash)\b|भुगतान|ચુકવણી/u.test(words)) return false;
  return (/\b(?:bill|balance|outstanding|owe|baaki|baki)\b|बिल|बकाया|બિલ|બાકી/u.test(words) &&
    /\b(?:how much|what|show|check|tell|kitn[ai]|ketl[auio]|bak[ai]|total)\b|कितन[ाेी]|दिखा|कुल|કેટલું|કેટલો|બતાવ/u.test(words));
}
