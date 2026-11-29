import type { Turn } from './contracts';

const phrases: Record<string, readonly [string, string]> = {
  'Is there anything else I can help you with?': ['क्या मैं आपकी किसी और चीज़ में मदद कर सकती हूँ?', 'શું હું તમને બીજી કોઈ મદદ કરી શકું?'],
  'Of course. What else can I help you with?': ['ज़रूर। मैं आपकी और क्या मदद कर सकती हूँ?', 'જરૂર. હું તમને બીજી શું મદદ કરી શકું?'],
  'Thank you for reaching out. Have a good day!': ['हमसे बात करने के लिए धन्यवाद। आपका दिन शुभ हो!', 'અમારો સંપર્ક કરવા બદલ આભાર. તમારો દિવસ શુભ રહે!'],
  'Of course. Take your time.': ['ज़रूर, आराम से सोचिए।', 'જરૂર. તમે સમય લઈ શકો છો.'],
  'I’ll leave your order as it is.': ['मैं आपके ऑर्डर में कोई बदलाव नहीं करूँगी।', 'હું તમારા ઓર્ડરમાં કોઈ ફેરફાર નહીં કરું.'],
  'I’m here if you need anything else. If you’re finished, just say so.': [
    'और मदद चाहिए तो बताइए। अगर हो गया है, तो वह भी बता सकते हैं।',
    'બીજી મદદ જોઈએ તો કહો. જો થઈ ગયું હોય તો એ પણ કહી શકો છો.',
  ],
  'Hey, I’m VAANI. How can I help you?': ['नमस्ते! मैं वाणी हूँ। मैं आपकी कैसे मदद कर सकती हूँ?', 'નમસ્તે! હું વાણી છું. હું તમને કેવી રીતે મદદ કરી શકું?'],
  'Hi, I’m MAYA. What can I help you with?': [
    'नमस्ते, मैं माया हूँ। आज मैं किस काम में आपकी मदद कर सकती हूँ?',
    'નમસ્તે, હું માયા છું. આજે હું તમને કયા કામમાં મદદ કરી શકું?',
  ],
  'Online or room bill?': ['ऑनलाइन या कमरे के बिल में?', 'ઓનલાઇન કે રૂમના બિલમાં?'],
  'Confirm?': ['पुष्टि करें?', 'પુષ્ટિ કરશો?'],
  'Cancelled.': ['रद्द कर दिया।', 'રદ કર્યું.'],
  'There is nothing to confirm.': ['पुष्टि के लिए कुछ नहीं है।', 'પુષ્ટિ કરવા માટે કંઈ નથી.'],
  'Your quote is still open. Say “confirm it” to place the order, or tell me what to change.': [
    'आपका ऑर्डर पुष्टि का इंतज़ार कर रहा है। ऑर्डर देने के लिए पुष्टि करें या बताएं क्या बदलना है।',
    'તમારો ઓર્ડર પુષ્ટિની રાહ જોઈ રહ્યો છે. ઓર્ડર આપવા પુષ્ટિ કરો અથવા શું બદલવું તે જણાવો.',
  ],
  'That confirmation is no longer active.': ['यह पुष्टि अब सक्रिय नहीं है।', 'આ પુષ્ટિ હવે ઉપલબ્ધ નથી.'],
  'That preview expired. Ask again for a fresh preview.': ['समय पूरा हो गया। कृपया फिर से पूछें।', 'સમય પૂરો થઈ ગયો. કૃપા કરીને ફરી પૂછો.'],
  'The order changed. Ask again for a fresh preview.': ['ऑर्डर बदल गया है। कृपया फिर पूछें।', 'ઓર્ડર બદલાયો છે. કૃપા કરીને ફરી પૂછો.'],
  'Your balance changed. Ask again to review it.': ['आपकी बकाया राशि बदल गई है। कृपया फिर पूछें।', 'તમારી બાકી રકમ બદલાઈ છે. કૃપા કરીને ફરી પૂછો.'],
  'The details changed or the action is unavailable. Ask again to review the current values.': ['जानकारी बदल गई है। नई जानकारी के लिए फिर पूछें।', 'માહિતી બદલાઈ છે. નવી માહિતી માટે ફરી પૂછો.'],
  'I can only help with your current stay.': ['मैं आपके मौजूदा ठहराव में ही मदद कर सकती हूँ।', 'હું તમારા હાલના રોકાણ માટે જ મદદ કરી શકું છું.'],
  'I could not find that order for your stay.': ['आपके ठहराव में यह ऑर्डर नहीं मिला।', 'તમારા રોકાણ માટે આ ઓર્ડર મળ્યો નથી.'],
  'I could not find an order for your stay.': ['आपका कोई ऑर्डर नहीं मिला।', 'તમારો કોઈ ઓર્ડર મળ્યો નથી.'],
  'You have no orders waiting for a payment choice.': ['किसी ऑर्डर का भुगतान तरीका चुनना बाकी नहीं है।', 'કોઈ ઓર્ડર માટે ચુકવણીની રીત પસંદ કરવાની બાકી નથી.'],
  'Your order is still saved. Say “resume payment” whenever you’re ready.': [
    'आपका ऑर्डर सुरक्षित है। तैयार होने पर कहिए “भुगतान जारी रखें।”',
    'તમારો ઓર્ડર સાચવેલો છે. તૈયાર થાઓ ત્યારે કહો “ચુકવણી ચાલુ કરો.”',
  ],
  'Which option number from the list would you like to pay for?': [
    'सूची में से किस क्रमांक वाले ऑर्डर का भुगतान करना चाहेंगे?',
    'યાદીમાંથી કયા નંબરના ઓર્ડરની ચુકવણી કરશો?',
  ],
  'That order is no longer waiting for payment. Say “resume payment” for the current list.': [
    'इस ऑर्डर का भुगतान विकल्प अब उपलब्ध नहीं है। नई सूची के लिए कहिए “भुगतान जारी रखें।”',
    'આ ઓર્ડરનો ચુકવણી વિકલ્પ હવે ઉપલબ્ધ નથી. નવી યાદી માટે કહો “ચુકવણી ચાલુ કરો.”',
  ],
  'What would you like to order?': ['आप क्या मँगाना चाहेंगे?', 'તમે શું મંગાવવા માંગો છો?'],
  'Tell me what happened.': ['बताइए क्या हुआ।', 'શું થયું તે જણાવશો?'],
  'How many units?': ['कितनी इकाइयाँ?', 'કેટલા નંગ?'],
  'What is the unit price?': ['एक की कीमत क्या है?', 'એક નંગની કિંમત કેટલી છે?'],
  'What is the selling price?': ['बिक्री की कीमत क्या है?', 'વેચાણની કિંમત કેટલી છે?'],
  'Is that the selling price or the opening quantity?': ['यह कीमत है या शुरुआती स्टॉक की संख्या?', 'આ વેચાણની કિંમત છે કે શરૂઆતનો જથ્થો?'],
  'Nothing is low in stock.': ['किसी वस्तु का स्टॉक कम नहीं है।', 'કોઈ વસ્તુનો સ્ટોક ઓછો નથી.'],
  'That exceeds available stock.': ['इतना स्टॉक उपलब्ध नहीं है।', 'એટલો સ્ટોક ઉપલબ્ધ નથી.'],
  'The requested items or quantities are unavailable.': ['माँगी गई वस्तु या मात्रा उपलब्ध नहीं है।', 'માગેલી વસ્તુ અથવા જથ્થો ઉપલબ્ધ નથી.'],
  'That order is unavailable.': ['यह ऑर्डर अभी उपलब्ध नहीं है।', 'હાલ આ ઓર્ડર ઉપલબ્ધ નથી.'],
  'Your stay has checked out.': ['आप चेक आउट कर चुके हैं।', 'તમે ચેક આઉટ કરી ચૂક્યા છો.'],
  'Your bill is clear. You can check out.': ['आपका बिल चुक गया है। आप चेक आउट कर सकते हैं।', 'તમારું બિલ ચૂકવાઈ ગયું છે. તમે ચેક આઉટ કરી શકો છો.'],
  'Open the payment screen to review and complete your demo payment.': ['भुगतान पूरा करने के लिए भुगतान स्क्रीन खोलें।', 'ચુકવણી પૂર્ણ કરવા માટે ચુકવણી સ્ક્રીન ખોલો.'],
  'Added to your room bill.': ['रकम आपके कमरे के बिल में जोड़ दी है।', 'રકમ તમારા રૂમના બિલમાં ઉમેરી છે.'],
  'Cash requested. Reception still needs to confirm receipt.': ['नकद भुगतान का अनुरोध दर्ज है। रिसेप्शन पुष्टि करेगा।', 'રોકડ ચુકવણીની વિનંતી નોંધાઈ છે. રિસેપ્શન પુષ્ટિ કરશે.'],
  'Service request filed.': ['आपकी शिकायत दर्ज हो गई है।', 'તમારી ફરિયાદ નોંધાઈ ગઈ છે.'],
  'file your service request': ['आपकी शिकायत दर्ज करूँ', 'તમારી ફરિયાદ નોંધું'],
  'Order updated.': ['ऑर्डर बदल दिया है।', 'ઓર્ડર સુધાર્યો છે.'],
  'Your order was cancelled.': ['आपका ऑर्डर रद्द कर दिया है।', 'તમારો ઓર્ડર રદ કર્યો છે.'],
  'Stock updated.': ['स्टॉक अपडेट हुआ।', 'સ્ટોક સુધાર્યો છે.'],
  'Delivered': ['पहुँचा दिया गया', 'પહોંચાડી દીધું છે'],
  'Being loaded': ['सामान रखा जा रहा है', 'સામાન મુકાઈ રહ્યો છે'],
  'On the way': ['रास्ते में है', 'રસ્તામાં છે'],
  'At your door': ['आपके दरवाज़े पर है', 'તમારા દરવાજે છે'],
  'No cash requests are awaiting confirmation.': ['नकद पुष्टि का कोई अनुरोध नहीं है।', 'રોકડ પુષ્ટિ માટે કોઈ વિનંતી નથી.'],
  'That order is no longer waiting for dispatch.': ['वह ऑर्डर अब भेजने की कतार में नहीं है।', 'એ ઓર્ડર હવે મોકલવાની કતારમાં નથી.'],
  'Which room should I use?': ['किस कमरे के लिए?', 'કયા રૂમ માટે?'],
  'Which room’s orders should I list?': ['किस कमरे के ऑर्डर बताऊँ?', 'કયા રૂમના ઓર્ડર જણાવું?'],
  'Which single order reference should I use?': ['कृपया एक ऑर्डर का रेफरेंस बताइए।', 'કૃપા કરીને એક ઓર્ડરનો રેફરન્સ જણાવો.'],
  'I’ll leave the assignment unchanged.': ['मैं असाइनमेंट में कोई बदलाव नहीं करूँगी।', 'હું સોંપણીમાં કોઈ ફેરફાર નહીં કરું.'],
  'Which single order should I assign first? You can give me its room, queue position, or order reference.': [
    'पहले कौन-सा ऑर्डर सौंपूँ? कमरा, कतार में स्थान या ऑर्डर रेफरेंस बताइए।',
    'પહેલા કયો ઓર્ડર સોંપું? રૂમ, કતારમાં સ્થાન અથવા ઓર્ડરનો રેફરન્સ જણાવો.',
  ],
  'Cancel this order.': ['इस ऑर्डर को रद्द करूँ?', 'આ ઓર્ડર રદ કરું?'],
  'You are checked out.': ['आपका चेक आउट हो गया।', 'તમારું ચેક આઉટ થઈ ગયું છે.'],
};

const productNames: Record<string, readonly [string, string]> = {
  'Water bottle': ['पानी की बोतल', 'પાણીની બોટલ'], Towel: ['तौलिया', 'ટુવાલ'],
  'Extra blanket': ['अतिरिक्त कंबल', 'વધારાનો ધાબળો'], Chai: ['चाय', 'ચા'],
};

export function localizedPalReply(text: string, locale: Turn['locale'], hindiName: (name: string) => string | undefined) {
  if (locale === 'en-IN') return text;
  const gu = locale === 'gu-IN';
  const mixed = locale === 'hi-IN-x-hinglish';
  const choose = ([hi, gj]: readonly [string, string]) => gu ? gj : hi;
  const digits = (value: string) => value.replace(/\d/gu, (digit) => String.fromCharCode((gu ? 0x0ae6 : 0x0966) + Number(digit)));
  const price = (value: string) => digits(value.replace('₹', '')) + (gu ? ' રૂપિયા' : ' रुपये');
  const name = (value: string) => productNames[value] ? choose(productNames[value]) : !gu ? hindiName(value) ?? value : value;
  if (phrases[text]) return choose(phrases[text]);
  const localItems = (items: string) => items.replace(/(\d+) × ([^,]+)/gu, (_, qty: string, item: string) => {
    const count = qty === '2' && item === 'Water bottle' ? (gu ? 'બે' : 'दो') : digits(qty);
    return `${count} ${name(item)}`;
  });
  const options = /^Which order would you like to pay for\? (.+)\. Say the option number\.$/u.exec(text);
  if (options) {
    const labels = options[1].split(/\. (?=\d+\. )/u).map((label) =>
      localItems(label).replace(/^\d+/u, digits).replace(/₹[\d,.]+/gu, price)).join(gu ? '. ' : '। ');
    return gu ? `કયા ઓર્ડરની ચુકવણી કરશો? ${labels}. વિકલ્પનો નંબર કહો.` :
      `किस ऑर्डर का भुगतान करना चाहेंगे? ${labels}। विकल्प का नंबर बताइए।`;
  }
  const paid = /^Your (₹[\d,.]+) payment was recorded\.$/u.exec(text);
  if (paid) return gu ? `તમારી ${price(paid[1])}ની ચુકવણી નોંધાઈ છે.` :
    `आपका ${price(paid[1])} का भुगतान दर्ज हो गया है।`;
  const queue = /^(\d+) waiting orders?\.(?: Rooms? ([\d, ]+)\.)?$/u.exec(text);
  if (queue) return gu
    ? `${digits(queue[1])} ઓર્ડર રાહ જોઈ રહ્યા છે.${queue[2] ? ` રૂમ ${queue[2]}.` : ''}`
    : `${digits(queue[1])} ऑर्डर प्रतीक्षा में हैं।${queue[2] ? ` कमरा ${queue[2]}।` : ''}`;
  const payment = /^(?:(.+), ₹[\d,.]+\. )?How would you like to pay the (₹[\d,.]+): online or on your room bill\?$/u.exec(text);
  if (payment) {
    const items = payment[1] ? localItems(payment[1]) + '. ' : '';
    return gu ? `${items}${price(payment[2])} કેવી રીતે ચૂકવશો? ઓનલાઇન કે રૂમના બિલમાં?` :
      `${items}आप ${price(payment[2])} कैसे चुकाना चाहेंगे? ऑनलाइन या कमरे के बिल में?`;
  }
  const qr = /^Your (₹[\d,.]+) payment QR is ready\.$/u.exec(text);
  if (qr) return gu ? `${price(qr[1])} ચૂકવવા માટે તમારો ક્યૂઆર તૈયાર છે.` :
    `${price(qr[1])} के भुगतान के लिए आपका क्यूआर तैयार है।`;
  const charged = /^Added (₹[\d,.]+) to your room bill\. Your outstanding balance is (₹[\d,.]+)\.$/u.exec(text);
  if (charged) return gu ? `તમારા રૂમના બિલમાં ${price(charged[1])} ઉમેર્યા છે. તમારી બાકી રકમ ${price(charged[2])} છે.` :
    `आपके कमरे के बिल में ${price(charged[1])} जोड़ दिए हैं। आपका बकाया ${price(charged[2])} है।`;
  const confirmation = text.endsWith(' Confirm?');
  let body = confirmation ? text.slice(0, -9) : text;
  const quote = /^(.+), (₹[\d,.]+)\.(?: and file your service request\.)?$/u.exec(body);
  const combined = /^(.+), (₹[\d,.]+) and file your service request\.$/u.exec(body);
  const order = combined ?? quote;
  if (order && /^\d+ × /u.test(order[1])) {
    const items = localItems(order[1]);
    const total = price(order[2]);
    if (combined) return gu ? `${items}ના કુલ ${total} થશે. ઓર્ડર કરું અને ફરિયાદ નોંધું?`
      : mixed ? `${items} का total ${total} है। Order confirm करूँ और शिकायत दर्ज करूँ?`
        : `${items} के कुल ${total} होंगे। ऑर्डर करूँ और शिकायत दर्ज करूँ?`;
    return gu ? `${items}ના કુલ ${total} થશે. ઓર્ડર કરું?` : mixed ? `${items} का total ${total} है। Order confirm करूँ?`
      : `${items} के कुल ${total} होंगे। ऑर्डर करूँ?`;
  }
  body = body.replace(/^Assign room (\d+)’s (first|second|third|fourth) waiting order to Robot (\d+)\?$/u, (_, room: string, ordinal: string, robot: string) => {
    const position = { first: ['पहला', 'પહેલો'], second: ['दूसरा', 'બીજો'], third: ['तीसरा', 'ત્રીજો'], fourth: ['चौथा', 'ચોથો'] } as const;
    const word = choose(position[ordinal as keyof typeof position]);
    return gu ? `રૂમ ${room}નો ${word} રાહ જોતો ઓર્ડર રોબોટ ${robot}ને સોંપું?`
      : `कमरा ${room} का ${word} प्रतीक्षारत ऑर्डर रोबोट ${robot} को सौंपूँ?`;
  })
    .replace(/^Assign this order for room (\d+) to Robot (\d+)\?$/u, (_, room: string, robot: string) =>
      gu ? `રૂમ ${room}નો આ ઓર્ડર રોબોટ ${robot}ને સોંપું?` : `कमरा ${room} का यह ऑर्डर रोबोट ${robot} को सौंपूँ?`)
    .replace(/^Assigned to Robot (\d+)\. Ready for loading\.$/u, (_, robot: string) =>
      gu ? `રોબોટ ${robot}ને સોંપ્યો છે. સામાન મૂકવા તૈયાર છે.` : `रोबोट ${robot} को सौंप दिया। सामान रखने के लिए तैयार है।`)
    .replace(/^Room (\d+) has no orders waiting for dispatch\.$/u, (_, room: string) =>
      gu ? `રૂમ ${room} માટે મોકલવાની રાહ જોતો કોઈ ઓર્ડર નથી.` : `कमरा ${room} के लिए कोई ऑर्डर भेजने की कतार में नहीं है।`)
    .replace(/^Robot (\d+) is busy\. Use Robot (\d+) for this order\?$/u, (_, busy: string, free: string) =>
      gu ? `રોબોટ ${busy} વ્યસ્ત છે. આ ઓર્ડર માટે રોબોટ ${free} વાપરું?` : `रोबोट ${busy} व्यस्त है। इस ऑर्डर के लिए रोबोट ${free} इस्तेमाल करूँ?`)
    .replace(/^Robot (\d+) is now busy\. Ask again to choose an available robot\.$/u, (_, robot: string) =>
      gu ? `રોબોટ ${robot} હવે વ્યસ્ત છે. ઉપલબ્ધ રોબોટ પસંદ કરવા ફરી પૂછો.` : `रोबोट ${robot} अब व्यस्त है। उपलब्ध रोबोट चुनने के लिए फिर पूछें।`)
    .replace(/^Room (\d+) has one waiting order\. Assign that one\?$/u, (_, room: string) =>
      gu ? `રૂમ ${room}નો એક ઓર્ડર રાહ જોઈ રહ્યો છે. તે સોંપું?` : `कमरा ${room} का एक ऑर्डर कतार में है। वही सौंपूँ?`)
    .replace(/^Which available robot should I use\? /u, gu ? 'કયો ઉપલબ્ધ રોબોટ વાપરું? ' : 'कौन सा उपलब्ध रोबोट इस्तेमाल करूँ? ')
    .replace(/^Which waiting order\? /u, gu ? 'રાહ જોતો કયો ઓર્ડર? ' : 'कतार का कौन सा ऑर्डर? ')
    .replace(/Order [\w-]+ received\./u, gu ? 'તમારો ઓર્ડર નોંધાઈ ગયો છે.' :
    mixed ? 'आपका order confirm हो गया है।' : 'आपका ऑर्डर दर्ज हो गया है।')
    .replace('Service request filed.', choose(phrases['Service request filed.']))
    .replace(/^file your service request\.$/u, choose(phrases['file your service request']) + '?')
    .replace(/Ticket ([\w-]+)\./u, (_, ref: string) => gu ? `ફરિયાદ નંબર ${ref}.` : `शिकायत संख्या ${ref}।`)
    .replace(/^Your room balance is (₹[\d,.]+)\.$/u, (_, total: string) =>
      gu ? `તમારા રૂમની બાકી રકમ ${price(total)} છે.` : `आपके कमरे का बकाया ${price(total)} है।`)
    .replace(/^Add (₹[\d,.]+) to your room bill\.$/u, (_, total: string) =>
      gu ? `${price(total)} તમારા રૂમના બિલમાં ઉમેરું?` : `${price(total)} आपके कमरे के बिल में जोड़ूँ?`)
    .replace(/^Request (₹[\d,.]+) cash at reception\.$/u, (_, total: string) =>
      gu ? `રિસેપ્શન પર ${price(total)} રોકડ ચૂકવવાની વિનંતી કરું?` : `रिसेप्शन पर ${price(total)} नकद देने का अनुरोध दर्ज करूँ?`)
    .replace(/^Create (.+), (₹[\d,.]+) each, (\d+) units\.$/u, (_, item: string, total: string, units: string) =>
      gu ? `${name(item)}, નંગ દીઠ ${price(total)}, શરૂઆતમાં ${digits(units)} નંગ.`
        : `${name(item)}, प्रति इकाई ${price(total)}, शुरुआती स्टॉक ${digits(units)} इकाइयाँ।`)
    .replace(/^(.+) added\.$/u, (_, item: string) => gu ? `${name(item)} ઉમેર્યું છે.` : `${name(item)} जोड़ दिया है।`)
    .replace(/^Update (.+), (.+)\.$/u, (_, item: string, detail: string) =>
      gu ? `${name(item)} સુધારું? ${digits(detail.replaceAll('units', 'નંગ'))}.`
        : `${name(item)} अपडेट करूँ? ${digits(detail.replaceAll('units', 'इकाइयाँ'))}।`);
  body = phrases[body] ? choose(phrases[body]) : body;
  return confirmation && !body.endsWith('?') ? `${body} ${choose(phrases['Confirm?'])}` : body;
}
