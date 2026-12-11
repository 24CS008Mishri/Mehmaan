import { floors, isRoom } from '../hotel/layout';
import type { RoomOperationsView } from '../intelligence/operations';
import { normalize } from '../voice/parse';

type Task = RoomOperationsView['tasks'][number];

export const housekeepingTopic = /\b(?:housekeeping|cleaning|need(?:s)? clean(?:ing|ed)|safai|safaai)\b|सफाई|સફાઈ/u;
export const pendingOnly = /\b(?:pending|waiting|unclaimed|unassigned)\b|लंबित|બાકી/u;
export const floorFollowup = /^(?:and |what about |how about |only |on )/u;

export function floorFilter(text: string) {
  const selectors = /\b(?:(ground|first|second|third|\d+) floor|floor (ground|first|second|third|\d+))\b/gu;
  const selected = new Set([...text.matchAll(selectors)].map(([, before, after]) => {
    const value = before ?? after;
    return floors.find(({ id, index }) => value === id || value === String(index))?.id ?? 'invalid';
  }));
  if (/(?:पहली मंजिल|पहली मंज़िल|પહેલો માળ|પહેલા માળ|pehl[ai] (?:manzil|manjil|maal))/u.test(text)) selected.add('first');
  if (/(?:दूसरी मंजिल|दूसरी मंज़िल|બીજો માળ|બીજા માળ|\b(?:doosr[ai]|dusr[ai]|bij[ao]) (?:manzil|manjil|maal|floor)\b)/u.test(text)) selected.add('second');
  if (/(?:भूतल|ગ્રાઉન્ડ ફ્લોર)/u.test(text)) selected.add('ground');
  if (selected.size > 1 || /\b(?:ground|first|second|third|\d+) (?:or|and) (?:ground|first|second|third|\d+) floor\b/u.test(text)) return 'invalid';
  if (selected.size === 1) return [...selected][0];
  if (/\b(?:which floor has the most|which is the busiest floor|busiest floor)\b/u.test(text)) return;
  if (/\b(?:floor|manzil|manjil|maal|upstairs|downstairs)\b|मंज़िल|मंजिल|માળ|ફ્લોર/u.test(text)) return 'invalid';
}

export function roomFilter(text: string) {
  const room = /(?:\broom|कमरा|कमरे|रूम|રૂમ)\s+(\d{1,6})\b/u.exec(text)?.[1];
  return room && (isRoom(room) ? room : 'invalid');
}

export const taskVersion = ({ room, status, worker, claimedAt, completedAt }: Task) =>
  JSON.stringify([room, status, worker, claimedAt, completedAt]);

export function requestedTask(text: string, tasks: Task[], references: { id: string; version: string }[]) {
  const room = roomFilter(text);
  if (room) return tasks.filter(task => task.room === room);
  const ordinal = /\b(first|second|third|fourth|fifth) (?:one|task)\b/u.exec(text)?.[1];
  const first = /\b(?:pehla|pehli|pahelu|pehlu) (?:wala|vali|task)\b|पहला वाला|पहली वाली|પહેલું કામ|પહેલો વાળો/u.test(text);
  const index = ordinal ? ['first', 'second', 'third', 'fourth', 'fifth'].indexOf(ordinal) :
    first || /\b(?:that|this|it)\b/u.test(normalize(text)) && references.length === 1 ? 0 : -1;
  if (index < 0) return [];
  const entry = references[index];
  return entry ? tasks.filter(task => task.id === entry.id && taskVersion(task) === entry.version) : [];
}
