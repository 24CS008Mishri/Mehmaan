import { defaultCatalog } from '../inventory';
import type { Notice } from '../workforce';
import { defaultNotificationLocale, type NotificationLocale } from '../voice/notification-languages';
import { translate } from './language';

const phrases = {
  assignment: ["New service request. Accept it to begin preparation.", "नया सेवा अनुरोध। तैयारी शुरू करने के लिए इसे स्वीकार करें।", "નવી સેવા વિનંતી. તૈયારી શરૂ કરવા તેને સ્વીકારો."],
  reassigned: ["Service request reassigned to you.", "सेवा अनुरोध अब आपको सौंपा गया है।", "સેવા વિનંતી હવે તમને સોંપવામાં આવી છે."],
  modified: ["Order updated. Review the current items.", "ऑर्डर बदला गया है। मौजूदा सामान देखें।", "ઓર્ડર બદલાયો છે. હાલની વસ્તુઓ તપાસો."],
  cancelled: ["Order cancelled.", "ऑर्डर रद्द कर दिया गया है।", "ઓર્ડર રદ થયો છે."],
  accepted: ["Task accepted.", "कार्य स्वीकार किया गया है।", "કાર્ય સ્વીકારાયું છે."],
  completed: ["Task completed.", "कार्य पूरा हो गया है।", "કાર્ય પૂર્ણ થયું છે."],
  acceptance: ["Acceptance deadline missed.", "स्वीकार करने की समय सीमा बीत गई है।", "સ્વીકારવાની સમયમર્યાદા પૂરી થઈ ગઈ છે."],
  overdue: ["Service request overdue.", "सेवा अनुरोध की समय सीमा बीत गई है।", "સેવા વિનંતીની સમયમર્યાદા પૂરી થઈ ગઈ છે."],
  warning: ["Service deadline approaching.", "सेवा की समय सीमा नज़दीक है।", "સેવાની સમયમર્યાદા નજીક છે."],
  pickup: ["Robot dispatched to the pickup station.", "रोबोट सामान लेने के स्टेशन की ओर जा रहा है।", "રોબોટ સામાન લેવા સ્ટેશન તરફ જઈ રહ્યો છે."],
  ready: ["Robot has arrived and is waiting to be loaded.", "रोबोट आ गया है और सामान रखने का इंतज़ार कर रहा है।", "રોબોટ આવી ગયો છે અને સામાન મૂકવાની રાહ જોઈ રહ્યો છે."],
  loaded: ["Loading confirmed. Delivery in progress.", "सामान रख दिया गया है। डिलीवरी जारी है।", "સામાન મૂકાઈ ગયો છે. ડિલિવરી ચાલુ છે."],
  arrived: ["Robot arrived at the guest room.", "रोबोट अतिथि के कमरे तक पहुँच गया है।", "રોબોટ મહેમાનના રૂમ સુધી પહોંચી ગયો છે."],
  recovery: ["Robot delivery interrupted.", "रोबोट की डिलीवरी बीच में रुक गई है।", "રોબોટની ડિલિવરી વચ્ચે અટકી ગઈ છે."],
  collected: ["Guest collected the delivery.", "अतिथि ने सामान ले लिया है।", "મહેમાને સામાન લઈ લીધો છે."],
  released: ["Request returned to the department queue.", "अनुरोध विभाग की सूची में वापस भेज दिया गया है।", "વિનંતી વિભાગની યાદીમાં પાછી મોકલાઈ છે."],
  emergency: ["Emergency service ticket.", "आपातकालीन सेवा अनुरोध।", "કટોકટીની સેવા વિનંતી."],
  urgent: ["High-priority service ticket.", "उच्च प्राथमिकता का सेवा अनुरोध।", "ઉચ્ચ પ્રાથમિકતાની સેવા વિનંતી."],
  ticket: ['New service ticket.', 'नया सेवा अनुरोध।', 'નવી સેવા વિનંતી.'],
  reminder: ["Pending task reminder.", "लंबित कार्य का अनुस्मारक।", "બાકી કાર્યનું રિમાઇન્ડર."],
  dutyDue: ["Task deadline approaching.", "कार्य की समय सीमा नज़दीक है।", "કાર્યની સમયમર્યાદા નજીક છે."],
  dutyOverdue: ["Task overdue.", "कार्य की समय सीमा बीत गई है।", "કાર્યની સમયમર્યાદા પૂરી થઈ ગઈ છે."],
  reception: ["Reception instructions.", "रिसेप्शन के निर्देश।", "રિસેપ્શનની સૂચનાઓ."],
  shiftStart: ["Shift started.", "शिफ्ट शुरू हुई।", "શિફ્ટ શરૂ થઈ."],
  shiftEnd: ["Shift ended.", "शिफ्ट समाप्त हुई।", "શિફ્ટ પૂરી થઈ."],
  legacy: ["Service notification.", "सेवा सूचना।", "સેવાની સૂચના."],
} as const;

const labels = {
  'en-IN': ['Room', 'Robot'],
  'hi-IN': ['कमरा नंबर', 'रोबोट'],
  'gu-IN': ['રૂમ નંબર', 'રોબોટ'],
} as const;
const localIndex = { 'en-IN': 0, 'hi-IN': 1, 'gu-IN': 2 } as const;
const catalog = new Map(defaultCatalog.map(item => [item.id, item]));
const translations = new Map<string, Promise<string | undefined>>();

const identifiers = /\b[A-Za-z][A-Za-z\d]*[-_](?=[A-Za-z\d_-]*\d)[A-Za-z\d_-]+\b|[\p{Nd}]+(?:[,.][\p{Nd}]+)*/gu;

async function translated(text: string, locale: NotificationLocale, signal: AbortSignal, cache = false,
  source: NotificationLocale = defaultNotificationLocale) {
  if (source === locale) return text;
  if (!cache) {
    const result = await translate(text, source, locale, signal);
    const tokens = (input: string) => JSON.stringify((input.match(identifiers) ?? []).sort());
    return result && tokens(result) === tokens(text) ? result : undefined;
  }
  const key = JSON.stringify([locale, text]);
  const existing = translations.get(key);
  if (existing) return existing;
  if (translations.size >= 512) {
    const oldest = translations.keys().next().value;
    if (oldest) translations.delete(oldest);
  }
  const pending = translate(text, 'en-IN', locale, AbortSignal.timeout(2000)).then(value => {
    if (!value) setTimeout(() => {
      if (translations.get(key) === pending) translations.delete(key);
    }, 60_000).unref();
    return value;
  });
  translations.set(key, pending);
  return pending;
}

export async function renderWorkerNotice(notice: Notice, requested: NotificationLocale, signal: AbortSignal): Promise<NonNullable<Notice['presentation']>> {
  const content = notice.content;
  const event = content?.event;
  const phrase = event && Object.hasOwn(phrases, event) ? phrases[event as keyof typeof phrases] : phrases.legacy;
  const fallback = { title: phrase[0], text: notice.text, locale: defaultNotificationLocale };
  if (requested === defaultNotificationLocale && (!content?.detailLocale || content.detailLocale === requested)) return fallback;
  const local = Object.hasOwn(localIndex, requested) ? requested as keyof typeof localIndex : undefined;
  const render = (value: string, cache = false) => translated(value, requested, signal, cache);
  const [title, room, robot, detail, items] = await Promise.all([
    local ? phrase[localIndex[local]] : render(phrase[0], true),
    content?.room && (local ? labels[local][0] : render(labels['en-IN'][0], true)),
    content?.robot && (local ? labels[local][1] : render(labels['en-IN'][1], true)),
    content ? content.detail && translated(content.detail, requested, signal, false, content.detailLocale) : render(notice.text),
    Promise.all((content?.items ?? []).map(async item => {
      const known = catalog.get(item.itemId);
      const name = requested === 'hi-IN' ? known?.hindiName :
        requested === 'gu-IN' ? known?.aliases.find(alias => /^\p{Script=Gujarati}+(?:\s+\p{Script=Gujarati}+)*$/u.test(alias)) : undefined;
      const localized = name ?? await render(item.name, true);
      return `${item.quantity} × ${localized ?? item.name}`;
    })),
  ]);
  if (!title || content?.room && !room || content?.robot && !robot ||
      (!content || content.detail) && !detail) return fallback;
  const location = room ? `${room} ${content!.room}.` : '';
  const vehicle = robot ? `${robot} ${content!.robot}.` : '';
  return { title, text: [title, location, vehicle, items.join(', '), detail].filter(Boolean).join(' '), locale: requested };
}
