import { normalize, explicitRoomNumbers } from '../voice/parse';
import type { Turn } from './contracts';

export function localText(locale: Turn['locale'], messages: readonly [string, string, string, string]) {
  switch (locale) {
    case 'hi-IN': return messages[0];
    case 'gu-IN': return messages[1];
    case 'mr-IN': return messages[2];
    case 'ta-IN': return messages[3];
  }
}

const roomLabels = /(?:रूम|कमरा|कमरे|कक्ष|खोली)(?:\s+(?:नंबर|नम्बर|क्रमांक))?|(?:રૂમ|ઓરડો)(?:\s+(?:નંબર|ક્રમ નંબર))?|அறை(?:\s+எண்)?|\bkamra(?:\s+number)?\b/gu;
const roomNumber = /(?:\broom(?:\s+(?:number|no))?\s+)(\d{1,6})(?!\d)/gu;
const negative = /\b(?:dont|do not|not|never|nahi|nahin|nako)\b|नहीं|मत\s|नको|करू नका|નહીં|નથી|வேண்டாம்|செய்யாத/u;
const conditional = /\b(?:if|unless|maybe|agar)\b|अगर|यदि|જો\s|जर\s|என்றால்/u;
const paymentQuestion = /(?:^|\s)(?:क्या|શું)(?:\s|$)|सकत[ेीा]|शक्य|शक[ेत]|શકે|શકાય|முடியுமா|சேர்க்கலாமா/u;
const nativeChargeAction = /(?:जोड़|जोड़|डाल|जमा|लगा) (?:दो|दें|देना|दीजिए|दिजिए|करें|कीजिए)|(?:जोडा|जोडून द्या|टाका)|(?:ઉમેરો|ઉમેરી દો)|(?:சேர்க்கவும்|சேர்த்து விடுங்கள்|சேருங்கள்)|\b(?:jod|jor|add) (?:do|dena|kar do)\b/u;
const approval = /^(?:(?:हाँ|हां|जी हाँ|ठीक है|haan|han|theek hai|હા|બરાબર|हो|ठीक आहे|ஆம்|சரி)\s+)?(?:(?:मेरे |इस |मेरा )?(?:ऑर्डर|आर्डर|order)\s+)?(?:कन्फर्म|कंफर्म|पुष्टि|confirm)(?:\s+(?:कर दो|करें|कर दीजिए|कीजिए|करा|karo|kar do|kar dijiye))?$|^(?:हाँ|हां|ठीक है|haan|theek hai) (?:(?:ऑर्डर|order) कर (?:दो|दीजिए)|भेज (?:दो|दीजिए))$|^(?:હા |બરાબર )?(?:(?:ઓર્ડર|ઑર્ડર) )?(?:કન્ફર્મ|પુષ્ટિ) કરો$|^(?:ஆம் |சரி )?(?:ஆர்டரை |ஆர்டர் )?(?:உறுதி|உறுதிப்படுத்துங்கள்)(?: செய்யுங்கள்)?$/u;
const serviceApproval = /^(?:हाँ|हां|जी हाँ|ठीक है|हो|હા|ஆம்) (?:(?:एसी|ए सी|ac) (?:की )?)?(?:(?:शिकायत|अनुरोध|तक्रार) (?:दर्ज|नोंद) (?:कर दो|कर दीजिए|कीजिए|करा)|ફરિયાદ નોંધો|புகாரைப் பதிவு செய்யுங்கள்)$/u;

export function operationalLanguage(raw: string) {
  const words = normalize(raw);
  const canonical = words.replace(roomLabels, 'room');
  const rooms = [...new Set([...canonical.matchAll(roomNumber)].map((match) => match[1]).concat(explicitRoomNumbers(canonical.split(' '))))];
  const localized = /[\u0900-\u097f\u0a80-\u0aff\u0b80-\u0bff]/u.test(raw);
  const allowed = !negative.test(words) && !conditional.test(words) && !/[?？]/u.test(raw);
  const bill = /\bbill\b|बिल|बकाया|खाते|બિલ|खात्यात|கட்டண|பில்/u.test(words);
  const order = /\border\b|ऑर्डर|आर्डर|ઓર્ડર|ઑર્ડર|ஆர்டர/u.test(words);
  const roomBill = bill && /(?:रूम|कमरे|खात्यात|खोलीच्या|रूमच्या|રૂમના|அறை|\broom\b)/u.test(words);
  const roomChargeQuestion = roomBill && paymentQuestion.test(words) && /जोड़|जोड़|डाल|जोड|ઉમેર|சேர்க்க/u.test(words);
  const roomCharge = allowed && !roomChargeQuestion && roomBill &&
    nativeChargeAction.test(words) &&
    !/\b(?:add|put|charge|bill)\s+(?:it|this|that|an?|the|my|our)\b/u.test(words);
  const balance = bill && /कितन|बताओ|बताइ|दिखा|बकाया|बाकी|किती|सांगा|दाखवा|કેટલ|બતાવ|બાકી|எவ்வளவு|காட்டு|சொல்|நிலுவை|\b(?:kitna|batao)\b/u.test(words) ||
    /^(?:please )?(?:what|how much|show|tell|check|give|whats|current|outstanding|remaining|unpaid|pending)\b.*\b(?:outstanding (?:bill|balance|amount)|unpaid (?:amount|balance)|pending (?:room )?charges|(?:remaining )?amount due|(?:current|total) dues|owes?)\b/u.test(words) ||
    /^(?:outstanding (?:bill|balance)|current dues|unpaid amount|pending (?:room )?charges|remaining amount due)\b/u.test(words);
  const itemized = bill && /पूर[ाेी]|विवरण|ब्योरा|ब्रेकडाउन|तपशील|संपूर्ण|વિગત|આખું|કુલ બિલની વિગતો|முழு|விவர|\b(?:poora bill|full bill|itemized bill|bill breakdown)\b/u.test(words) ||
    /\b(?:show|give|list|what|see|view)\b.*\b(?:full|itemized|detailed)\b.*\b(?:bill|ledger|folio)\b/u.test(words);
  const collection = /(?:સામાન|વસ્તુઓ).*(?:કેવી રીતે|કઈ રીતે).*(?:લેવ|મેળવ)|(?:सामान|वस्तू).*(?:कैसे|कसे).*(?:ले|घ्या)|பொருட்களை.*எப்படி.*பெற|\bhow (?:do|can|should) (?:i|we) (?:collect|pick up|receive) (?:my|our|the) (?:items|order|delivery)\b/u.test(words);
  const delivery = collection || order && /कब तक|कहाँ|कहां|कब आए|आ गया|आ गई|पहुँच|पहुंच|कधी|कुठे|पोहोच|ક્યારે|ક્યાં|પહોંચ|હજુ.*(?:આવ્યો|આવ્યું)|કેમ.*(?:આવ્યો|આવ્યું)|எப்போது|எங்கே|வந்த|வந்ததா|\b(?:kab tak|kahan|pahuncha)\b/u.test(words);
  const [consent, payment, extra] = words.split(/\s+(?:અને|और|आणि|மற்றும்|and)\s+/u);
  const placeOrder = /^(?:હા |બરાબર )?(?:(?:ઓર્ડર|ઑર્ડર) )?(?:મોકલી દો|મોકલો|કન્ફર્મ કરો|પુષ્ટિ કરો)$|^(?:हो |ठीक आहे )?(?:ऑर्डर )?(?:पाठवा|पुष्टी करा|कन्फर्म करा|निश्चित करा)$|^(?:ஆம் |சரி )?(?:ஆர்டரை )?(?:அனுப்புங்கள்|உறுதி செய்யுங்கள்)$/u;
  const chargeRoom = /^(?:તે |આ રકમ )?રૂમના બિલમાં (?:ઉમેરી દો|ઉમેરો)$|^(?:इसे |रकम )?(?:कमरे के|रूम के) बिल में (?:जोड़ दो|जोड़ दें|जोड़ दीजिए)$|^(?:(?:हे|रक्कम|ती) )?(?:खोलीच्या|रूमच्या) बिलात (?:जोडा|टाका)$|^(?:இதை )?அறைக்? கட்டணத்தில் (?:சேர்க்கவும்|சேருங்கள்)$/u;
  const compound = allowed && !extra && Boolean(payment && chargeRoom.test(payment) && (placeOrder.test(consent) || approval.test(consent)));
  const quote = /(?:इन सब|इनका|इसका|कुल|टोटल|सभी|एकूण|सगळ्यांच|કુલ|આ બધ|மொத்த|இதெல்லாம்|\b(?:in sab|kitna)\b)/u.test(words) &&
    /कितन|होगा|बताइ|किती|કેટલ|எவ்வளவு|\bkitna\b/u.test(words) && !bill;
  const information = {
    breakfast: /નાસ્તો|नाश्ता|न्याहारी|காலை உணவு|\bbreakfast\b/u.test(words) &&
      /કેટલા વાગ્યે|ક્યારે|સમય|कब|कितने बजे|किती वाजता|वेळ|எப்போது|மணிக்கு|\b(?:time|when|hours)\b/u.test(words),
    greeting: /^(?:नमस्ते|नमस्कार|નમસ્તે|નમસ્કાર|வணக்கம்|namaste|namaskar)\b/u.test(words) || /^(?:नमस्ते|नमस्कार|નમસ્તે|નમસ્કાર|வணக்கம்)(?: |$)/u.test(words),
    wifi: /\bwi fi\b|वाई फाई|वाईफाई|वायफाय|વાઇ ફાઇ|વાઈ ફાઈ|வை ஃபை|வைபை/u.test(words),
    checkout: /(?:चेकआउट|चेक आउट|ચેકઆઉટ|ચેક આઉટ|செக் அவுட்|\bcheckout\b)/u.test(words) &&
      /(?:कितने बजे|किस समय|समय|किती वाजता|वेळ|કેટલા વાગ્યે|સમય|எத்தனை மணிக்கு|நேரம்|\b(?:time|when)\b)/u.test(words),
  };
  const cancelOrder = allowed && /^(?:कृपया )?(?:(?:यह|इस|मेरा|मेरे|ये|वह) )?(?:ऑर्डर|आर्डर|order)(?: को)? (?:रद्द|कैंसल|कैंसिल) (?:करो|करें|कर दो|कर दें|कर दीजिए|कीजिए|करना है)$/u.test(words);
  const worker = /पैक|पॅक|પેક|பேக்|பொதி/u.test(words) ||
    order && /તૈયાર કરવા|શું જોઈએ|શું મૂકવું|તૈયારીની યાદી|तयार करायला|தயார் செய்ய/u.test(words) ? 'what to pack' :
    /शिफ्ट|पाली|શિફ્ટ|பணி நேர/u.test(words) ? 'shift overview' :
    /लंबित|प्रतीक्षा|कतार|પ્રતીક્ષા|બાકી વિનંતી|நிலுவை கோரிக்கை|காத்திருக்கும்/u.test(words) ? 'waiting requests' :
    /कम सामान|गायब|कमी सामान|ખૂટતી વસ્તુ|காணாமல்|பொருள் குறை/u.test(words) ? 'missing items' :
    /मेंटेनेंस|रखरखाव|देखभाल|જાળવણી|பராமரிப்பு/u.test(words) ? 'maintenance requests' :
    /रोबोट|રોબોટ|ரோபோ/u.test(words) ? /तैयार|उपलब्ध|खाली|તૈયાર|ઉપલબ્ધ|தயார்/u.test(words) ? 'which robots are available' : 'robot status' :
    delivery ? 'delivery status' : undefined;
  return { words, canonical, rooms, localized, information, delivery, collection, compound, quote, worker, cancelOrder, roomChargeQuestion,
    addedCharge: bill && /(?:કેટલા રૂપિયા|કેટલી રકમ).*ઉમેરા|कितने.*जोड़े|किती.*जोडले|எவ்வளவு.*சேர்க்கப்பட்டது|\b(?:what|how much) (?:was|has been) added\b/u.test(words),
    orderLookup: order && /શું છે|કયો છે|વિગત|क्या है|काय (?:काय )?आहे|कोणत्या वस्तू|என்ன|\bwhat(?:s| is) in (?:(?:the|my|our|this) )?(?:order|room \d+ order)\b/u.test(words),
    preparationPriority: order && /सगळ्यात आधी|सर्वप्रथम|प्रथम.*तयार|which order .*first|कौन सा ऑर्डर पहले|ઓર્ડર.*પહેલાં|முதலில்.*ஆர்டர்/u.test(words),
    groundQueue: order && /\bground floor\b|ग्राउंड फ्लोअर|तळमजल|भूतल|ગ્રાઉન્ડ ફ્લોર|தரை தளம்/u.test(words) &&
      /किती|बाकी|प्रतीक्ष|कितने|लंबित|બાકી|કેટલા|எத்தனை|நிலுவை|\b(?:pending|waiting|how many|queue)\b/u.test(words),
    orderingHelp: /(?:એપ|app).*(?:આવડતી નથી|નથી આવડતી|નથી આવડતું)|(?:ऐप|app).*(?:नहीं आता|नहीं आती)|\b(?:dont|do not) know how to (?:use|order)\b/u.test(words),
    bill: roomCharge ? 'room-charge' : itemized ? 'itemized' : balance ? 'balance' : undefined,
    roomInfo: /जानकारी|विवरण|माहिती|વિગત|માહિતી|தகவல்|விவரம்|\b(?:room (?:info|information|details)|(?:details|information) (?:for|about)|is room \d+ occupied)\b/u.test(words) && !bill,
    confirmation: allowed && (localized || /\b(?:haan|han|theek hai|karo|kar do|kar dijiye)\b/u.test(words)) ?
      serviceApproval.test(words) ? 'service' : approval.test(words) ?
      order || /भेज/u.test(words) ? 'order' : 'action' : undefined : undefined } as const;
}
