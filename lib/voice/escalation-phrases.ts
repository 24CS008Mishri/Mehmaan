const airConditioning = /\ba\s*c\b|\bair condition(?:er|ing)\b|ए\s*सी|એ\s*સી/u;
const geyser = /\b(?:geyser|water heater|gijar)\b|गीज़र|गीजर|गीजऱ|ગીઝર|ગિઝર/u;
const noWater = /\b(?:no (?:running |hot )?water(?! bottles?\b)|water (?:isnt|is not) (?:running|coming)|paa?ni (?:nahi|nahin) (?:aa|hai|aata)|paa?ni (?:nathi|aavtu nathi|bandh))\b|पानी\s*(?:नहीं|नही|बंद)|પાણી\s*(?:નથી|આવતું નથી|બંધ)/u;
const fault = /\b(?:broken|not working|kharab|band|bandh|kaam nahi|chaltu nathi|thanda nahi|tapak\w*|leak\w*)\b|खराब|काम नहीं|चल नहीं|बंद|ठंडा नहीं|टपक|ખરાબ|કામ નથી|ચાલતું નથી|બંધ|ઠંડું નથી|ટપક/u;

const offlinePhrases: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:breakfast|nashta|nasto) (?:kab|kyare|kitne baje)\b|नाश्ता.*(?:कब|कितने बजे)|નાસ્તો.*(?:ક્યારે|કેટલા વાગ્યે)/u, 'What time is breakfast?'],
  [/(?:wi\s*fi|वाई\s*फाई|વાઈ\s*ફાઈ).*(?:password|पासवर्ड|પાસવર્ડ)/u, 'What is the Wi-Fi password?'],
  [/\bparking kah(?:a|aan)\b|पार्किंग\s*कहाँ|પાર્કિંગ\s*ક્યાં/u, 'Where is the parking?'],
  [/\bgand[ai]\b|गंद[ाीे]|ગંદ[ુુંી]/u, 'Something is dirty.'],
  [/\bbadbu\b|बदबू|દુર્ગંધ/u, 'There is a bad smell.'],
];

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

export function hasServiceFault(text: string) {
  const normalized = normalize(text);
  return noWater.test(normalized) || ((airConditioning.test(normalized) || geyser.test(normalized)) && fault.test(normalized));
}

export function isUrgentEscalation(text: string) {
  const normalized = normalize(text);
  return airConditioning.test(normalized) || geyser.test(normalized) || noWater.test(normalized);
}

export function offlineEnglishTranslation(text: string, language: string) {
  if (language === 'english') return text;
  const normalized = normalize(text);
  const knownIssues: string[] = [];
  if (airConditioning.test(normalized) && fault.test(normalized)) knownIssues.push('The air conditioner is not working.');
  if (geyser.test(normalized) && fault.test(normalized)) knownIssues.push('The water heater is not working.');
  if (noWater.test(normalized)) {
    const hotWater = /\b(?:hot water|garam paa?ni)\b|गरम पानी|गर्म पानी|ગરમ પાણી/u.test(normalized);
    knownIssues.push(hotWater ? 'There is no hot water.' : 'There is no running water.');
  }
  return knownIssues.join(' ') || offlinePhrases.find(([pattern]) => pattern.test(normalized))?.[1] || '';
}
