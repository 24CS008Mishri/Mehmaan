// Saaras v4 and Sarvam Translate use the same 23 language codes.
export const languageNames = {
  'as-IN': 'অসমীয়া', 'bn-IN': 'বাংলা', 'brx-IN': 'बड़ो', 'doi-IN': 'डोगरी',
  'en-IN': 'English (India)', 'gu-IN': 'ગુજરાતી', 'hi-IN': 'हिन्दी', 'kn-IN': 'ಕನ್ನಡ',
  'kok-IN': 'कोंकणी', 'ks-IN': 'کٲشُر', 'mai-IN': 'मैथिली', 'ml-IN': 'മലയാളം',
  'mni-IN': 'মৈতৈলোন্', 'mr-IN': 'मराठी', 'ne-IN': 'नेपाली', 'od-IN': 'ଓଡ଼ିଆ',
  'pa-IN': 'ਪੰਜਾਬੀ', 'sa-IN': 'संस्कृतम्', 'sat-IN': 'ᱥᱟᱱᱛᱟᱲᱤ', 'sd-IN': 'سنڌي',
  'ta-IN': 'தமிழ்', 'te-IN': 'తెలుగు', 'ur-IN': 'اردو',
} as const;
export type VoiceLocale = keyof typeof languageNames;
export type ReplyLocale = VoiceLocale | 'hi-IN-x-hinglish';
export const voiceLocales = Object.keys(languageNames) as VoiceLocale[];
export const replyLocales = [...voiceLocales, 'hi-IN-x-hinglish'] as const;
export const isVoiceLocale = (value: unknown): value is VoiceLocale =>
  typeof value === 'string' && Object.hasOwn(languageNames, value);

const v4 = {
  'en-IN': 'simran_en_customer', 'hi-IN': 'aparna_hi_customer', 'gu-IN': 'pooja_gu_customer',
} as const;
const v3: Partial<Record<VoiceLocale, string>> = {
  'bn-IN': 'roopa', 'kn-IN': 'ishita', 'ml-IN': 'neha', 'mr-IN': 'priya',
  'od-IN': 'roopa', 'pa-IN': 'roopa', 'ta-IN': 'priya', 'te-IN': 'priya',
};
const staffVoice = { 'en-IN': 'ishita', 'hi-IN': 'priya', 'gu-IN': 'priya' } as const;
export function speechVoice(locale: ReplyLocale, role: 'guest' | 'staff' = 'guest') {
  if (locale === 'hi-IN-x-hinglish') return role === 'staff'
    ? { locale: 'hi-IN', model: 'bulbul:v3', speaker: 'priya' }
    : { locale: 'hi-IN', model: 'bulbul:v4-flash', speaker: 'simran_enhi_customer' };
  const staff = role === 'staff' && (staffVoice as Partial<Record<VoiceLocale, string>>)[locale];
  if (staff) return { locale, model: 'bulbul:v3', speaker: staff };
  const modern = (v4 as Partial<Record<VoiceLocale, string>>)[locale];
  if (modern) return { locale, model: 'bulbul:v4-flash', speaker: modern };
  const stable = v3[locale];
  if (stable) return { locale, model: 'bulbul:v3', speaker: stable };
}
const spokenByTavus = ['en-in', 'hi', 'gu', 'bn', 'kn', 'ml', 'mr', 'pa', 'ta', 'te', 'ur'];
export function tavusLanguage(locale: ReplyLocale) {
  const code = locale === 'en-IN' ? 'en-in' : locale.split('-')[0];
  if (spokenByTavus.includes(code)) return code;
}
export function tavusLanguages(locale: ReplyLocale) {
  const first = tavusLanguage(locale) ?? 'en-in';
  return [first, ...spokenByTavus.filter((code) => code !== first)];
}
export const hasLocalTemplates = (locale: ReplyLocale) => locale === 'en-IN' || locale === 'hi-IN' ||
  locale === 'gu-IN' || locale === 'hi-IN-x-hinglish';

const affirmative = /(?:yes|okay|ok|haan|han|ha|जी हाँ|हाँ|हां|હા)/u.source;
const approvalAction = /(?:confirm(?: (?:it|that|this))?|go ahead|do it|proceed|confirm kar do|पुष्टि कर दो|પુષ્ટિ કરો)/u.source;
export const agreement = new RegExp(
  `^(?:${affirmative}(?: ${affirmative})*(?: please)?(?: ${approvalAction}(?: please)?)?|(?:please )?${approvalAction}(?: please)?|પુષ્ટિ|হ্যাঁ|হয়|ஆம்|ஆமாம்|అవును|ಹೌದು|അതെ|हो|होय|ହଁ|ਹਾਂ|हुन्छ|جی ہاں|ہاں|आम्|सही|ها)$`, 'u',
);
export const orderAgreement = new RegExp(
  `^(?:${affirmative} )?(?:please )?(?:go ahead and )?(?:confirm|place) (?:my|the|this|that) order(?: please)?$`, 'u',
);
export const decline = /^(?:(?:no|nahi|nahin|नहीं|ના) (?:cancel(?: (?:it|that))?|preview hata do)|no|cancel|cancel that|nahi|nahin|नहीं|रद्द|ના|না|வேண்டாம்|లేదు|ಇಲ್ಲ|ഇല്ല|ਨਹੀਂ|ନା|نه|نہیں|रद्द गर्नुहोस्)$/u;
