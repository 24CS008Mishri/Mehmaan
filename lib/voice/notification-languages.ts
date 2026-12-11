import { languageNames, speechVoice, voiceLocales, type VoiceLocale } from './languages';

export type NotificationLocale = VoiceLocale;
export const notificationLocales = voiceLocales;
export const defaultNotificationLocale: NotificationLocale = 'en-IN';
const englishNames = new Intl.DisplayNames('en', { type: 'language' });
export function notificationLanguage(locale: NotificationLocale) {
  const language = locale.split('-')[0];
  return {
    nativeName: languageNames[locale],
    englishName: englishNames.of(language) ?? locale,
    dir: ['ur', 'sd', 'ks'].includes(language) ? 'rtl' as const : 'ltr' as const,
    voice: Boolean(speechVoice(locale, 'staff')),
  };
}

export const notificationSample: Partial<Record<NotificationLocale, string>> = {
  'en-IN': 'A new service request has arrived for room 104.',
  'hi-IN': 'कमरा नंबर 104 से नया सेवा अनुरोध आया है।',
  'gu-IN': 'રૂમ નંબર 104માંથી નવી સેવા વિનંતી આવી છે.',
  'mr-IN': 'खोली क्रमांक 104 साठी नवीन सेवा विनंती आली आहे.',
  'ta-IN': 'அறை எண் 104 க்கு புதிய சேவைக் கோரிக்கை வந்துள்ளது.',
  'te-IN': 'గది నంబర్ 104 కోసం కొత్త సేవా అభ్యర్థన వచ్చింది.',
  'bn-IN': 'ঘর নম্বর 104-এর জন্য একটি নতুন পরিষেবার অনুরোধ এসেছে।',
  'kn-IN': 'ಕೊಠಡಿ ಸಂಖ್ಯೆ 104ಕ್ಕೆ ಹೊಸ ಸೇವಾ ವಿನಂತಿ ಬಂದಿದೆ.',
  'ml-IN': 'മുറി നമ്പർ 104-ലേക്ക് ഒരു പുതിയ സേവന അഭ്യർത്ഥന ലഭിച്ചു.',
  'pa-IN': 'ਕਮਰਾ ਨੰਬਰ 104 ਲਈ ਨਵੀਂ ਸੇਵਾ ਬੇਨਤੀ ਆਈ ਹੈ।',
  'od-IN': 'ରୁମ୍ ନମ୍ବର 104 ପାଇଁ ଏକ ନୂଆ ସେବା ଅନୁରୋଧ ଆସିଛି।',
  'ur-IN': 'کمرہ نمبر 104 کے لیے ایک نئی سروس کی درخواست آئی ہے۔',
};

export const deliveryCompleteText: Partial<Record<NotificationLocale, string>> = {
  "en-IN": "Your order has been delivered.",
  "hi-IN": "आपका ऑर्डर पहुँचा दिया गया है।",
  "gu-IN": "તમારો ઓર્ડર પહોંચાડી દેવામાં આવ્યો છે.",
  "mr-IN": "तुमची ऑर्डर पोहोचवली गेली आहे.",
  "ta-IN": "உங்கள் ஆர்டர் டெலிவரி செய்யப்பட்டது.",
  "te-IN": "మీ ఆర్డర్ డెలివరీ అయింది.",
  "bn-IN": "আপনার অর্ডার পৌঁছে দেওয়া হয়েছে।",
  "kn-IN": "ನಿಮ್ಮ ಆರ್ಡರ್ ತಲುಪಿಸಲಾಗಿದೆ.",
  "ml-IN": "നിങ്ങളുടെ ഓർഡർ എത്തിച്ചുകഴിഞ്ഞു.",
  "pa-IN": "ਤੁਹਾਡਾ ਆਰਡਰ ਪਹੁੰਚਾ ਦਿੱਤਾ ਗਿਆ ਹੈ।",
  "od-IN": "ଆପଣଙ୍କ ଅର୍ଡର ପହଞ୍ଚାଇ ଦିଆଯାଇଛି।",
  "ur-IN": "آپ کا آرڈر پہنچا دیا گیا ہے۔"
};
