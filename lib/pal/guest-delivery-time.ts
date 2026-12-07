import type { InventoryItem } from '../inventory';
import { normalize } from '../voice/parse';
import { formatHotelClock, parseHotelClock } from './guest-information';
import { catalogMentions } from './guest-order';

const instruction = /\b(?:send|deliver|bring|prepare|serve|schedule|hold|delay|postpone|drop off|(?:can|could|may) (?:i|we) (?:have|get))\b/iu;
const immediate = /\b(?:right now|straight away|immediately|as soon as possible)\b/iu;
const date = /\b(today|tomorrow|tonight|the day after tomorrow|(?:next )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d{4}-\d{2}-\d{2})\b/iu;
const time = /\b(?:at|by|after|for(?=\s+(?:\d{1,2}:|\d{1,4}\s*[ap]m\b|noon|midnight)))\s+(\d{3,4}(?=\s*[ap]m\b)(?:\s*[ap]m\b)?|\d{1,2}(?::\d\d)?(?:\s*[ap]m\b)?|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s*[ap]m\b)?|noon|midnight)(?![\d:])/iu;
const dayPart = /\b(morning|afternoon|evening|night)\b/iu;
const delay = /\b(?:in\s+(?:\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|sixty)\s+(?:minutes?|hours?)|(?:after|before|until)\s+(?:(?:my|our|the)\s+)?(?:meeting|call|conference|class|appointment|lunch|dinner|breakfast|check[ -]?in)|(?:do not|dont)\s+(?:send|deliver|bring|prepare)[^.?!]+(?:now|yet)|later(?:\s+today)?|not now)\b/iu;

function whenFor(clause: string) {
  const day = date.exec(clause)?.[1];
  const part = dayPart.exec(clause)?.[1]?.toLowerCase();
  const raw = time.exec(clause)?.[1]?.trim().replace(/^(\d{1,2})(\d\d)(\s*[ap]m)$/iu, '$1:$2$3');
  if (raw && /^(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/iu.test(raw) &&
      /\b(?:bottles?|cups?|servings?|pieces?)\b/iu.test(clause.slice(clause.indexOf(raw) + raw.length).trimStart().split(/\s+/u)[0] ?? '')) return;
  if (day || raw || part && /\b(?:this|in the)\s+(?:morning|afternoon|evening)\b/iu.test(clause)) {
    const minute = raw ? parseHotelClock(raw, day === 'tonight' || part === 'afternoon' || part === 'evening' || part === 'night' ? 'pm' :
      part === 'morning' ? 'am' : undefined) : undefined;
    const display = minute === undefined ? raw : formatHotelClock(minute);
    const dayLabel = day && !/^(?:today|tomorrow|tonight|the day after tomorrow)$/iu.test(day) ? `on ${day}` : day;
    return { detail: [dayLabel, display ? `at ${display}` : part].filter(Boolean).join(' ') };
  }
  const relative = delay.exec(clause)?.[0];
  if (relative) return { detail: /^(?:do not|dont|not now)/iu.test(relative) ? 'later' : relative };
  const informal = /\b(?:in half an hour|at (?:half|quarter) (?:past|to) [a-z]+|after (?:work|school|my shift)|next week)\b/iu.exec(clause)?.[0];
  if (informal) return { detail: informal };
  if (/\b(?:schedule|postpone|delay)\b/iu.test(clause)) return { detail: 'for a later time' };
}

export function scheduledDeliveryReply(text: string, catalog: readonly InventoryItem[], context: readonly InventoryItem[] = []) {
  const clauses = text.replace(/\b([ap])\s*\.\s*m\b\.?/giu, '$1m').replace(/['’]/gu, '').split(/(?<=[.!?;])\s+|\s+but\s+/iu);
  const matches = clauses.flatMap((clause) => {
    if (!instruction.test(clause) || /^\s*(?:when|what time|how long|has|did|is|was|will my order|can you tell|could you tell)\b/iu.test(clause)) return [];
    const timing = whenFor(clause);
    return timing ? [{ clause, ...timing }] : [];
  });
  if (!matches.length) return;
  const selected = matches.at(-1)!;
  const extract = (value: string) => [...new Set(catalogMentions(value, catalog).flatMap(({ ids }) => ids))];
  const local = extract(selected.clause);
  const ids = local.length ? local : extract(text);
  const items = ids.length ? catalog.filter(({ id }) => ids.includes(id)) : context;
  if (!items.length && !/\b(?:order|it|them|delivery|food|meal|breakfast|lunch|dinner|room service|drinks?|send|bring)\b/u.test(normalize(text))) return;
  const last = clauses.at(-1) ?? '';
  if (last !== selected.clause && instruction.test(last) && immediate.test(last) && !/\b(?:dont|not|never)\b/iu.test(last)) return;
  const item = items.length === 1 ? `the ${items[0].englishName.toLowerCase()}` : 'your room-service delivery';
  return `I understand that you want ${item} ${selected.detail}. Scheduled delivery is not currently supported through VAANI. Please arrange it with reception.`;
}
