import { hotel } from '../../workflows/guest-data/property-guide';
import { spokenNumber } from '../voice/parse';

const checkIn = /\bcheck[ -]?in\b/iu;
const checkOut = /\bcheck[ -]?out\b/iu;
const live = /\b(?:open|closed|opening|closing|hours|right now|still|currently|today|tonight|tomorrow|available|running|running late|on time|how long)\b/iu;
const dining = /\b(?:restaurants?|dining|dinner|lunch|places? to eat|eat nearby|food nearby|caf[eé]s?)(?!\p{L})/iu;
const transport = /\b(?:auto[ -]?rickshaws?|rickshaws?|taxis?|cabs?|transport|buses?|trains?)\b/iu;
const departure = /\b(?:stay (?:in (?:my|the) room )?(?:until|till|through|later|longer)|(?:keep|leave|vacate) (?:my|the) room|extend (?:my|our|the) (?:stay|checkout))\b/iu;
const requestedDeparture = /\b(?:stay (?:in (?:my|the) room )?(?:until|till|through)|keep (?:my|the) room (?:until|till)|(?:leave|check[ -]?out) (?:at|by)|(?:move|extend|push|delay) (?:my |our |the )?check[ -]?out (?:until|till|to))\s+(.+)/iu;
const shortFollowUp = /^(?:(?:it(?:'s| is) |(?:make it|how about|at|on|until) )?)\s*(?:today|tomorrow|(?:next )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b|eleven\b|twelve\b|morning\b|afternoon\b|evening\b|noon\b|midnight\b)/iu;
const namedDay = /\b(today|tomorrow|(?:next )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/giu;
const calendarDay = /\b\d{4}-\d{2}-\d{2}\b/gu;
const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const month = `(?:${monthNames.join('|')})`;
const monthDay = new RegExp(`\\b(?:${month} \\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}(?:st|nd|rd|th)? (?:of )?${month})(?: \\d{4})?\\b`, 'giu');
const policyOnly = /\b(?:policy|fees?|price|cost|charges?|how much|what if)\b/iu;
const question = /\?|\b(?:what|when|where|how|whether|can|could|do you|is there|are there|will|should|tell me|show me)\b/iu;

type CheckoutSlots = { day?: string; minute?: number };
export type CheckoutInquiry = CheckoutSlots & { expiresAt: number };
type Intent = 'check-in' | 'early-arrival' | 'checkout' | 'late-policy' | 'wifi' | 'wifi-password' | 'wifi-detail' |
  'breakfast' | 'amenities' | 'temple' | 'dining' | 'dining-live' | 'transport' | 'transport-live' | 'traffic' | 'weather';

function clock(text: string, assumedPeriod?: 'am' | 'pm') {
  const input = text.replace(/\b([ap])\s*\.\s*m\.?/giu, '$1m');
  if (/^noon\b/iu.test(input)) return 720;
  if (/^midnight\b/iu.test(input)) return 0;
  const match = /^(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?::(\d\d))?\b(?:\s*(am|pm)\b|\s+(?:in the )?(morning|afternoon|evening)\b)?/iu.exec(input);
  if (!match) return;
  const hour = spokenNumber(match[1].toLowerCase());
  const minute = Number(match[2] ?? 0);
  const part = match[4]?.toLowerCase();
  const period = match[3]?.toLowerCase() ?? (part ? part === 'morning' ? 'am' : 'pm' : assumedPeriod);
  if (hour === undefined || hour > 23 || minute > 59 || match[3] && (hour === 0 || hour > 12)) return;
  if (hour > 12 || hour === 0) return hour * 60 + minute;
  if (period) return ((hour % 12) + (period === 'pm' ? 12 : 0)) * 60 + minute;
}

function formatClock(minute: number) {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return `${hours % 12 || 12}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''} ${hours < 12 ? 'AM' : 'PM'}`;
}

export { clock as parseHotelClock, formatClock as formatHotelClock };

function requestedDay(value: string) {
  const days = [...new Set([...value.matchAll(namedDay), ...value.matchAll(calendarDay), ...value.matchAll(monthDay)]
    .map(([day]) => day.toLowerCase()))];
  if (days.length !== 1) return;
  const [day] = days;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) {
    const monthIndex = monthNames.findIndex((name) => day.includes(name.toLowerCase()));
    if (monthIndex === -1) return day;
    const [number, year] = day.match(/\d+/gu) ?? [];
    const maxDay = new Date(Date.UTC(Number(year ?? 2000), monthIndex + 1, 0)).getUTCDate();
    if (Number(number) < 1 || Number(number) > maxDay) return;
    return `${number} ${monthNames[monthIndex]}${year ? ` ${year}` : ''}`;
  }
  const date = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== day) return;
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(date);
}

function checkoutRequest(text: string, previous?: CheckoutInquiry): CheckoutSlots | undefined {
  const target = requestedDeparture.exec(text)?.[1];
  const followUp = previous && (shortFollowUp.test(text) || new RegExp(`^${monthDay.source}`, 'iu').test(text)) && text.length < 90;
  const directExtension = /\b(?:request|arrange|approve|need|want|can (?:i|we) (?:get|have))\b[^.?!]{0,45}\blate check[ -]?out\b/iu.test(text);
  const lateIntent = departure.test(text) && question.test(text) || directExtension ||
    Boolean(target && checkOut.test(text) && !policyOnly.test(text));
  if (!lateIntent && !followUp) return;
  const slotText = (target ?? (followUp ? text.replace(/^(?:it(?:'s| is) |(?:make it|how about|at|on|until) )/iu, '') : ''))
    .replace(/[?.!]+$/u, '').trim();
  const timeText = slotText.replace(new RegExp(`^(?:${namedDay.source}|${calendarDay.source}|${monthDay.source})\\s*(?:at\\s+)?`, 'iu'), '');
  const standard = clock(hotel.checkOut);
  const baseline = /\b(?:leave|vacate) (?:my|the) room at\s+(\d{1,2}|[a-z]+)(?:\s*(am|pm)\b)?/iu.exec(text);
  // An earlier bare hour following the stated morning checkout implies the next afternoon.
  const impliedAfternoon = standard !== undefined && standard < 720 && baseline &&
    spokenNumber(baseline[1].toLowerCase()) === Math.floor(standard / 60) && baseline[2]?.toLowerCase() !== 'pm' &&
    (spokenNumber(timeText.match(/^\w+/u)?.[0].toLowerCase()) ?? 24) < Math.floor(standard / 60);
  const minute = /\b(?:am|pm)\s+or\s+\d|\b(?:\d{1,2}|one|two|three|four)\s+or\s+(?:\d{1,2}|one|two|three|four)\b/iu.test(timeText)
    ? undefined : clock(timeText, impliedAfternoon ? 'pm' : undefined);
  const day = requestedDay(slotText) ?? requestedDay(text);
  return { day: day ?? (followUp && ![...text.matchAll(namedDay), ...text.matchAll(calendarDay), ...text.matchAll(monthDay)].length ? previous.day : undefined),
    minute: minute ?? (followUp && !timeText.trim() ? previous.minute : undefined) };
}

function topics(text: string): Intent[] {
  const intents = new Set<Intent>();
  const joined = text.replace(/\b([ap])\s*\.\s*m\b\.?/giu, '$1m');
  const clauses = joined.split(/[?!;]+|\.(?=\s|$)|,|\s+and\s+(?=(?:where|when|what|how|is|are|can|could|do|does|will|whether|tell|check|wifi|wi-fi|checkout|check-out|amenities|restaurants?|transport|traffic|weather)\b)/iu);
  const early = /\b(?:early|before (?:my |our |the )?check[ -]?in)\b/iu.test(text) &&
    /\b(?:arriv\w*|come|reach|check[ -]?in|room|hotel)\b/iu.test(text) || checkIn.test(text) &&
    /\b(?:arriv\w*|come|reach|wait|land\w*)\b/iu.test(text) && /\b(?:before|early|but|morning|directly|straight)\b/iu.test(text);
  if (early) intents.add('early-arrival');
  for (const clause of clauses) {
    if (/\bbreakfast\b|नाश्ता|નાસ્તો/iu.test(clause)) intents.add('breakfast');
    if (/\bwi[ -]?fi\b/iu.test(clause)) intents.add(/\bpassword\b/iu.test(clause) ? 'wifi-password' :
      /\b(?:speed|mbps|bandwidth)\b/iu.test(clause) ? 'wifi-detail' : 'wifi');
    if (!early && checkIn.test(clause) && !/\b(?:fee|charge|cost|confirm|complete)\b/iu.test(clause)) intents.add('check-in');
    if (/\blate[ -]+check[ -]?out\b/iu.test(clause)) intents.add('late-policy');
    else if (checkOut.test(clause) && /\b(?:when|time|hours?|standard|checkout time)\b/iu.test(clause)) intents.add('checkout');
    if (/\b(?:amenities|facilities|luggage storage|store (?:my |our )?(?:luggage|bags)|lift|elevator)\b/iu.test(clause)) intents.add('amenities');
    if (/\b(?:temple|mandir)\b/iu.test(clause) && !live.test(clause)) intents.add('temple');
    if (dining.test(clause)) intents.add(live.test(clause) && !/\b(?:somewhere|places?|recommendations?)\b/iu.test(clause) ? 'dining-live' : 'dining');
    if (transport.test(clause) && question.test(clause)) intents.add(live.test(clause) || /\b(?:book|order|arrange)\b/iu.test(clause) ? 'transport-live' : 'transport');
    if (/\btraffic\b/iu.test(clause) && question.test(clause)) intents.add('traffic');
    if (/\b(?:weather|forecast|rain(?:ing)?|temperature)\b/iu.test(clause) && question.test(clause)) intents.add('weather');
  }
  return [...intents];
}

export function guestInformation(text: string, previous?: CheckoutInquiry) {
  const request = checkoutRequest(text, previous);
  const intents = topics(text);
  if (!request && !intents.length) return;
  const answers: string[] = [];
  let unavailable = false;
  let clarification: CheckoutSlots | undefined;
  if (request) {
    answers.push(`Standard checkout is ${hotel.checkOut}.`);
    if (request.minute === undefined || !request.day) {
      clarification = request;
      answers.push(request.minute === undefined ? request.day ? `What time would you like to check out ${request.day}?` :
        'What day and time would you like to check out? Please include AM or PM.' : `Which day would you like to check out at ${formatClock(request.minute)}?`);
    } else if (request.minute > (clock(hotel.checkOut) ?? 0)) {
      const day = /^(?:today|tomorrow)$/iu.test(request.day) ? request.day : `on ${request.day}`;
      answers.push(`You're asking to stay until ${formatClock(request.minute)} ${day}. ${hotel.lateCheckout[0]} Reception can confirm availability and any applicable charge.`);
    } else {
      answers.push(`Your requested time, ${formatClock(request.minute)}, is within standard checkout hours. Reception can help if you're changing the departure date.`);
    }
  }
  for (const intent of intents) {
    switch (intent) {
      case 'early-arrival': answers.push(`Standard check-in is ${hotel.checkIn}. ${hotel.earlyCheckIn} Please contact reception to confirm room access.`); break;
      case 'check-in': answers.push(`Standard check-in is ${hotel.checkIn}.`); break;
      case 'checkout': if (!request) answers.push(`Standard checkout is ${hotel.checkOut}.`); break;
      case 'late-policy': if (!request) answers.push(`Standard checkout is ${hotel.checkOut}. ${hotel.lateCheckout.join(' ')}`); break;
      case 'wifi': answers.push(`The Wi-Fi network is ${hotel.wifi.network}.`); break;
      case 'wifi-password': answers.push(hotel.wifi.password); break;
      case 'wifi-detail': answers.push('I don’t have verified Wi-Fi speed information.'); unavailable = true; break;
      case 'breakfast': answers.push('Reception can confirm breakfast hours and whether breakfast is included with your booking.'); break;
      case 'amenities': answers.push(`Hotel amenities include ${hotel.facilities.join(', ')}.`); break;
      case 'temple': answers.push(hotel.nearbyTemple); break;
      case 'dining': answers.push(`The hotel guide lists ${hotel.nearbyRestaurants.join(' and ')}.`); break;
      case 'dining-live': answers.push('I don’t have live opening hours for that restaurant.'); unavailable = true; break;
      case 'transport': answers.push(hotel.autoRickshawOptions.join(' ')); break;
      case 'transport-live': answers.push('I can’t verify live transport availability or schedules.'); unavailable = true; break;
      case 'traffic': answers.push('I don’t have live traffic information.'); unavailable = true; break;
      case 'weather': answers.push('I don’t have live weather information.'); unavailable = true; break;
    }
  }
  if (unavailable) answers.push('Reception may be able to help you check before you leave.');
  return { spoken: answers.join(' '), clarification };
}
