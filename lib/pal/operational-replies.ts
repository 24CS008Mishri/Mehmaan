import { formatINR, outstanding, type Charge } from '../billing';
import { hotel } from '../../workflows/guest-data/property-guide';
import type { Turn } from './contracts';
import { localText, type operationalLanguage } from './operational-language';

type Locale = Turn['locale'];
type Information = ReturnType<typeof operationalLanguage>['information'];

export function propertyReply(locale: Locale, info: Information) {
  if (!(info.wifi || info.checkout || info.greeting || info.breakfast)) return;
  const network = hotel.wifi.network;
  const password = hotel.wifi.password && !/^ask /iu.test(hotel.wifi.password) ? hotel.wifi.password : undefined;
  const checkout = hotel.checkOut;
  const breakfast = hotel.breakfastHours;
  const wifi = network ? localText(locale, [
    `वाई-फाई के लिए ${network} नेटवर्क चुनें। ${password ? `पासवर्ड ${password} है।` : 'मौजूदा पासवर्ड रिसेप्शन से पूछें।'}`,
    `વાઇ-ફાઇ માટે ${network} પસંદ કરો. ${password ? `પાસવર્ડ ${password} છે.` : 'હાલનો પાસવર્ડ રિસેપ્શન પાસે પૂછો.'}`,
    `वाय-फायसाठी ${network} निवडा. ${password ? `पासवर्ड ${password} आहे.` : 'सध्याचा पासवर्ड रिसेप्शनला विचारा.'}`,
    `வைஃபைக்கு ${network} வலையமைப்பைத் தேர்ந்தெடுங்கள். ${password ? `கடவுச்சொல் ${password}.` : 'தற்போதைய கடவுச்சொல்லை வரவேற்பில் கேளுங்கள்.'}`,
  ]) : localText(locale, ['वाई-फाई की जानकारी रिसेप्शन से लें।', 'વાઇ-ફાઇની માહિતી રિસેપ્શન પાસે પૂછો.',
    'वाय-फायची माहिती रिसेप्शनला विचारा.', 'வைஃபை விவரங்களை வரவேற்பில் கேளுங்கள்.']);
  const time = checkout ? localText(locale, [`चेकआउट का समय ${checkout} है।`, `ચેકઆઉટનો સમય ${checkout} છે.`,
    `चेकआउटची वेळ ${checkout} आहे.`, `செக் அவுட் நேரம் ${checkout}.`]) : localText(locale,
    ['चेकआउट का समय रिसेप्शन से पूछें।', 'ચેકઆઉટનો સમય રિસેપ્શન પાસે પૂછો.', 'चेकआउटची वेळ रिसेप्शनला विचारा.', 'செக் அவுட் நேரத்தை வரவேற்பில் கேளுங்கள்.']);
  return [info.greeting && localText(locale, ['नमस्ते! होटल में आपका स्वागत है।', 'નમસ્તે! હોટેલમાં આપનું સ્વાગત છે.',
    'नमस्कार! हॉटेलमध्ये आपले स्वागत आहे.', 'வணக்கம்! ஹோட்டலுக்கு வரவேற்கிறோம்.']), info.wifi && wifi, info.checkout && time,
  info.breakfast && (breakfast ? localText(locale, [`नाश्ते का समय ${breakfast} है।`, `નાસ્તાનો સમય ${breakfast} છે.`,
    `न्याहारीची वेळ ${breakfast} आहे.`, `காலை உணவு நேரம் ${breakfast}.`]) ?? `Breakfast is served ${breakfast}.` : localText(locale, ['नाश्ते का समय दर्ज नहीं है। कृपया रिसेप्शन से पूछें।',
    'નાસ્તાનો સમય નોંધાયેલો નથી. કૃપા કરીને રિસેપ્શન પાસે પૂછો.', 'न्याहारीची वेळ नोंदवलेली नाही. रिसेप्शनला विचारा.',
    'காலை உணவு நேரம் பதிவு செய்யப்படவில்லை. வரவேற்பில் கேளுங்கள்.']) ?? 'Breakfast hours are not listed. Please ask reception.')].filter(Boolean).join(' ');
}

export function ledgerReply(locale: Locale, charges: readonly Charge[], itemized: boolean, room?: string) {
  const due = formatINR(outstanding(charges));
  const roomLabel = room ? localText(locale, [`रूम ${room}`, `રૂમ ${room}`, `खोली ${room}`, `அறை ${room}`]) : undefined;
  const balance = localText(locale, [`${roomLabel ?? 'आपके कमरे'} का बकाया ${due} है।`, `${roomLabel ?? 'તમારા રૂમ'}નું બાકી બિલ ${due} છે.`,
    `${roomLabel ?? 'आपल्या खोली'}ची बाकी रक्कम ${due} आहे.`, `${roomLabel ?? 'உங்கள் அறை'} நிலுவை ${due}.`]) ??
    `${room ? `Room ${room} owes` : 'Your outstanding balance is'} ${due}.`;
  if (!itemized) return balance;
  const other = localText(locale, ['अन्य कमरे के शुल्क', 'અન્ય રૂમ ચાર્જ', 'खोलीचे इतर शुल्क', 'பிற அறைக் கட்டணங்கள்']) ?? 'Other room charges';
  const entries = charges.filter(({ status }) => status !== 'void');
  const descriptions = entries.map(({ lines, amountPaise, status }) => {
    const payment = status === 'paid' ? localText(locale, ['भुगतान हुआ', 'ચૂકવેલ', 'भरले', 'செலுத்தப்பட்டது']) ?? 'Paid' :
      status === 'choice' ? localText(locale, ['भुगतान का तरीका बाकी', 'ચુકવણીની રીત બાકી', 'पेमेंट पद्धत बाकी', 'கட்டண முறை நிலுவை']) ?? 'Payment choice needed' :
        localText(locale, ['बकाया', 'બાકી', 'बाकी', 'நிலுவை']) ?? 'Outstanding';
    return `${lines.map(({ name, quantity }) => `${quantity} × ${name}`).join(', ') || other}: ${formatINR(amountPaise)} (${payment})`;
  });
  const total = formatINR(entries.reduce((sum, charge) => sum + charge.amountPaise, 0));
  const totalLine = localText(locale, [`कुल बिल ${total}।`, `કુલ બિલ ${total}.`, `एकूण बिल ${total}.`, `மொத்தக் கட்டணம் ${total}.`]) ?? `Total bill ${total}.`;
  return [...descriptions, totalLine, balance].join('\n');
}

const deliveryLabels = {
  arrived: ['आपका ऑर्डर कमरे के बाहर पहुँच गया है। सामान लेने के बाद My Fleet में पुष्टि करें।', 'રોબોટ તમારા રૂમની બહાર આવી ગયો છે. My Fleet ખોલો, રોબોટમાંથી સામાન લો અને પછી Confirm items collected દબાવો.',
    'ऑर्डर खोलीबाहेर आला आहे. वस्तू घेतल्यावर My Fleet मध्ये पुष्टी करा.', 'ஆர்டர் அறைக்கு வெளியே வந்துவிட்டது. பொருட்களைப் பெற்றதும் My Fleet இல் உறுதி செய்யுங்கள்.'],
  collected: ['ऑर्डर लेने की पुष्टि हो गई है।', 'ઓર્ડર મળ્યાની પુષ્ટિ થઈ છે.', 'ऑर्डर मिळाल्याची पुष्टी झाली आहे.', 'ஆர்டர் பெற்றது உறுதிசெய்யப்பட்டது.'],
  outbound: ['आपका ऑर्डर रास्ते में है।', 'તમારો ઓર્ડર રસ્તામાં છે.', 'आपली ऑर्डर मार्गावर आहे.', 'உங்கள் ஆர்டர் வழியில் உள்ளது.'],
  loading: ['ऑर्डर डिलीवरी के लिए तैयार किया जा रहा है।', 'ઓર્ડર ડિલિવરી માટે તૈયાર થાય છે.', 'ऑर्डर वितरणासाठी तयार होत आहे.', 'ஆர்டர் விநியோகத்துக்காகத் தயாராகிறது.'],
  queued: ['ऑर्डर दर्ज है और डिलीवरी की प्रतीक्षा में है। अभी पहुँचने का समय उपलब्ध नहीं है।',
    'ઓર્ડર નોંધાયો છે અને ડિલિવરીની રાહ જુએ છે. પહોંચવાનો સમય ઉપલબ્ધ નથી.', 'ऑर्डर नोंदली आहे आणि वितरणाची प्रतीक्षा आहे. वेळ उपलब्ध नाही.', 'ஆர்டர் பதிவாகி விநியோகத்திற்காகக் காத்திருக்கிறது. வருகை நேரம் கிடைக்கவில்லை.'],
  charging: ['डिलीवरी रोबोट चार्ज हो रहा है। बैटरी और बाकी शर्तें पूरी होने तक आपका ऑर्डर प्रतीक्षा में है।',
    'ડિલિવરી રોબોટ ચાર્જ થઈ રહ્યો છે. બેટરી અને બાકીની જરૂરી શરતો પૂરી થાય ત્યાં સુધી તમારો ઓર્ડર રાહ જોઈ રહ્યો છે.',
    'डिलिव्हरी रोबोट चार्ज होत आहे. बॅटरी आणि इतर अटी पूर्ण होईपर्यंत ऑर्डर प्रतीक्षेत आहे.',
    'விநியோக ரோபோ சார்ஜ் ஆகிறது. பேட்டரி மற்றும் பிற நிபந்தனைகள் நிறைவேறும் வரை ஆர்டர் காத்திருக்கும்.'],
  payment: ['डिलीवरी से पहले भुगतान का तरीका चुनें।', 'ડિલિવરી પહેલાં ચુકવણીની રીત પસંદ કરો.', 'वितरणाआधी पेमेंटची पद्धत निवडा.', 'விநியோகத்திற்கு முன் கட்டண முறையைத் தேர்ந்தெடுங்கள்.'],
  recovery: ['डिलीवरी की मौजूदा स्थिति की पुष्टि नहीं हो सकी। My Fleet देखें या रिसेप्शन से पूछें।',
    'ડિલિવરીની હાલની સ્થિતિની પુષ્ટિ થઈ શકી નથી. My Fleet જુઓ અથવા રિસેપ્શનને પૂછો.',
    'वितरणाची सध्याची स्थिती पडताळता आली नाही. My Fleet पहा किंवा रिसेप्शनला विचारा.',
    'விநியோகத்தின் தற்போதைய நிலையை உறுதிசெய்ய முடியவில்லை. My Fleet ஐப் பாருங்கள் அல்லது வரவேற்பில் கேளுங்கள்.'],
  draft: ['आपका ऑर्डर अभी पुष्टि का इंतज़ार कर रहा है।', 'તમારો ઓર્ડર હજી પુષ્ટિની રાહ જુએ છે.',
    'आपली ऑर्डर अद्याप पुष्टीची प्रतीक्षा करत आहे.', 'உங்கள் ஆர்டர் இன்னும் உறுதிப்படுத்தப்படவில்லை.'],
  cancelled: ['ऑर्डर रद्द है।', 'ઓર્ડર રદ છે.', 'ऑर्डर रद्द आहे.', 'ஆர்டர் ரத்தாகியுள்ளது.'],
  missing: ['कौन-से ऑर्डर की डिलीवरी देखना चाहेंगे? My Fleet में अपने ऑर्डर देखें।', 'કયા ઓર્ડરની ડિલિવરી તપાસવી છે? My Fleet જુઓ.',
    'कोणत्या ऑर्डरचे वितरण तपासायचे? My Fleet पहा.', 'எந்த ஆர்டரின் நிலையைப் பார்க்க வேண்டும்? My Fleet ஐப் பாருங்கள்.'],
} as const;
export const deliveryReply = (locale: Locale, status: keyof typeof deliveryLabels) => localText(locale, deliveryLabels[status]);
