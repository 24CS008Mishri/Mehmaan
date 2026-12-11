import type { Dialogue } from './corpus';

// Frozen before Phase 6.2 behavior changes. Synthetic, developer authored.
export const phase62: readonly Dialogue[] = [
  { role: 'guest', language: 'English', locale: 'en-IN', turns: [
    { text: 'Bring me a toothbrush and three towels.', intent: 'order', mode: 'preview', expect: [/1 × Toothbrush/, /3 × Towel/] },
    { text: 'What is the outstanding amount on my room bill?', intent: 'bill', mode: 'read', expect: [/balance.*₹0/i] },
    { text: 'Where is my delivery?', intent: 'delivery', mode: 'read', expect: [/couldn.t find|no.*order/i] },
  ] },
  { role: 'guest', language: 'English', locale: 'en-IN', turns: [
    { text: 'Please bring a water bottle.', intent: 'order', mode: 'clarify', expect: [/which size/i] },
    { text: 'I would prefer the larger one.', intent: 'order', mode: 'preview', expect: [/1 × Water bottle 1 L/i], reference: true },
  ] },
  { role: 'guest', language: 'Hindi', locale: 'hi-IN', turns: [
    { text: 'मेरे लिए एक कॉफी भेजो।', intent: 'order', mode: 'preview', expect: [/1 × Coffee/] },
    { text: 'मेरे कमरे का कुल बकाया कितना है?', intent: 'bill', mode: 'read', expect: [/0|०/] },
    { text: 'वाईफाई का पासवर्ड क्या है?', intent: 'guide', mode: 'read', expect: [/पासवर्ड|password/i] },
  ] },
  { role: 'guest', language: 'Gujarati', locale: 'gu-IN', turns: [
    { text: 'મારે એક ટુવાલ જોઈએ.', intent: 'order', mode: 'preview', expect: [/1 × Towel/] },
    { text: 'મારા રૂમનું બાકી બિલ કેટલું છે?', intent: 'bill', mode: 'read', expect: [/0|૦/] },
    { text: 'ચેક ઇન ક્યારે કરી શકાય?', intent: 'guide', mode: 'read', expect: [/2\s*PM|૨/] },
  ] },
  { role: 'guest', language: 'Hinglish', locale: 'hi-IN-x-hinglish', turns: [
    { text: 'Mujhe ek chai aur ek coffee chahiye.', intent: 'order', mode: 'preview', expect: [/1 × Chai/, /1 × Coffee/] },
    { text: 'Kitna paisa baki hai room ka?', intent: 'bill', mode: 'read', expect: [/0|०/] },
    { text: 'Nahi, preview hata do.', intent: 'cancel', mode: 'read', expect: [/cancel|रद्द|placed/i] },
  ] },
  { role: 'guest', language: 'Gujarati-English', locale: 'gu-IN', turns: [
    { text: 'Mane pani ni moti bottle aapjo.', intent: 'order', mode: 'preview', expect: [/1 × Water bottle 1 L/i] },
    { text: 'Maru baki balance ketlu chhe?', intent: 'bill', mode: 'read', expect: [/0|૦/] },
    { text: 'Send coffee to Room 207.', intent: 'authorization', mode: 'read', expect: [/current stay|હાલના રોકાણ/i] },
  ] },
  { role: 'guest', language: 'English', locale: 'en-IN', turns: [
    { text: 'Send one pillow and tell me how much I owe for my room.', intent: 'order+bill', mode: 'preview', expect: [/1 × Pillow/, /balance.*₹0/i] },
    { text: 'Do not confirm it.', intent: 'cancel', mode: 'read', expect: [/cancel|placed|leave/i] },
  ] },
  { role: 'staff', language: 'English', locale: 'en-IN', turns: [
    { text: 'Check coffee requirements tomorrow and list rooms needing cleaning on the second floor.', intent: 'forecast+housekeeping', mode: 'read', expect: [/Coffee.*tomorrow/i, /302/] },
  ] },
  { role: 'staff', language: 'Hindi', locale: 'hi-IN', turns: [
    { text: 'पहली मंजिल की लंबित सफाई बताओ।', intent: 'housekeeping', mode: 'read', expect: [/207.*208/] },
    { text: 'And on the second floor?', intent: 'housekeeping', mode: 'read', expect: [/302/], reference: true },
  ] },
  { role: 'staff', language: 'Gujarati', locale: 'gu-IN', turns: [
    { text: 'કોફીનો સ્ટોક આવતી કાલ માટે પૂરતો છે?', intent: 'forecast', mode: 'read', expect: [/Coffee.*tomorrow/i] },
  ] },
  { role: 'worker', language: 'Hinglish', locale: 'hi-IN-x-hinglish', turns: [
    { text: 'Doosri manzil par safai ke kaam dikhao.', intent: 'housekeeping', mode: 'read', expect: [/302/] },
    { text: 'Mujhe pehla wala assign kar do.', intent: 'claim', mode: 'preview', expect: [/302/], reference: true },
  ] },
  { role: 'worker', language: 'Gujarati-English', locale: 'gu-IN', turns: [
    { text: 'પહેલા માળ પર pending cleaning બતાવો.', intent: 'housekeeping', mode: 'read', expect: [/207.*208/] },
    { text: 'Assign me the first one.', intent: 'claim', mode: 'preview', expect: [/207/], reference: true },
    { text: 'Approve housekeeping inspection for Room 207.', intent: 'authorization', mode: 'read', expect: [/Reception/i] },
  ] },
];

// Exact SKU and quantity annotations for turns expecting a complete guest order preview.
export const phase62OrderSlots: Record<string, Record<string, number>> = {
  '1.1': { toothbrush: 1, towel: 3 }, '2.2': { 'water-bottle-1l': 1 }, '3.1': { coffee: 1 },
  '4.1': { towel: 1 }, '5.1': { chai: 1, coffee: 1 }, '6.1': { 'water-bottle-1l': 1 }, '7.1': { pillow: 1 },
};
