import { normalize, spokenNumber } from '../voice/parse';
import { trimSpeechFillers } from './guest-dialogue';
import type { RobotStatus, Turn, TurnResult } from './contracts';
import type { Conversation } from './database';
import { dispatchSpeech } from './dispatch-speech';
import { workerRequestNeedsAttention, type WorkerRequest } from '../worker-requests';
import { numberFrom } from '../voice/inventory-command';
import { serviceWorkOutstanding } from '../service-resolution';
import { restrictedWorkerRequest } from './guest-authorization';
import { localText, operationalLanguage } from './operational-language';
import { preparationQueue } from '../worker-requests';

type Context = { workerId: string; requests: readonly WorkerRequest[]; fleet: readonly RobotStatus[]; assignableRobots?: ReadonlySet<string> };
type OrderRequest = Extract<WorkerRequest, { type: 'order' }>;
type Link = NonNullable<TurnResult['link']>;

const queue: Link = { tab: 'queue', label: 'Open Request Queue' };
const fleet: Link = { tab: 'fleet', label: 'Open Fleet & Deliveries' };
const prepare: Link = { tab: 'prepare', label: 'Open Prepare & Load' };
const help = 'Ask for a shift overview, what to load, which robots are ready, or where a delivery is.';

function reply(spoken: string, link?: Link, status: TurnResult['status'] = 'reply'): TurnResult {
  return { spoken, status, receipts: [], speechLocale: 'en-IN', ...(link && { link }) };
}

function isOpen({ status }: WorkerRequest) {
  return status !== 'Completed' && status !== 'Cancelled';
}

function orderLink(order: OrderRequest, workerId: string): Link {
  if (!isOpen(order)) return { tab: 'completed', label: 'Open Completed', reference: order.id };
  if (order.claimedBy === workerId) return { tab: 'prepare', label: 'Open Prepare & Load', reference: order.id };
  return { ...queue, reference: order.id };
}

function describeQueue(requests: readonly WorkerRequest[], label: string, link: Link, locale: Turn['locale'] = 'en-IN') {
  const rooms = [...new Set(requests.map(({ room }) => room))].slice(0, 4);
  const list = rooms.length ? ` (${rooms.join(', ')})` : '';
  const translated = localText(locale, [`${requests.length} ${label === 'waiting' ? 'प्रतीक्षारत' : 'खुले'} अनुरोध${list}।`,
    `${requests.length} ${label === 'waiting' ? 'રાહ જોતી' : 'ખુલ્લી'} વિનંતીઓ${list}.`,
    `${requests.length} ${label === 'waiting' ? 'प्रतीक्षेत असलेल्या' : 'खुल्या'} विनंत्या${list}.`,
    `${requests.length} ${label === 'waiting' ? 'காத்திருக்கும்' : 'திறந்த'} கோரிக்கைகள்${list}.`]);
  if (translated) return { ...reply(translated, link), speechLocale: locale };
  if (!requests.length) return reply(`There are no ${label} requests.`, link);
  const roomList = rooms.length ? ` Room${rooms.length === 1 ? '' : 's'} ${rooms.join(', ')}.` : '';
  return reply(`${requests.length} ${label} request${requests.length === 1 ? '' : 's'}.${roomList}`, link);
}

function asksForShiftOverview(text: string) {
  const shift = /\b(?:shift (?:overview|briefing|summary|handover)|(?:starting|started|beginning|began) (?:my |the |a )?shift|(?:clocked|clocking) in|(?:came|coming) on duty)\b/u;
  const orientation = /\b(?:what(?:s| is) (?:waiting|queued) for me|what (?:should|can) i (?:do|handle|work on|pick up) (?:first|next)|where should i (?:start|begin)|(?:anything|any work) (?:waiting|queued) for me|catch me up on (?:the |my )?(?:shift|queue|work))\b/u;
  return shift.test(text) || orientation.test(text);
}

function shiftOverview(workerId: string, open: readonly WorkerRequest[], robots: readonly RobotStatus[], locale: Turn['locale']) {
  const waiting = open.filter(({ status }) => status === 'Waiting');
  const waitingOrders = waiting.filter(({ type }) => type === 'order').length;
  const waitingTickets = waiting.length - waitingOrders;
  const mine = open.filter(({ claimedBy }) => claimedBy === workerId).length;
  const ready = robots.filter(({ available }) => available).map(({ name }) => name).join(', ');
  const translated = localText(locale, [`प्रतीक्षा में ${waitingOrders} ऑर्डर और ${waitingTickets} सेवा अनुरोध हैं। आपके पास ${mine} सक्रिय काम हैं। ${ready ? `तैयार रोबोट: ${ready}।` : 'कोई रोबोट तैयार नहीं दिख रहा है।'}`,
    `રાહમાં ${waitingOrders} ઓર્ડર અને ${waitingTickets} સેવા વિનંતીઓ છે. તમારી પાસે ${mine} સક્રિય કામ છે. ${ready ? `તૈયાર રોબોટ: ${ready}.` : 'કોઈ રોબોટ તૈયાર દેખાતો નથી.'}`,
    `प्रतीक्षेत ${waitingOrders} ऑर्डर आणि ${waitingTickets} सेवा विनंत्या आहेत. आपल्याकडे ${mine} सक्रिय कामे आहेत. ${ready ? `तयार रोबोट: ${ready}.` : 'कोणताही रोबोट तयार दिसत नाही.'}`,
    `${waitingOrders} ஆர்டர்களும் ${waitingTickets} சேவைக் கோரிக்கைகளும் காத்திருக்கின்றன. உங்களுக்கு ${mine} செயலில் உள்ள பணிகள் உள்ளன. ${ready ? `தயாரான ரோபோக்கள்: ${ready}.` : 'தயாரான ரோபோ எதுவும் இல்லை.'}`]);
  if (translated) return { ...reply(translated, !waiting.length && mine ? prepare : queue), speechLocale: locale };
  const counts = [
    waitingOrders ? `${waitingOrders} room service order${waitingOrders === 1 ? '' : 's'}` : '',
    waitingTickets ? `${waitingTickets} service ticket${waitingTickets === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  const work = counts.length ? `Waiting: ${counts.join(' and ')}.` : 'No room service orders or service tickets are waiting.';
  const claimed = mine ? `You have ${mine} active request${mine === 1 ? '' : 's'} assigned to you.` : 'You have no active requests assigned to you.';
  const robotStatus = robots.length ? robots.map(({ name, label, room }) =>
    `${name}: ${label}${room ? ` for room ${room}` : ''}.`).join(' ') : 'Fleet status is unavailable.';
  const destination = !waiting.length && mine ? prepare : queue;
  const guidance = destination === prepare ? 'Open Prepare & Load to review your requests.' :
    waiting.length ? 'Open the request queue to review and claim work.' : '';
  return reply([work, claimed, robotStatus, guidance].filter(Boolean).join(' '), destination);
}

function packingRows(rows: OrderRequest[], workerId: string, shortage?: string, discrepancy = false, locale: Turn['locale'] = 'en-IN') {
  if (!rows.length) return reply(localText(locale, ['पैकिंग के लिए आपके नाम कोई ऑर्डर नहीं मिला। Request Queue देखें।',
    'પેકિંગ માટે તમારા નામે કોઈ ઓર્ડર મળ્યો નથી. Request Queue જુઓ.', 'पॅकिंगसाठी तुमच्या नावावर ऑर्डर नाही. Request Queue पहा.',
    'பொதி செய்ய உங்களுக்கு ஒதுக்கப்பட்ட ஆர்டர் இல்லை. Request Queue பார்க்கவும்.']) ??
    'I found no matching order assigned to you that is ready to pack. Check the request queue.', queue);
  if (rows.length > 1) {
    const references = rows.slice(0, 5).map(({ id, room }, index) => {
      const prefix = id.slice(0, 8);
      return `Option ${index + 1}, room ${room}, order ${rows.filter((row) => row.id.startsWith(prefix)).length === 1 ? prefix : id}`;
    });
    return reply(`I found ${rows.length} orders assigned to you. Which should I check? ${references.join('. ')}.`, prepare, 'missing');
  }
  const order = rows[0];
  const link = orderLink(order, workerId);
  if (order.packingUnverified) return reply('I cannot verify the original item list for this order. Review the order record before packing or confirming loading.', link);
  const items = order.items.map(({ name, quantity }) => `${quantity} × ${name}`).join(', ');
  const translated = !discrepancy && !order.issue && localText(locale, [
    `रूम ${order.room} के लिए तैयार करें: ${items}। लोड करने से पहले सामान जाँचें।`,
    `રૂમ ${order.room} માટે તૈયાર કરો: ${items}. લોડ પહેલાં સામાન તપાસો.`,
    `खोली ${order.room} साठी तयार करा: ${items}. लोड करण्याआधी वस्तू तपासा.`,
    `அறை ${order.room}க்குத் தயாரிக்கவும்: ${items}. ஏற்றுவதற்கு முன் பொருட்களைச் சரிபார்க்கவும்.`,
  ]);
  if (translated) return { ...reply(translated, link), speechLocale: locale };
  if (!discrepancy) return reply(`Room ${order.room}: ${items}. ${order.issue
    ? 'A packing issue is flagged. Resolve it before loading.' : 'Verify these items before confirming loading.'}`, link);
  const singular = (value: string) => normalize(value).replace(/\b([\p{L}]+)s\b/gu, '$1');
  const matches = order.items.filter(({ name }) => ` ${singular(shortage ?? '')} `.includes(` ${singular(name)} `));
  const item = matches.length === 1 ? matches[0] : undefined;
  const reported = shortage?.match(/\b(?:only|just)\s+(?:(?:prepare|make|pack|have|supply|provide)\s+)?([^.!?]+)/iu)?.[1];
  const available = reported && numberFrom(reported);
  const detail = item && typeof available === 'number' && Number.isSafeInteger(available) && available >= 0 && available < item.quantity
    ? `The order requires ${item.quantity} × ${item.name}. You reported ${available} available, so ${item.quantity - available} ${item.quantity - available === 1 ? 'is' : 'are'} missing.`
    : `The recorded order for room ${order.room} is ${items}.`;
  return reply(`${detail} ${order.issue ? 'The packing issue is already flagged. Resolve it before confirming loading.' :
    'Use Report missing items in Prepare & Load before confirming loading.'}`, link);
}

function answer({ workerId, requests, fleet: robots, assignableRobots }: Context, text: string, conversation: Conversation, locale: Turn['locale']): TurnResult {
  const transcript = trimSpeechFillers(text);
  const clean = normalize(transcript);
  const parsed = dispatchSpeech(transcript);
  if (parsed.conflictingRooms || parsed.conflictingReferences || parsed.conflictingRobots) return reply('Which room, order, or robot should I check?', queue, 'missing');

  const open = requests.filter(isOpen);
  const orderTokens = new Set(transcript.toLowerCase().split(/[^a-z0-9-]+/u));
  const orders = open.filter((row): row is OrderRequest => row.type === 'order');
  if (operationalLanguage(transcript).preparationPriority || /\bwhich order (?:should i )?(?:pack|prepare) first\b/u.test(clean)) {
    const [first, next] = preparationQueue(requests, workerId);
    if (!first) return { ...reply(localText(locale, [
      'तैयारी के लिए कोई उपलब्ध ऑर्डर नहीं है। Request Queue देखें।', 'તૈયારી માટે કોઈ ઓર્ડર ઉપલબ્ધ નથી. Request Queue જુઓ.',
      'तयार करण्यासाठी सध्या पात्र ऑर्डर नाही. Request Queue पहा.', 'தயாரிக்கத் தகுதியான ஆர்டர் இல்லை. Request Queue ஐப் பாருங்கள்.',
    ]) ?? 'No eligible order is available to prepare. Check Request Queue.', queue), speechLocale: locale };
    const following = next ? localText(locale, [` अगला कमरा ${next.room} है।`, ` પછી રૂમ ${next.room} છે.`,
      ` त्यानंतर खोली ${next.room} ची ऑर्डर आहे.`, ` அடுத்து அறை ${next.room}.`]) ?? ` Room ${next.room} is next.` : '';
    const firstRoom = localText(locale, [`पहले कमरा ${first.room} का ऑर्डर तैयार करें।`, `પહેલાં રૂમ ${first.room}નો ઓર્ડર તૈયાર કરો.`,
      `सर्वप्रथम खोली ${first.room} ची ऑर्डर तयार करा.`, `முதலில் அறை ${first.room} ஆர்டரைத் தயாரிக்கவும்.`]) ??
      `Prepare the order for Room ${first.room} first.`;
    return { ...reply(firstRoom + following, orderLink(first, workerId)), speechLocale: locale };
  }
  const explicitOrders = orders.filter(({ id }) => orderTokens.has(id.toLowerCase()));
  const unfinished = serviceWorkOutstanding(transcript);
  const service = /\b(?:complaints?|tickets?|service requests?|maintenance|repair|repairs|repaired)\b/u.test(clean) ||
    unfinished && /\b(?:fix|work on|take care of) it\b/u.test(clean) && open.some(({ type }) => type === 'service');
  const completion = /\b(?:close|resolve|finish|complete|mark (?:it|the|this|that)|fixed|repaired|resolved|completed)\b/u.test(clean);
  if (!parsed.mentionsRobot && service && (completion || unfinished)) {
    const normalizeService = (value: string) => normalize(value).replace(/\b(?:ac|a c)\b/gu, 'air conditioner');
    const query = ` ${normalizeService(transcript)} `;
    const requests = open.filter((row) => row.type === 'service' && (!parsed.room || row.room === parsed.room));
    const specific = requests.filter((row) => row.type === 'service' && (orderTokens.has(row.id.toLowerCase()) ||
      normalizeService(row.description).split(' ').some((word) => word.length >= 6 && query.includes(` ${word} `))));
    const candidates = specific.length ? specific : requests;
    const owned = candidates.length === 1 && candidates[0].claimedBy === workerId ? candidates[0] : undefined;
    const link = owned ? { ...prepare, reference: owned.id } : queue;
    if (unfinished) return reply(
      'The issue has not been resolved. Leave the request open and update it when the repair is complete.', link);
    return reply('If the repair is complete, open the request in the Worker dashboard and record what was done before marking it resolved.', link);
  }
  const matching = orders.filter(({ id, room }) => (!parsed.room || room === parsed.room) &&
    (!parsed.reference || id.toLowerCase().startsWith(parsed.reference)) && (!explicitOrders.length || explicitOrders.some((row) => row.id === id)));
  const robot = parsed.robot === undefined ? undefined : robots.find(({ id }) => id === `robot_${parsed.robot}`);
  const failure = /\b(?:stopped|stalled|stuck|blocked|broken|broke down|failed|went offline|interrupted|not moving|lost connection)\b/u.test(clean);
  if (failure && (parsed.mentionsRobot || /\b(?:delivery|mission)\b/u.test(clean))) {
    if (parsed.robot !== undefined && !robot) return reply('That robot is not in the fleet.', fleet);
    const active = matching.filter(({ delivery }) => delivery && (!robot || delivery.robotId === robot.id));
    if (!active.length) return reply(robot?.room ? `${robot.name} is assigned to room ${robot.room}. Check the room or order reference in Fleet & Deliveries.` :
      'I found no matching active delivery. Check the robot and order in Fleet & Deliveries.', fleet);
    if (active.length > 1) return reply('Which active delivery should I check? Give the robot or order reference.', fleet, 'missing');
    const order = active[0];
    const delivery = order.delivery!;
    const name = robots.find(({ id }) => id === delivery.robotId)?.name ?? delivery.robotId;
    if (delivery.interrupted) return reply(`${name} is already flagged as interrupted for room ${order.room}. Review recovery in Fleet & Deliveries.`,
      { ...fleet, reference: order.id });
    if (order.claimedBy !== workerId) return reply(`${name} has a mission for room ${order.room}. Ask the assigned worker to check the robot and report the problem.`, fleet);
    if (['RETURNING', 'PARKING', 'DONE', 'AT_DESK', 'RECALLED'].includes(delivery.phase)) {
      return reply(`${name} has a mission for room ${order.room}: ${delivery.label}. Check the robot and report the problem in the Worker dashboard before changing the mission.`,
        orderLink(order, workerId));
    }
    return reply(`${name} has an active delivery for room ${order.room}. Open the delivery in Prepare & Load, check its live status, and alert Reception if it remains blocked. Leave the delivery incomplete until it is resolved.`,
      orderLink(order, workerId));
  }
  if (parsed.mentionsRobot && /\b(?:can|could|may|is|would)\b.*\b(?:use|assign|available|ready|free)\b/u.test(clean) && parsed.robot !== undefined) {
    if (!robot) return reply('That robot is not in the fleet.', fleet);
    const readyHere = (value: RobotStatus) => value.available && (!assignableRobots || assignableRobots.has(value.id));
    const alternatives = robots.filter((value) => value.id !== robot.id && readyHere(value)).map(({ name }) => name);
    const status = `${robot.name}: ${robot.label}${robot.room ? ` for room ${robot.room}` : ''}.`;
    const ready = readyHere(robot) ? 'It is ready to assign through Prepare & Load.' :
      `It is unavailable for a new assignment from this tab. ${alternatives.length
        ? `Ready to assign from this tab: ${alternatives.join(', ')}. Use Prepare & Load.` : 'No robots are ready to assign from this tab.'}`;
    const packable = matching.filter((row) => row.claimedBy === workerId && row.status === 'Claimed' && !row.delivery && row.hasRoute && !row.paymentPending && !row.issue);
    return reply(`${status} ${ready}`, packable.length === 1 ? orderLink(packable[0], workerId) : fleet);
  }
  const discrepancy = !/^(?:which|show|list)\b/u.test(clean) && /\b(?:missing|damaged|short(?:age)?|out of)\b/u.test(clean) &&
    /\b(?:items?|packing|pack|prepare|order|load)\b/u.test(clean) ||
    /\b(?:can only|could only|only (?:have|prepared|managed)|cant (?:make|pack|prepare)|cannot (?:make|pack|prepare))\b/u.test(clean);
  const packing = /\b(?:load(?:ing)?|items?|pack(?:ing)?|prepare|bin|kitna|kya rakhna)\b|सामान|लोड|લોડ|સામાન/u.test(clean);
  if (parsed.assign || /^(?:(?:please|can you|could you|would you)\s+)*(?:claim|assign|dispatch|send|release|cancel|resolve|mark|confirm|complete|report|load)\b/u.test(clean) && !discrepancy) {
    return reply('Use the Worker dashboard to claim requests, assign robots, and confirm loading.', queue);
  }
  const draft = conversation.workerPackingChoice;
  const option = /^(?:(?:option|number) )?(\S+)$/u.exec(clean);
  const index = option ? spokenNumber(option[1]) : undefined;
  const choice = draft && draft.expiresAt > Date.now() && (index !== undefined || parsed.reference || explicitOrders.length);
  const byOption = choice && index !== undefined ? draft.ids[index - 1] : undefined;
  const followup = choice && !packing && !discrepancy && !/\b(?:delivery|tracking|status)\b/u.test(clean);
  if (discrepancy || packing && !parsed.mentionsRobot || followup) {
    const packable = matching.filter(({ id, claimedBy, status, delivery }) => claimedBy === workerId &&
      (!followup || (index !== undefined ? id === byOption : draft.ids.includes(id))) &&
      (status === 'Claimed' || delivery?.phase === 'COLLECTING' && !delivery.loadConfirmed && !delivery.interrupted));
    const detail = followup ? draft.transcript : transcript;
    const issue = followup ? draft.discrepancy : discrepancy;
    conversation.workerPackingChoice = packable.length > 1
      ? { ids: packable.slice(0, 5).map(({ id }) => id), expiresAt: Date.now() + 600_000, transcript: detail, discrepancy: issue }
      : undefined;
    return packingRows(packable, workerId, detail, issue, locale);
  }
  if (!parsed.room && !parsed.reference && !parsed.mentionsRobot && asksForShiftOverview(clean)) {
    return shiftOverview(workerId, open, robots, locale);
  }
  const mine = /\b(?:my|mine|mere|meri)\b|मेरे|મારા/u.test(clean.replace(/\bmy (?:shift|workday)\b/gu, ''));
  const scope = open.filter((row) => (!parsed.room || row.room === parsed.room) && (!mine || row.claimedBy === workerId));
  if (/\b(?:need(?:s)? attention|issues?|problems?|interrupted|recovery|missing items|stuck|urgent)\b|दिक्कत|समस्या|તકલીફ|અટક/u.test(clean)) {
    const flagged = scope.filter(workerRequestNeedsAttention);
    if (!flagged.length) return reply('No matching requests need attention.', fleet);
    const details = flagged.slice(0, 4).map((row) => `Room ${row.room}: ${row.type === 'service' ?
      row.urgency === 'emergency' ? 'emergency report' : 'urgent service request' :
      row.delivery?.interrupted ? 'interrupted delivery' : row.issue ? 'missing items' : 'robot route needed'}.`);
    return reply(`${flagged.length} ${flagged.length === 1 ? 'request needs' : 'requests need'} attention. ${details.join(' ')}`,
      flagged.some((row) => row.type === 'order' && row.delivery?.interrupted) ? fleet : queue);
  }

  const tracking = /\b(?:delivery|deliveries|track|arrived|delivered|received|on the way|where(?:s| is)|status|kahan|pahuncha)\b|डिलीवरी|कहाँ|પહોંચ|ડિલિવરી/u.test(clean);
  if ((parsed.mentionsRobot || /\bfleet\b/u.test(clean)) && !parsed.reference && !parsed.room) {
    if (/\b(?:available|free|ready|khali)\b|खाली|ઉપલબ્ધ|ખાલી/u.test(clean) && !parsed.robot) {
      const available = robots.filter(({ available }) => available).map(({ name }) => name);
      const names = available.join(', ');
      const translated = localText(locale, [names ? `तैयार रोबोट: ${names}।` : 'असाइन करने के लिए कोई रोबोट तैयार नहीं है।',
        names ? `તૈયાર રોબોટ: ${names}.` : 'સોંપણી માટે કોઈ રોબોટ તૈયાર નથી.', names ? `तयार रोबोट: ${names}.` : 'नेमणुकीसाठी कोणताही रोबोट तयार नाही.',
        names ? `தயாரான ரோபோக்கள்: ${names}.` : 'ஒதுக்கத் தயாரான ரோபோ இல்லை.']);
      if (translated) return { ...reply(translated, fleet), speechLocale: locale };
      return reply(available.length ? `Ready to assign: ${available.join(', ')}.` : 'No robots are ready to assign.', fleet);
    }
    const found = robots.filter(({ id }) => !parsed.robot || id === `robot_${parsed.robot}`);
    const charging = found.filter(({ unavailableReason }) => unavailableReason?.startsWith('Charging'));
    if (charging.length && locale !== 'en-IN') {
      const robots = charging.map(({ id, battery }) => `Robot ${id.split('_').at(-1)}${battery === undefined ? '' : ` (${battery}%)`}`).join(', ');
      const translated = localText(locale, [
        `${robots} चार्ज हो रहा है। डिस्पैच के लिए कम से कम 25% बैटरी और बाकी शर्तें पूरी होनी चाहिए।`,
        `${robots} હાલમાં ચાર્જ થઈ રહ્યો છે. ડિલિવરી માટે ઓછામાં ઓછી 25% બેટરી અને બાકીની જરૂરી શરતો પૂરી થવી જોઈએ.`,
        `${robots} चार्ज होत आहे. किमान 25% बॅटरी आणि इतर अटी पूर्ण झाल्यावर पाठवता येईल.`,
        `${robots} சார்ஜ் ஆகிறது. அனுப்ப குறைந்தது 25% மின்சக்தியும் பிற தகுதிகளும் தேவை.`,
      ]);
      if (translated) return { ...reply(translated, fleet), speechLocale: locale };
    }
    return reply(found.map(({ name, label, room }) => `${name}: ${label}${room ? ` for room ${room}` : ''}.`).join(' ') ||
      'That robot is not in the fleet.', fleet);
  }

  if (tracking || parsed.reference || explicitOrders.length) {
    const eligible = requests.filter((row): row is OrderRequest => row.type === 'order' &&
      (!parsed.room || row.room === parsed.room) &&
      (!parsed.reference || row.id.toLowerCase().startsWith(parsed.reference)) &&
      (!explicitOrders.length || explicitOrders.some(({ id }) => row.id === id)) &&
      (!mine || row.claimedBy === workerId));
    const active = eligible.filter(isOpen);
    const options = active.length > 0 ? active : eligible;
    if (!options.length) return reply('No matching deliveries.', queue);
    if (options.length > 1) {
      const references = options.slice(0, 4).map(({ room, id }) => `room ${room}, order ${id.slice(0, 8)}`);
      return reply(`I found ${options.length} matching orders. Which order should I check? ${references.join('; ')}.`, queue, 'missing');
    }
    const order = options[0];
    const link = orderLink(order, workerId);
    const status = order.delivery?.label ?? order.status;
    const assigned = robots.find(({ id }) => id === order.delivery?.robotId);
    return reply(`Room ${order.room}${assigned ? `, ${assigned.name}` : ''}: ${status}.`, link);
  }

  if (parsed.query || /\b(?:orders?|requests?|queue|waiting|pending|kaunse)\b|अनुरोध|ऑर्डर|વિનંતી|ઓર્ડર/u.test(clean)) {
    const waitingOnly = /\b(?:waiting|unclaimed)\b|लंबित|બાકી/u.test(clean);
    return describeQueue(waitingOnly ? scope.filter(({ status }) => status === 'Waiting') : scope, waitingOnly ? 'waiting' : 'open', queue, locale);
  }
  return reply(help);
}

export function answerWorkerTurn(context: Context, conversation: Conversation, turn: Turn, interpretation?: string,
  handle?: (text: string) => TurnResult | undefined): TurnResult {
  const previous = Object.hasOwn(conversation.turns, turn.turnId) ? conversation.turns[turn.turnId] : undefined;
  if (previous) return previous;
  const original = turn.transcript ?? '';
  const language = operationalLanguage(original);
  const text = language.preparationPriority ? original : language.worker ? `${language.worker} ${language.rooms.map((room) => `room ${room}`).join(' ')}` : interpretation ?? original;
  const billing = localText(turn.locale, ['बिल, अतिथि रिकॉर्ड और चेक-इन रिसेप्शन संभालता है। मैं काम और डिलीवरी में मदद कर सकती हूँ।',
    'બિલ, અતિથિ રેકોર્ડ અને ચેક-ઇન રિસેપ્શન સંભાળે છે. હું કામ અને ડિલિવરીમાં મદદ કરી શકું છું.',
    'बिल, पाहुण्यांची माहिती आणि चेक-इन रिसेप्शन हाताळते. मी विनंत्या आणि वितरणात मदत करू शकते.',
    'கட்டணம், விருந்தினர் பதிவு மற்றும் செக்-இன் ஆகியவற்றை வரவேற்பு கவனிக்கும். கோரிக்கைகள் மற்றும் விநியோகத்தில் உதவ முடியும்.']);
  const result: TurnResult = language.bill || restrictedWorkerRequest(original) || restrictedWorkerRequest(text)
    ? reply(billing ?? 'Reception handles billing, guest records, and check-ins. I can help with requests and deliveries.') :
    turn.welcome ? reply(`Hi, I’m your Worker Assistant. ${help}`) :
    /^(?:please )?(?:repeat(?: that)?|say (?:that|it) again)(?: please)?$/u.test(normalize(text)) && conversation.last
      ? { ...conversation.last, repeated: true }
      : turn.recap ? describeQueue(context.requests.filter(isOpen), 'open', queue, turn.locale) :
        handle?.(turn.transcript ?? '') ??
        (text ? answer(context, text, conversation, turn.locale) : reply(help));
  conversation.turns[turn.turnId] = result;
  conversation.last = result;
  return result;
}
