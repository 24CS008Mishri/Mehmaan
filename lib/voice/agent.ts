import type { Dispatch } from 'react';
import { hotel, localizedHotelFacts, type Room } from '../../workflows/guest-data/property-guide';
import type { Cmd, Phase } from '../../workflows/robotics/delivery-controller';
import { itemQuantities, validRoom } from '../order-details';
import { belongsToStay, chargeForOrder, currentStay, formatINR } from '../billing';
import { inventoryFor, isWhole, orderCatalog, type Inventory, type InventoryItem } from '../inventory';
import { needsRecovery, orderPhase, type Assignment, type Order, type Stock, type StoreAction, type StoreState } from '../operations';
import { interpretUtterance, type ParsedRequest } from './parse';
import { isUrgentEscalation, offlineEnglishTranslation } from './escalation-phrases';

type ReplyLanguage = Exclude<ParsedRequest['language'], 'unknown'>;
export type AgentAction = { type: 'store'; action: StoreAction } | { type: 'sim'; robotId: string; command: Cmd };

export interface AgentContext {
  state: StoreState;
  dispatch: Dispatch<StoreAction>;
  staffMode?: boolean;
  parsedRequest?: ParsedRequest;
  send?: (robotId: string, orderId: string, command: Cmd) => void;
  room?: string;
  makeId?: () => string;
  now?: () => Date;
  reviewOrder?: boolean;
}

export interface AgentResult {
  reply: string;
  replyLang: ReplyLanguage;
  actions: AgentAction[];
  draft?: Order;
}

const replies = {
  english: {
    room: 'Please choose room 1002, 2013, 3014, or 3005.',
    roomSelected: (room: Room) => `Room ${room} selected.`,
    item: 'I could not match that item to the menu.',
    stock: 'There is not enough stock for that order.',
    unavailable: 'The robot is unavailable right now.',
    missing: 'I could not find a matching delivery for that room.',
    escalate: 'I’ll let the manager know. The manager will respond.',
    ordered: (price: string) => `The hotel received your order. ${price ? `Total ${price}. Please choose how to pay.` : 'Your order is complimentary.'}`,
    closed: 'This stay has checked out. Start a new stay from Checkout to place an order.',
    paymentChoice: 'waiting for your payment choice',
    cancelled: 'Your order has been cancelled.',
    interrupted: 'Staff need to check this delivery. Last known status',
    recalled: 'I’ve asked the robot to return to the desk.',
    amended: (room: Room) => `I’ve sent the room change to ${room}.`,
    status: (phase: string) => `Delivery status: ${phase}.`,
    info: (fact: string) => fact,
    checkIn: (time: string) => `Check-in is at ${time}.`,
    checkOut: (time: string) => `Checkout is at ${time}.`,
  },
  hindi: {
    room: 'कृपया कमरा 1002, 2013, 3014 या 3005 चुनें।',
    roomSelected: (room: Room) => `कमरा ${room} चुन लिया है।`,
    item: 'यह सामान मेनू में नहीं मिला।',
    stock: 'इस ऑर्डर के लिए स्टॉक कम है।',
    unavailable: 'रोबोट अभी उपलब्ध नहीं है।',
    missing: 'इस कमरे की डिलीवरी नहीं मिली।',
    escalate: 'मैं मैनेजर को बता देता हूँ।',
    ordered: (price: string) => `होटल को आपका ऑर्डर मिल गया है। ${price ? `कुल ${price}। भुगतान का तरीका चुनें।` : 'यह ऑर्डर मुफ़्त है।'}`,
    closed: 'इस कमरे का चेकआउट हो चुका है। नया ऑर्डर देने के लिए नई बुकिंग शुरू करें।',
    paymentChoice: 'भुगतान का तरीका चुनने की प्रतीक्षा में',
    cancelled: 'आपका ऑर्डर रद्द कर दिया गया है।',
    interrupted: 'स्टाफ को यह डिलीवरी जाँचनी है। पिछली स्थिति',
    recalled: 'मैंने रोबोट को रिसेप्शन पर लौटने को कहा है।',
    amended: (room: Room) => `मैंने कमरा ${room} में भेजने का निर्देश दिया है।`,
    status: (phase: string) => `डिलीवरी की स्थिति: ${phase}।`,
    info: (fact: string) => `होटल की जानकारी: ${fact}`,
    checkIn: (time: string) => `चेक-इन का समय ${time} है।`,
    checkOut: (time: string) => `चेकआउट का समय ${time} है।`,
  },
  gujarati: {
    room: 'કૃપા કરીને રૂમ 1002, 2013, 3014 અથવા 3005 પસંદ કરો.',
    roomSelected: (room: Room) => `રૂમ ${room} પસંદ કર્યો છે.`,
    item: 'આ વસ્તુ મેનુમાં મળી નથી.',
    stock: 'આ ઓર્ડર માટે પૂરતો સ્ટોક નથી.',
    unavailable: 'રોબોટ અત્યારે ઉપલબ્ધ નથી.',
    missing: 'આ રૂમની ડિલિવરી મળી નથી.',
    escalate: 'હું મેનેજરને જણાવી દઉં છું.',
    ordered: (price: string) => `હોટેલને તમારો ઓર્ડર મળી ગયો છે. ${price ? `કુલ ${price}. ચુકવણીની રીત પસંદ કરો.` : 'આ ઓર્ડર મફત છે.'}`,
    closed: 'આ રૂમનું ચેકઆઉટ થઈ ગયું છે. નવો ઓર્ડર આપવા માટે નવો રોકાણ શરૂ કરો.',
    paymentChoice: 'ચુકવણીની રીત પસંદ કરવાની રાહમાં',
    cancelled: 'તમારો ઓર્ડર રદ કરવામાં આવ્યો છે.',
    interrupted: 'સ્ટાફે આ ડિલિવરી તપાસવાની છે. છેલ્લી સ્થિતિ',
    recalled: 'મેં રોબોટને રિસેપ્શન પર પાછા આવવા કહ્યું છે.',
    amended: (room: Room) => `મેં રૂમ ${room} માટે ફેરફાર મોકલ્યો છે.`,
    status: (phase: string) => `ડિલિવરીની સ્થિતિ: ${phase}.`,
    info: (fact: string) => `હોટેલની માહિતી: ${fact}`,
    checkIn: (time: string) => `ચેક-ઇનનો સમય ${time} છે.`,
    checkOut: (time: string) => `ચેકઆઉટનો સમય ${time} છે.`,
  },
  hinglish: {
    room: 'Please room 1002, 2013, 3014 ya 3005 chuniye.',
    roomSelected: (room: Room) => `Room ${room} select ho gaya hai.`,
    item: 'Yeh item menu mein nahi mila.',
    stock: 'Is order ke liye stock kam hai.',
    unavailable: 'Robot abhi available nahi hai.',
    missing: 'Is room ki delivery nahi mili.',
    escalate: 'Main manager ko bata deta hoon.',
    ordered: (price: string) => `Hotel ko aapka order mil gaya hai. ${price ? `Total ${price}. Payment ka tareeka chuniye.` : 'Yeh order complimentary hai.'}`,
    closed: 'Is room ka checkout ho gaya hai. Naya order dene ke liye Checkout se naya stay shuru kijiye.',
    paymentChoice: 'payment ka tareeka chunne ka intezaar',
    cancelled: 'Aapka order cancel ho gaya hai.',
    interrupted: 'Staff ko delivery check karni hai. Pichhla status',
    recalled: 'Maine robot ko front desk lautne ko kaha hai.',
    amended: (room: Room) => `Room ${room} ka change bhej diya hai.`,
    status: (phase: string) => `Delivery status: ${phase}.`,
    info: (fact: string) => `Hotel ki jaankari: ${fact}`,
    checkIn: (time: string) => `Check-in ${time} par hai.`,
    checkOut: (time: string) => `Checkout ${time} par hai.`,
  },
};

const phaseLabels: Record<Phase | 'CANCELLED' | 'PREPARING', Record<ReplyLanguage, string>> = {
  QUEUED: { english: 'waiting for staff assignment', hindi: 'स्टाफ से रोबोट तय होने की प्रतीक्षा में', gujarati: 'સ્ટાફ રોબોટ પસંદ કરે તેની રાહમાં', hinglish: 'staff assignment ka intezaar' },
  COLLECTING: { english: 'waiting for loading', hindi: 'सामान रखा जा रहा है', gujarati: 'સામાન મૂકવાની રાહમાં', hinglish: 'loading ka intezaar' },
  PREPARING: { english: 'loaded and preparing to leave', hindi: 'सामान रख दिया गया है और रोबोट निकलने की तैयारी में है', gujarati: 'સામાન મૂકાઈ ગયો છે અને રોબોટ નીકળવાની તૈયારીમાં છે', hinglish: 'loading ho gayi hai aur robot nikalne ki taiyaari mein hai' },
  EN_ROUTE: { english: 'on the way', hindi: 'रास्ते में', gujarati: 'રસ્તામાં', hinglish: 'raaste mein' },
  ARRIVED: { english: 'at your room', hindi: 'कमरे पर पहुँच गई है', gujarati: 'રૂમ પર પહોંચી છે', hinglish: 'room par pahunch gayi hai' },
  RETURNING: { english: 'returning to the desk', hindi: 'रिसेप्शन लौट रहा है', gujarati: 'રિસેપ્શન પર પાછો ફરે છે', hinglish: 'front desk laut raha hai' },
  RECALLED: { english: 'recalled', hindi: 'वापस बुलाया गया है', gujarati: 'પાછો બોલાવ્યો છે', hinglish: 'wapas bulaya gaya hai' },
  PARKING: { english: 'parking at the desk', hindi: 'रिसेप्शन पर रुक रहा है', gujarati: 'રિસેપ્શન પર ઊભો રહી રહ્યો છે', hinglish: 'front desk par park ho raha hai' },
  DONE: { english: 'delivered', hindi: 'सामान पहुँचा दिया गया है', gujarati: 'સામાન પહોંચાડ્યો છે', hinglish: 'delivery ho gayi' },
  AT_DESK: { english: 'back at the desk', hindi: 'रिसेप्शन पर लौट आया है', gujarati: 'રિસેપ્શન પર પાછો આવ્યો છે', hinglish: 'front desk par laut aaya hai' },
  CANCELLED: { english: 'cancelled', hindi: 'रद्द', gujarati: 'રદ', hinglish: 'cancel ho gaya hai' },
};

const amendable = ['QUEUED', 'COLLECTING', 'EN_ROUTE'];
const recallable = [...amendable, 'ARRIVED'];

const staffReplies = {
  english: {
    only: 'Switch to Staff mode to use that command.',
    delivered: (room: Room) => `Order for room ${room} marked delivered.`,
    empty: 'No pending orders.',
    pending: 'Pending orders',
    room: 'Room',
    item: 'Which menu item should I check?',
    stock: (name: string, quantity: number) => `${name}: ${quantity} in stock.`,
  },
  hindi: {
    only: 'इस कमांड के लिए स्टाफ मोड चुनें।',
    delivered: (room: Room) => `कमरा ${room} का ऑर्डर डिलीवर हो गया है।`,
    empty: 'कोई ऑर्डर बाकी नहीं है।',
    pending: 'बाकी ऑर्डर',
    room: 'कमरा',
    item: 'मेनू में किस सामान का स्टॉक देखना है?',
    stock: (name: string, quantity: number) => `${name} का स्टॉक ${quantity} है।`,
  },
  gujarati: {
    only: 'આ કમાન્ડ માટે સ્ટાફ મોડ પસંદ કરો.',
    delivered: (room: Room) => `રૂમ ${room}નો ઓર્ડર પહોંચ્યો તરીકે નોંધ્યો છે.`,
    empty: 'કોઈ ઓર્ડર બાકી નથી.',
    pending: 'બાકી ઓર્ડર',
    room: 'રૂમ',
    item: 'મેનુની કઈ વસ્તુનો સ્ટોક તપાસું?',
    stock: (name: string, quantity: number) => `${name}નો સ્ટોક ${quantity} છે.`,
  },
  hinglish: {
    only: 'Is command ke liye Staff mode select kijiye.',
    delivered: (room: Room) => `Room ${room} ka order delivered mark kar diya hai.`,
    empty: 'Koi order pending nahi hai.',
    pending: 'Pending orders',
    room: 'Room',
    item: 'Kis menu item ka stock check karoon?',
    stock: (name: string, quantity: number) => `${name} ka stock ${quantity} hai.`,
  },
};

function itemLabel(item: InventoryItem | undefined, language: ReplyLanguage) {
  return (language === 'hindi' ? item?.hindiName : language === 'hinglish' ? item?.aliases[0] : item?.englishName) ?? item?.englishName ?? '';
}

type OrderQuote = { error: 'item' | 'stock' } | { units: string[]; total: number; remainingStock: Stock };

export function quoteOrder(items: ParsedRequest['items'], stock: Stock, inventory = inventoryFor({ stock })): OrderQuote {
  if (!items.length) return { error: 'item' };
  const quantities = new Map<string, number>();
  for (const { id, qty } of items) {
    const item = inventory.items[id];
    if (item?.availability !== 'active' || item.pricePending || !Number.isSafeInteger(qty) || qty <= 0) return { error: 'item' };
    quantities.set(id, (quantities.get(id) ?? 0) + qty);
  }
  const remainingStock: Stock = {};
  const units: string[] = [];
  let totalPaise = 0;
  for (const [id, qty] of quantities) {
    const item = inventory.items[id];
    const available = item.quantity;
    if (!Number.isSafeInteger(available) || available < qty) return { error: 'stock' };
    remainingStock[id] = available - qty;
    totalPaise += item.pricePaise * qty;
    for (let index = 0; index < qty; index++) units.push(id);
  }
  return isWhole(totalPaise) ? { units, total: totalPaise / 100, remainingStock } : { error: 'item' };
}

const reviewCopy: Record<ReplyLanguage, string> = {
  english: 'Please review the items and total before placing your order.',
  hinglish: 'Order place karne se pehle items aur total check kijiye.',
  hindi: 'ऑर्डर देने से पहले सामान और कुल राशि जाँच लें।',
  gujarati: 'ઓર્ડર આપતા પહેલાં વસ્તુઓ અને કુલ રકમ તપાસો.',
};

export function answerHotelQuestion(text: string, language: ReplyLanguage): string | undefined {
  const question = text.normalize('NFKC').toLowerCase();
  const copy = replies[language];
  const facts = language === 'hindi' || language === 'gujarati' ? localizedHotelFacts[language] : hotel;
  if (/late[\s-]*(?:check[\s-]*out)|(?:der se|देर से|મોડું).*(?:check|चेक|ચેક)/u.test(question)) return copy.info(facts.lateCheckout.join(' '));
  if (/check[\s-]*in|चेक[\s-]*इन|ચેક[\s-]*ઇન/u.test(question)) {
    return /fee|charge|price|early|cost|शुल्क|ફી/u.test(question) ? undefined : copy.checkIn(hotel.checkIn);
  }
  if (/check[\s-]*out|चेक[\s-]*आउट|ચેક[\s-]*આઉટ/u.test(question)) {
    return /fee|charge|price|cost|शुल्क|ફી/u.test(question) ? undefined : copy.checkOut(hotel.checkOut);
  }
  if (/password|पासवर्ड|પાસવર્ડ|speed|fast|mbps|open|close|hours|fee|fare|price|charge|कब|कितने बजे|ક્યારે|કેટલા વાગ્યે/u.test(question)) return undefined;
  if (/wi[\s-]*fi|वाई[\s-]*फाई|વાઈ[\s-]*ફાઈ/u.test(question)) return copy.info(hotel.wifi.network);
  if (/facilities|amenities|सुविधा|સુવિધા/u.test(question)) return copy.info(facts.facilities.join(', '));
  if (/temple|mandir|मंदिर|મંદિર/u.test(question)) return copy.info(facts.nearbyTemple);
  if (/restaurant|रेस्तरां|રેસ્ટોર/u.test(question)) return copy.info(facts.nearbyRestaurants.join('; '));
  if (/auto|rickshaw|रिक्शा|રિક્ષા|રિક્શા/u.test(question)) return copy.info(facts.autoRickshawOptions.join(' '));
}

export function handleUtterance(text: string, ctx: AgentContext): AgentResult {
  const inventory: Inventory = inventoryFor(ctx.state);
  const tokens: string[] = text.toLowerCase().match(/[a-z0-9_-]+/g) ?? [];
  const explicit = ctx.state.orders.find(({ id }) =>
    tokens.some((token, index) => token === id.toLowerCase() && (/[-_\d]/u.test(token) || tokens[index - 1] === 'id')),
  );
  const reference = explicit?.id.toLowerCase() ?? tokens.find((token) =>
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$|^demo-order-\d+$/u.test(token));
  const local = interpretUtterance(reference ? text.toLowerCase().replace(reference, '') : text, orderCatalog(inventory));
  const { mentionedRooms, isRoomOnly } = local;
  const request = reference ? local.request : ctx.parsedRequest ?? local.request;
  const replyLang = request.language === 'unknown' ? 'english' : request.language;
  const copy = replies[replyLang];
  const actions: AgentAction[] = [];
  const result = (reply: string): AgentResult => ({ reply, replyLang, actions });
  const room = validRoom(request.room || (mentionedRooms.length ? undefined : ctx.room));
  if (isRoomOnly) return result(room ? copy.roomSelected(room) : copy.room);
  const now = () => (ctx.now?.() ?? new Date()).toISOString();

  function update(action: StoreAction) {
    ctx.dispatch(action);
    actions.push({ type: 'store', action });
  }

  function send(order: Order, assignment: Assignment, command: Cmd) {
    if (!ctx.send) return false;
    try {
      ctx.send(assignment.robotId, order.id, command);
    } catch {
      return false;
    }
    actions.push({ type: 'sim', robotId: assignment.robotId, command });
    return true;
  }

  function status(order: Order) {
    if (chargeForOrder(ctx.state.billing, order.id)?.status === 'choice') return copy.paymentChoice;
    if (!ctx.staffMode && orderPhase(order.phase) !== 'CANCELLED' &&
        (order.collected || ['RETURNING', 'PARKING'].includes(orderPhase(order.phase)))) return phaseLabels.DONE[replyLang];
    const phase = order.phase === 'COLLECTING' && order.assignment?.loadConfirmed ? 'PREPARING' : orderPhase(order.phase);
    const label = phaseLabels[phase as keyof typeof phaseLabels]?.[replyLang] ?? order.phase;
    return needsRecovery(order) ? `${copy.interrupted}: ${label}` : label;
  }

  function escalate() {
    update({
      type: 'ADD_ESCALATION',
      escalation: {
        originalText: text,
        englishTranslation: offlineEnglishTranslation(text, request.language),
        room: room ?? '',
        urgency: isUrgentEscalation(text) ? 'high' : request.urgency,
        status: 'Open',
        createdAt: now(),
      },
    });
    return result(copy.escalate);
  }

  switch (request.intent) {
    case 'availability': {
      if (!request.items.length) return result(copy.item);
      const messages = {
        english: ['Available', 'Unavailable'],
        hindi: ['उपलब्ध है', 'उपलब्ध नहीं है'],
        gujarati: ['ઉપલબ્ધ છે', 'ઉપલબ્ધ નથી'],
        hinglish: ['Available hai', 'Available nahi hai'],
      }[replyLang];
      return result(request.items.map(({ id, qty }) => {
        const item = inventory.items[id];
        const available = item?.availability === 'active' && item.quantity >= qty;
        return `${itemLabel(item, replyLang) || id} — ${messages[available ? 0 : 1]}.`;
      }).join(' '));
    }
    case 'order': {
      if (!room) return result(copy.room);
      const stay = currentStay(ctx.state.billing, room);
      if (stay.checkedOutAt) return result(copy.closed);
      const quote = quoteOrder(request.items, ctx.state.stock, inventory);
      if ('error' in quote) return result(copy[quote.error]);
      const id = ctx.makeId?.() ?? crypto.randomUUID();
      if (ctx.state.orders.some((existing) => existing.id === id)) return result(copy.unavailable);
      const order = {
        id, room, stayId: stay.id, items: quote.units, total: quote.total, phase: 'QUEUED', eta: '—', createdAt: now(),
      };
      if (ctx.reviewOrder && !ctx.staffMode) return { ...result(reviewCopy[replyLang]), draft: order };
      update({ type: 'PLACE_ORDER', order });
      return result(copy.ordered(quote.total ? formatINR(Math.round(quote.total * 100)) : ''));
    }
    case 'cancel':
    case 'change_room':
    case 'status': {
      const changing = request.intent === 'change_room';
      const source = changing ? validRoom(mentionedRooms.length > 1 ? mentionedRooms[0] : ctx.room) : room;
      if (reference && !explicit) return result(copy.missing);
      if ((!explicit && !source) || (changing && !validRoom(request.room))) return result(copy.room);
      const eligible = changing ? amendable : request.intent === 'cancel' ? recallable : undefined;
      const candidates = explicit ? [explicit] : [...ctx.state.orders].reverse();
      const guestRoom = validRoom(ctx.room) ?? source ?? validRoom(explicit?.room);
      const order = candidates.find((entry) =>
        (ctx.staffMode
          ? explicit || entry.room === source
          : guestRoom && belongsToStay(ctx.state.billing, entry, guestRoom) &&
            (explicit || source === guestRoom || entry.room === source)) &&
        (!eligible || eligible.includes(orderPhase(entry.phase))) &&
        (request.intent !== 'cancel' || !entry.collected) &&
        (changing || request.items.every(({ id, qty }) => (itemQuantities(entry.items).get(id) ?? 0) >= qty)),
      );
      if (!order) return result(copy.missing);
      if (request.intent === 'status') return result(copy.status(status(order)));
      const live = order.assignment && !order.assignment.interrupted ? order.assignment : undefined;
      if (request.intent === 'cancel') {
        if (live && !send(order, live, { cmd: 'recall', task_id: live.id })) return result(copy.unavailable);
        update({ type: 'CANCEL_ORDER', id: order.id, at: now() });
        return result(live ? `${copy.cancelled} ${copy.recalled}` : copy.cancelled);
      }
      const destination = validRoom(request.room)!;
      if (live && !send(order, live, { cmd: 'amend', task_id: live.id, new_room: destination })) return result(copy.unavailable);
      update({ type: 'CHANGE_ROOM', id: order.id, room: destination });
      return result(copy.amended(destination));
    }
    case 'hotel_info': {
      const answer = answerHotelQuestion(text, replyLang);
      return answer ? result(answer) : escalate();
    }
    case 'unknown':
      if (!text.trim()) return result(copy.item);
      return escalate();
    case 'complaint':
      return escalate();
    case 'staff_delivered':
    case 'staff_pending':
    case 'staff_stock': {
      const staff = staffReplies[replyLang];
      if (!ctx.staffMode) return result(staff.only);
      if (request.intent === 'staff_stock') {
        if (!request.items.length) return result(staff.item);
        return result(request.items.map(({ id }) => {
          const item = inventory.items[id];
          return item ? staff.stock(itemLabel(item, replyLang), item.quantity) : staff.item;
        }).join(' '));
      }

      const pending = ctx.state.orders.filter((order) =>
        recallable.includes(orderPhase(order.phase)) || needsRecovery(order));
      if (request.intent === 'staff_pending') {
        const matching = mentionedRooms.length ? pending.filter((order) => order.room === request.room) : pending;
        if (mentionedRooms.length && !request.room) return result(copy.room);
        if (!matching.length) return result(staff.empty);
        const lines = matching.map((order) => {
          const items = order.lines?.map(({ name, quantity }) => `${quantity} × ${name}`).join(', ') ??
            order.items.map((id) => itemLabel(inventory.items[id], replyLang) || id).join(', ');
          return `${staff.room} ${order.room}: ${items}, ${status(order)}.`;
        });
        return result(`${staff.pending}:\n${lines.join('\n')}`);
      }

      if (!room && !explicit) return result(reference ? copy.missing : copy.room);
      const order = (explicit ? [explicit] : pending.filter((order) => order.room === room)).find(
        (entry) => orderPhase(entry.phase) === 'ARRIVED' && !entry.collected && entry.assignment && !entry.assignment.interrupted,
      );
      if (!order) return result(copy.missing);
      const assignment = order.assignment!;
      if (!send(order, assignment, { cmd: 'complete', task_id: assignment.id })) return result(copy.unavailable);
      return result(staff.delivered(validRoom(order.room)!));
    }
  }
}
