import type { Dispatch } from 'react';
import type { EngineState, SimHandle } from '../../front-desk/RobotViewport';
import routes from '../../public/hotel-world/room-routes.json';
import { hotel, localizedHotelFacts, rooms, type Room } from '../../workflows/guest-data/property-guide';
import { menu } from '../../workflows/guest-data/room-service-menu';
import { estimateTravelSeconds, type Cmd, type Phase, type Pt } from '../../workflows/robotics/delivery-controller';
import type { Stock, StoreAction, StoreState } from '../store';
import { interpretUtterance, type ParsedRequest } from './parse';
import { isUrgentEscalation, offlineEnglishTranslation } from './escalation-phrases';

type ReplyLanguage = Exclude<ParsedRequest['language'], 'unknown'>;
export type AgentAction = { type: 'store'; action: StoreAction } | { type: 'sim'; command: Cmd };

export interface AgentContext {
  state: StoreState;
  dispatch: Dispatch<StoreAction>;
  staffMode?: boolean;
  parsedRequest?: ParsedRequest;
  send?: SimHandle['send'];
  snapshot?: Pick<EngineState, 'tasks'>;
  room?: string;
  makeId?: () => string;
  now?: () => Date;
}

export interface AgentResult {
  reply: string;
  replyLang: ReplyLanguage;
  actions: AgentAction[];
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
    ordered: (price: string, seconds: number) => `Total ${price}. Estimated travel time after loading is ${seconds} seconds.`,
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
    ordered: (price: string, seconds: number) => `कुल ${price}। सामान रखने के बाद पहुँचने में लगभग ${seconds} सेकंड लगेंगे।`,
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
    ordered: (price: string, seconds: number) => `કુલ ${price}. સામાન મૂક્યા પછી પહોંચવામાં લગભગ ${seconds} સેકન્ડ લાગશે.`,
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
    ordered: (price: string, seconds: number) => `Total ${price}. Loading ke baad lagbhag ${seconds} seconds lagenge.`,
    recalled: 'Maine robot ko front desk lautne ko kaha hai.',
    amended: (room: Room) => `Room ${room} ka change bhej diya hai.`,
    status: (phase: string) => `Delivery status: ${phase}.`,
    info: (fact: string) => `Hotel ki jaankari: ${fact}`,
    checkIn: (time: string) => `Check-in ${time} par hai.`,
    checkOut: (time: string) => `Checkout ${time} par hai.`,
  },
};

const phaseLabels: Record<Phase, Record<ReplyLanguage, string>> = {
  QUEUED: { english: 'queued', hindi: 'कतार में', gujarati: 'કતારમાં', hinglish: 'queue mein' },
  COLLECTING: { english: 'waiting for loading', hindi: 'सामान रखा जा रहा है', gujarati: 'સામાન મૂકવાની રાહમાં', hinglish: 'loading ka intezaar' },
  EN_ROUTE: { english: 'on the way', hindi: 'रास्ते में', gujarati: 'રસ્તામાં', hinglish: 'raaste mein' },
  ARRIVED: { english: 'at your room', hindi: 'कमरे पर पहुँच गई है', gujarati: 'રૂમ પર પહોંચી છે', hinglish: 'room par pahunch gayi hai' },
  RETURNING: { english: 'returning to the desk', hindi: 'रिसेप्शन लौट रहा है', gujarati: 'રિસેપ્શન પર પાછો ફરે છે', hinglish: 'front desk laut raha hai' },
  RECALLED: { english: 'recalled', hindi: 'वापस बुलाया गया है', gujarati: 'પાછો બોલાવ્યો છે', hinglish: 'wapas bulaya gaya hai' },
  PARKING: { english: 'parking at the desk', hindi: 'रिसेप्शन पर रुक रहा है', gujarati: 'રિસેપ્શન પર ઊભો રહી રહ્યો છે', hinglish: 'front desk par park ho raha hai' },
  DONE: { english: 'delivered', hindi: 'सामान पहुँचा दिया गया है', gujarati: 'સામાન પહોંચાડ્યો છે', hinglish: 'delivery ho gayi' },
  AT_DESK: { english: 'back at the desk', hindi: 'रिसेप्शन पर लौट आया है', gujarati: 'રિસેપ્શન પર પાછો આવ્યો છે', hinglish: 'front desk par laut aaya hai' },
};

const catalog = new Map(menu.map((item) => [item.id, item]));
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

function orderPhase(phase: string) {
  return phase.toUpperCase().replaceAll(' ', '_');
}

function itemLabel(id: string, language: ReplyLanguage) {
  const item = catalog.get(id);
  return (language === 'hindi' ? item?.hindiName : language === 'hinglish' ? item?.aliases[0] : item?.englishName) ?? id;
}

function validRoom(value?: string): Room | undefined {
  return rooms.find((room) => room === value);
}

type OrderQuote = { error: 'item' | 'stock' } | { units: string[]; total: number; remainingStock: Stock };

export function quoteOrder(items: ParsedRequest['items'], stock: Stock): OrderQuote {
  if (!items.length) return { error: 'item' };
  const quantities = new Map<string, number>();
  for (const { id, qty } of items) {
    if (!catalog.has(id) || !Number.isSafeInteger(qty) || qty <= 0) return { error: 'item' };
    quantities.set(id, (quantities.get(id) ?? 0) + qty);
  }
  const remainingStock: Stock = {};
  const units: string[] = [];
  let total = 0;
  for (const [id, qty] of quantities) {
    const item = catalog.get(id)!;
    const available = Object.hasOwn(stock, id) ? stock[id] : item.stock;
    if (!Number.isSafeInteger(available) || available < qty) return { error: 'stock' };
    remainingStock[id] = available - qty;
    total += Number(item.price.slice(1)) * qty;
    for (let index = 0; index < qty; index++) units.push(id);
  }
  return { units, total, remainingStock };
}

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
  const local = interpretUtterance(text);
  const { mentionedRooms, isRoomOnly } = local;
  const request = ctx.parsedRequest ?? local.request;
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

  function send(command: Cmd) {
    if (!ctx.send) return false;
    try {
      ctx.send(command);
    } catch {
      return false;
    }
    actions.push({ type: 'sim', command });
    return true;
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
    case 'order': {
      if (!room) return result(copy.room);
      const quote = quoteOrder(request.items, ctx.state.stock);
      if ('error' in quote) return result(copy[quote.error]);
      const id = ctx.makeId?.() ?? crypto.randomUUID();
      const eta = Math.ceil(estimateTravelSeconds(routes[room] as Pt[]));
      const order = {
        id, room, items: quote.units, total: quote.total, phase: 'QUEUED',
        eta: `${eta} s`, createdAt: now(),
      };
      if (ctx.state.orders.some((existing) => existing.id === id)) return result(copy.unavailable);
      if (!send({ cmd: 'dispatch', task_id: id, room, items: quote.units })) return result(copy.unavailable);
      update({ type: 'PLACE_ORDER', order, remainingStock: quote.remainingStock });
      return result(copy.ordered(`₹${quote.total}`, eta));
    }
    case 'cancel':
    case 'change_room':
    case 'status': {
      const changing = request.intent === 'change_room';
      const source = changing ? validRoom(mentionedRooms.length > 1 ? mentionedRooms[0] : ctx.room) : room;
      if (!source || (changing && !validRoom(request.room))) return result(copy.room);
      if (!ctx.snapshot) return result(copy.unavailable);
      const tasks = Object.values(ctx.snapshot.tasks).reverse();
      const eligible = changing ? amendable : request.intent === 'cancel' ? recallable : undefined;
      const task = tasks.find((entry) =>
        entry.room === source &&
        (!eligible || eligible.includes(entry.phase)) &&
        (!eligible || !ctx.state.orders.some((order) => order.id === entry.task_id && orderPhase(order.phase) === 'DONE')) &&
        (request.intent !== 'cancel' || request.items.every(({ id }) => entry.items.includes(id))),
      );
      if (!task) return result(copy.missing);
      if (request.intent === 'status') {
        const completed = ctx.state.orders.some((order) => order.id === task.task_id && orderPhase(order.phase) === 'DONE');
        return result(copy.status(phaseLabels[completed ? 'DONE' : task.phase][replyLang]));
      }
      if (request.intent === 'cancel') {
        if (!send({ cmd: 'recall', task_id: task.task_id })) return result(copy.unavailable);
        update({ type: 'UPDATE_ORDER', id: task.task_id, changes: { phase: 'RECALLED' } });
        return result(copy.recalled);
      }
      const destination = validRoom(request.room)!;
      if (!send({ cmd: 'amend', task_id: task.task_id, new_room: destination })) return result(copy.unavailable);
      update({
        type: 'UPDATE_ORDER',
        id: task.task_id,
        changes: { room: destination, eta: `${Math.ceil(estimateTravelSeconds(routes[destination] as Pt[]))} s` },
      });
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
          const item = catalog.get(id)!;
          return staff.stock(itemLabel(id, replyLang), ctx.state.stock[id] ?? item.stock);
        }).join(' '));
      }

      const pending = ctx.state.orders.filter((order) => recallable.includes(orderPhase(order.phase)));
      if (request.intent === 'staff_pending') {
        const matching = mentionedRooms.length ? pending.filter((order) => order.room === request.room) : pending;
        if (mentionedRooms.length && !request.room) return result(copy.room);
        if (!matching.length) return result(staff.empty);
        const lines = matching.map((order) => {
          const phase = orderPhase(order.phase) as Phase;
          const items = order.items.map((id) => itemLabel(id, replyLang)).join(', ');
          return `${staff.room} ${order.room}: ${items}, ${phaseLabels[phase][replyLang]}.`;
        });
        return result(`${staff.pending}:\n${lines.join('\n')}`);
      }

      if (!room) return result(copy.room);
      const candidates = pending.filter((order) => order.room === room);
      const order = candidates.find((entry) => ctx.snapshot?.tasks[entry.id]?.phase === 'ARRIVED') ??
        candidates.find((entry) => {
          const phase = ctx.snapshot?.tasks[entry.id]?.phase;
          return phase === 'EN_ROUTE' || phase === 'COLLECTING';
        }) ?? candidates[0];
      if (!order) return result(copy.missing);
      if (!send({ cmd: 'complete', task_id: order.id })) return result(copy.unavailable);
      update({ type: 'UPDATE_ORDER', id: order.id, changes: { phase: 'DONE', eta: '—' } });
      return result(staff.delivered(room));
    }
  }
}
