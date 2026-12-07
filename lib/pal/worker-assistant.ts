import { normalize } from '../voice/parse';
import { trimSpeechFillers } from './guest-dialogue';
import type { RobotStatus, Turn, TurnResult } from './contracts';
import type { Conversation } from './database';
import { dispatchSpeech } from './dispatch-speech';
import { workerRequestNeedsAttention, type WorkerRequest } from '../worker-requests';

type Context = { workerId: string; requests: readonly WorkerRequest[]; fleet: readonly RobotStatus[] };
type OrderRequest = Extract<WorkerRequest, { type: 'order' }>;
type Link = NonNullable<TurnResult['link']>;

const queue: Link = { tab: 'queue', label: 'Open Request Queue' };
const fleet: Link = { tab: 'fleet', label: 'Open Fleet & Deliveries' };
const help = 'Ask me which requests are waiting, what to load, which robots are ready, or where a delivery is.';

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

function describeQueue(requests: readonly WorkerRequest[], label: string, link: Link) {
  if (!requests.length) return reply(`There are no ${label} requests.`, link);
  const rooms = [...new Set(requests.map(({ room }) => room))].slice(0, 4);
  const roomList = rooms.length ? ` Room${rooms.length === 1 ? '' : 's'} ${rooms.join(', ')}.` : '';
  return reply(`${requests.length} ${label} request${requests.length === 1 ? '' : 's'}.${roomList}`, link);
}

function answer({ workerId, requests, fleet: robots }: Context, text: string): TurnResult {
  const transcript = trimSpeechFillers(text);
  const clean = normalize(transcript);
  const parsed = dispatchSpeech(transcript);
  if (/\b(?:bills?|billing|payments?|receipts?|folio|ledger|amount (?:due|paid)|checkout|check (?:in|out)|stay (?:history|records?)|guest (?:names?|details?))\b|बिल|भुगतान|ચુકવણી|બિલ/iu.test(clean)) {
    return reply('Reception handles billing, guest records, and check-ins. I can help with requests and deliveries.');
  }
  if (parsed.assign || /^(?:(?:please|can you|could you|would you)\s+)*(?:claim|assign|dispatch|send|release|cancel|resolve|mark|confirm|complete|report|load)\b/u.test(clean)) {
    return reply('Use the Worker dashboard to claim requests, assign robots, and confirm loading.', queue);
  }
  if (parsed.conflictingRooms || parsed.conflictingReferences) return reply('Which room or order should I check?', queue, 'missing');

  const open = requests.filter(isOpen);
  const mine = /\b(?:my|mine|mere|meri)\b|मेरे|મારા/u.test(clean);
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

  const loading = /\b(?:load(?:ing)?|items?|pack|prepare|bin|kitna|kya rakhna)\b|सामान|लोड|લોડ|સામાન/u.test(clean);
  const tracking = /\b(?:delivery|deliveries|track|arrived|delivered|received|on the way|where(?:s| is)|status|kahan|pahuncha)\b|डिलीवरी|कहाँ|પહોંચ|ડિલિવરી/u.test(clean);
  if ((parsed.mentionsRobot || /\bfleet\b/u.test(clean)) && !parsed.reference && !parsed.room && (!loading || parsed.robot !== undefined)) {
    if (/\b(?:available|free|ready|khali)\b|खाली|ઉપલબ્ધ|ખાલી/u.test(clean) && !parsed.robot) {
      const available = robots.filter(({ available }) => available).map(({ name }) => name);
      return reply(available.length ? `Ready to assign: ${available.join(', ')}.` : 'No robots are ready to assign.', fleet);
    }
    const found = robots.filter(({ id }) => !parsed.robot || id === `robot_${parsed.robot}`);
    return reply(found.map(({ name, label, room }) => `${name}: ${label}${room ? ` for room ${room}` : ''}.`).join(' ') ||
      'That robot is not in the fleet.', fleet);
  }

  if (loading || tracking || parsed.reference) {
    const eligible = requests.filter((row): row is OrderRequest => row.type === 'order' &&
      (!parsed.room || row.room === parsed.room) &&
      (!parsed.reference || row.id.toLowerCase().startsWith(parsed.reference)) &&
      (!(mine || loading && !parsed.room && !parsed.reference) || row.claimedBy === workerId));
    const active = eligible.filter(isOpen);
    const options = active.length > 0 || (loading && !parsed.reference) ? active : eligible;
    if (!options.length) return reply(loading ? 'No matching orders to prepare.' : 'No matching deliveries.', queue);
    if (options.length > 1) {
      const references = options.slice(0, 4).map(({ room, id }) => `room ${room}, order ${id.slice(0, 8)}`);
      return reply(`I found ${options.length} matching orders. Which order should I check? ${references.join('; ')}.`, queue, 'missing');
    }
    const order = options[0];
    const link = orderLink(order, workerId);
    const status = order.delivery?.label ?? order.status;
    if (!loading) {
      const assigned = robots.find(({ id }) => id === order.delivery?.robotId);
      return reply(`Room ${order.room}${assigned ? `, ${assigned.name}` : ''}: ${status}.`, link);
    }
    const items = order.items.map(({ name, quantity }) => `${quantity} × ${name}`).join(', ');
    return reply(`Room ${order.room}: ${items}. ${order.issue ? 'Missing items reported.' : `${status}.`}`, link);
  }

  if (parsed.query || /\b(?:orders?|requests?|queue|waiting|pending|kaunse)\b|अनुरोध|ऑर्डर|વિનંતી|ઓર્ડર/u.test(clean)) {
    const waitingOnly = /\b(?:waiting|unclaimed)\b|लंबित|બાકી/u.test(clean);
    return describeQueue(waitingOnly ? scope.filter(({ status }) => status === 'Waiting') : scope, waitingOnly ? 'waiting' : 'open', queue);
  }
  return reply(help);
}

export function answerWorkerTurn(context: Context, conversation: Conversation, turn: Turn, interpretation?: string): TurnResult {
  const previous = conversation.turns[turn.turnId];
  if (previous) return previous;
  const text = interpretation ?? turn.transcript ?? '';
  const result: TurnResult = turn.welcome ? reply(`Hi, I’m your Worker Assistant. ${help}`) :
    /^(?:please )?(?:repeat(?: that)?|say (?:that|it) again)(?: please)?$/u.test(normalize(text)) && conversation.last
      ? { ...conversation.last, repeated: true }
      : turn.recap ? describeQueue(context.requests.filter(isOpen), 'open', queue) :
        text ? answer(context, text) : reply(help);
  conversation.turns[turn.turnId] = result;
  conversation.last = result;
  return result;
}
