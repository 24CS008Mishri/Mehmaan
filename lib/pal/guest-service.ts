import type { Escalation, StoreAction } from '../operations';
import { normalize } from '../voice/parse';
import { hasServiceFault } from '../voice/escalation-phrases';

const issues = [
  ['air-conditioning', 'maintenance', 'Air conditioning', /\b(?:a c|ac|air condition\w*|thermostat)\b|एसी|એસી/u],
  ['tap', 'maintenance', 'Bathroom tap', /\b(?:tap|faucet)\b/u],
  ['water-heater', 'maintenance', 'Water heater', /\b(?:geyser|water heater|hot water)\b|गीज़र|ગીઝર/u],
  ['plumbing', 'maintenance', 'Plumbing', /\b(?:shower|toilet|sink|drain|running water|pipe|water (?:leak\w* )?(?:on|onto) the floor)\b/u],
  ['electrical-fixture', 'maintenance', 'Electrical fixture', /\b(?:light|lamp|power|socket|outlet)\b/u],
  ['bathroom-cleaning', 'housekeeping', 'Bathroom cleaning', /\b(?:bathroom|washroom|restroom|toilet)\b.*\b(?:clean\w*|dirty|filthy)\b|\b(?:clean\w*|dirty|filthy)\b.*\b(?:bathroom|washroom|restroom|toilet)\b/u],
  ['room-cleaning', 'housekeeping', 'Room cleaning', /\b(?:housekeeping|clean(?:ing)? (?:my|the|our) room|room (?:is |needs )?(?:dirty|cleaning)|dirty (?:linen|sheets|floor))\b/u],
] as const;

export type RoomIssue = { key: typeof issues[number][0]; category: 'maintenance' | 'housekeeping'; summary: string; subject: string };
export type RoomAccess = { mode: 'awaiting-guest' | 'guest-cleared'; instruction: string };
export type ServiceDraft = { originalText: string; englishTranslation: string; issue: RoomIssue; access?: RoomAccess };

const symptoms = /\b(?:broken|freezing|too (?:cold|hot)|wont|isnt|arent|doesnt|not (?:working|responding|running|cooling)|unresponsive|leak\w*|drip\w*|clog\w*|flood\w*|dirty|filthy|needs? (?:cleaning|repair)|problem|issue|no (?:running|hot) water|stopped|stuck)\b/u;
const serviceVerb = /\b(?:report|fix|repair|look at|do something about|clean|send (?:someone|maintenance|housekeeping)|maintenance request)\b/u;
const noVisit = /\b(?:dont|do not|must not|please wait|no one should)\b.{0,36}\b(?:enter|come|send|knock|disturb)\b|\b(?:until (?:i|we) (?:call|ask|say|contact)|(?:come|clean\w*|housekeeping|maintenance|send someone) (?:back )?(?:later|tomorrow|after (?:lunch|dinner|breakfast|the meeting))|after (?:i|we) (?:call|wake|ask)|do not disturb|(?:going to|trying to|need to) sleep)\b/u;
const noService = /\b(?:dont|do not|no need to|skip|hold off on) (?:call|report|submit|send|file|raise|contact|log) (?:the |a |my |this |anyone from )?(?:maintenance|housekeeping|(?:maintenance |service )?(?:ticket|request)|(?:ac|air conditioning) (?:problem|issue))\b/u;

export function identifyRoomIssue(text: string): RoomIssue | undefined {
  const words = normalize(text);
  const found = (issues[0][3].test(words) ? issues[0] :
    issues[5][3].test(words) ? issues[5] : issues.slice(1).find(([, , , pattern]) => pattern.test(words)));
  if (!found) {
    if (/\b(?:room|here)\b/u.test(words) && /\b(?:freezing|too cold|too hot)\b/u.test(words)) {
      return { key: 'air-conditioning', category: 'maintenance', summary: 'Room temperature issue', subject: 'air conditioning' };
    }
    return;
  }
  const [key, category, name] = found;
  return { key, category, subject: name.toLowerCase(),
    summary: key === 'tap' && /\b(?:leak\w*|drip\w*)\b/u.test(words) ? 'Leaking bathroom tap' : name };
}

export function roomServiceRequest(text: string, original: string, translation: string) {
  const clauses = text.split(/(?<=[.!?;])\s+|\s*,?\s+\b(?:and|aur|plus|as well as)\b\s+/iu);
  const orderParts: string[] = [];
  const serviceParts: string[] = [];
  let continuesOrder = false;
  for (const part of clauses) {
    const words = normalize(part);
    const service = serviceVerb.test(words) || noVisit.test(words) || Boolean(identifyRoomIssue(part) && symptoms.test(words));
    const order = /^(?:please )?(?:send|bring|deliver|get (?:me|us)|give (?:me|us)|order|i (?:want|need|would like)|can (?:i|we) (?:get|have)|(?:do|ek|teen|char|paanch) .+\bbhejo)\b/u.test(words);
    const line = /^(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/u.test(words);
    continuesOrder = !service && (order || continuesOrder && line);
    (continuesOrder ? orderParts : serviceParts).push(part);
  }
  const detail = serviceParts.join(' and ').trim();
  const words = normalize(detail);
  const issue = identifyRoomIssue(detail);
  const followUp = /\b(?:already (?:told|reported|asked|called)|(?:status|update|progress) (?:of |on |for )|why hasnt anyone|when (?:will|is) (?:someone|anyone|maintenance|housekeeping)|still (?:waiting|pending|unresolved|not working)|(?:again|same) (?:problem|issue))\b/u.test(words);
  const release = !noVisit.test(words) && !noService.test(words) && /\b(?:ready for (?:housekeeping|maintenance|cleaning)|(?:can|may|please) (?:send|let) (?:housekeeping|maintenance|someone|staff)(?: come| in)? now|(?:housekeeping|maintenance|staff|someone) (?:can|may) (?:enter|come) now|clean (?:the|my) (?:room|bathroom) now)\b/u.test(words);
  if (release) {
    const releaseCategory = /\b(?:housekeeping|cleaning|clean)\b/u.test(words) ? 'housekeeping' :
      /\bmaintenance\b/u.test(words) ? 'maintenance' : undefined;
    return { issue: issue?.key === 'room-cleaning' && !/\b(?:room|bathroom)\b/u.test(words) ? undefined : issue, release, releaseCategory };
  }
  if (!issue && /\b(?:dont|do not|must not|no one should)\b.{0,36}\b(?:enter|knock|disturb)\b/u.test(words)) {
    return { roomPrivacy: detail, orderText: orderParts.join(' and ') };
  }
  if (noService.test(words) && !noVisit.test(words)) return { refused: true, orderText: orderParts.join(' and ') };
  if (followUp && !issue && /\b(?:maintenance|housekeeping|ticket|service request)\b/u.test(words)) return { genericFollowUp: true };
  if (/\b(?:what if|hypothetically|in case)\b/u.test(words) ||
      !issue || !(followUp || symptoms.test(words) || serviceVerb.test(words) || hasServiceFault(detail))) return;
  const restriction = detail.split(/(?<=[.!?;])\s+|\s+but\s+/iu).filter((part) => noVisit.test(normalize(part))).join(' ');
  const access: RoomAccess | undefined = restriction ? { mode: 'awaiting-guest', instruction: restriction } : undefined;
  const start = serviceParts.findIndex((part) => identifyRoomIssue(part) || serviceVerb.test(normalize(part)) || noVisit.test(normalize(part)));
  const description = orderParts.length === 0 ? text : start < 0 ? detail : serviceParts.slice(start).reduce((value, part) =>
    value ? `${value}${/[.!?;]$/u.test(value) ? ' ' : ' and '}${part}` : part, '').trim();
  const draft: ServiceDraft = { issue, ...(access && { access }), originalText: original === text ? description : original,
    englishTranslation: original === text ? description : translation || description };
  return { issue, draft, followUp, orderText: orderParts.join(' and ') };
}

export function findRoomTickets(tickets: readonly Escalation[], stayId: string, issue?: RoomIssue) {
  return tickets.filter((ticket) => ticket.stayId === stayId && !ticket.emergency && !ticket.fulfillment &&
    (!issue || (ticket.issue ?? identifyRoomIssue(ticket.englishTranslation || ticket.originalText))?.key === issue.key));
}

export function roomTicketStatus(ticket: Escalation, issue: RoomIssue) {
  const label = `I can see your existing ${issue.category} request for ${issue.subject}.`;
  if (ticket.status === 'Resolved') return `${label} The hotel has marked it resolved. If the issue remains, you can ask me to record a new request.`;
  if (ticket.access?.mode === 'awaiting-guest') return `${label} It is on hold until you tell us staff may come.`;
  return `${label} It is still pending. I’m sorry that it hasn’t been resolved yet.`;
}

export function selectiveServiceConsent(text: string, actions: readonly StoreAction[]) {
  const words = normalize(text);
  const order = actions.findIndex(({ type }) => type === 'PLACE_ORDER');
  const service = actions.findIndex(({ type }) => type === 'ADD_ESCALATION');
  if (order < 0 || service < 0) return;
  if (/^(?:please )?(?:cancel (?:both|them both)|(?:dont|do not) confirm either|neither)(?: please)?$/u.test(words)) {
    return { rejected: [order, service], preserve: false };
  }
  const orderAction = actions[order];
  const labels = orderAction.type === 'PLACE_ORDER' ? (orderAction.order.lines ?? []).map(({ name }) => normalize(name)) : [];
  const clauses = text.split(/[.!?;,]+|\b(?:and|but)\b/iu).map(normalize);
  const declined = (clause: string) => /\b(?:dont|do not|no|skip|leave|hold off|wait on)\b/u.test(clause);
  const serviceTarget = /\b(?:maintenance|housekeeping|cleaning|ticket|service request|report|ac (?:problem|issue)|tap|anyone|staff|enter|knock)\b/u;
  const orderTarget = /\b(?:order|delivery|send|bring|deliver|room service|water|food|drinks?)\b/u;
  const namesOrder = (clause: string) => orderTarget.test(clause) || labels.some((label) => ` ${clause} `.includes(` ${label} `));
  const ordinal = clauses.map((clause) => /^(?:yes )?(?:please )?(?:confirm|accept|go ahead with) (?:only )?(?:the )?(first|second|1st|2nd)(?: (?:one|action|request))?(?: only| please)?$/u.exec(clause)?.[1]).find(Boolean);
  const serviceDenied = clauses.some((clause) => declined(clause) && serviceTarget.test(clause));
  const orderDenied = clauses.some((clause) => declined(clause) && namesOrder(clause) && !serviceTarget.test(clause));
  const onlyOne = /\b(?:just|only|for now)\b/u.test(words);
  const serviceYes = clauses.some((clause) => !declined(clause) && serviceTarget.test(clause) && /\b(?:confirm|go ahead|report|submit|file|send|just|only|for now)\b/u.test(clause));
  const orderYes = clauses.some((clause) => !declined(clause) && !serviceTarget.test(clause) && namesOrder(clause) &&
    /\b(?:confirm|go ahead|place|send|bring|deliver|just|only|for now)\b/u.test(clause));
  const preserve = /\b(?:keep|save|hold)\b.*\b(?:for later|pending)\b/u.test(words);
  const rejected = [orderDenied ? order : -1, serviceDenied ? service : -1].filter((index) => index >= 0);
  if (ordinal) {
    const index = /^(?:first|1st)$/u.test(ordinal) ? 0 : 1;
    return rejected.includes(index) ? { rejected, preserve: false } : { index, rejected, preserve };
  }
  if (!orderDenied && orderYes && (serviceDenied || onlyOne && !serviceYes)) return { index: order, rejected, preserve };
  if (!serviceDenied && serviceYes && (orderDenied || onlyOne && !orderYes)) return { index: service, rejected, preserve };
  if (serviceDenied || orderDenied || (onlyOne && (orderYes || serviceYes))) return { rejected, preserve: false };
}
