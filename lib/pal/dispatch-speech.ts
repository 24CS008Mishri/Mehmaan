import { explicitRoomNumbers, normalize, spokenNumber } from '../voice/parse';

const ordinalWords = [
  ['first', '1st', 'pehla', 'pehli', 'पहला', 'पहली', 'पहले', 'પહેલો', 'પહેલી', 'પ્રથમ', 'next', 'oldest', 'earliest', 'top', 'अगला', 'આગળનો'],
  ['second', '2nd', 'dusra', 'doosra', 'दूसरा', 'दूसरी', 'બીજો', 'બીજી', 'બીજું'],
  ['third', '3rd', 'teesra', 'तीसरा', 'तीसरी', 'ત્રીજો', 'ત્રીજી'],
  ['fourth', '4th', 'chautha', 'चौथा', 'ચોથો'],
];
const orderWord = /^(?:orders?|deliver(?:y|ies)|ऑर्डर|आर्डर|ઓર્ડર|ઑર્ડર|डिलीवरी|ડિલિવરી)$/u;
const robotWord = /^(?:robots?|bots?|रोबोट|રોબોટ|बॉट|બોટ)$/u;
const newestWord = /^(?:newest|latest|last|recent|आखिरी|છેલ્લો)$/u;
export const dispatchFields = ['room', 'robot', 'ordinal'] as const;

function readOrdinal(word: string) {
  const position = ordinalWords.findIndex((forms) => forms.includes(word)) + 1;
  return newestWord.test(word) ? -1 : position || Number(/^(\d{1,3})(?:st|nd|rd|th)$/u.exec(word)?.[1]) || undefined;
}

export function dispatchSpeech(text: string) {
  const clean = normalize(text);
  const words = clean.split(' ').flatMap((word) => {
    const suffix = /^(\d+)(?:નો|ની|નું|ના|का|की|के|s)$/u.exec(word);
    if (suffix) return [suffix[1]];
    return [word];
  });
  const rooms = [...new Set(words.reduce((found, word, index) => {
    const preceding = words[index - 1];
    if (/^(?:room|कमरा|कमरे|रूम|રૂમ)$/u.test(word) && /^\d{3,4}$/u.test(preceding ?? '')) found.push(preceding);
    return found;
  }, explicitRoomNumbers(words)))];
  const room = rooms.length === 1 ? rooms[0] : undefined;
  const robots = new Set(words.flatMap((word, index) => {
    if (!robotWord.test(word)) return [];
    const start = index + (/^(?:number|no|नंबर|નંબર)$/u.test(words[index + 1] ?? '') ? 2 : 1);
    const position = readOrdinal(words[index - 1] ?? '');
    const robot = spokenNumber(words[start]?.replace(/ને$/u, '')) ??
      (position && position > 0 ? position : undefined);
    return robot === undefined ? [] : [robot];
  }));
  const robot = robots.size === 1 ? [...robots][0] : undefined;
  const positions = new Set(words.flatMap((word, index) => {
    const position = readOrdinal(word);
    const next = words[index + 1] ?? '';
    if (!position || robotWord.test(next) || robotWord.test(words[index - 1] ?? '')) return [];
    const byOrder = words.slice(index + 1, index + 5).some((part) => orderWord.test(part)) || orderWord.test(words[index - 1] ?? '');
    const standalone = /^(?:one|વાળો|वाला)$/u.test(next) ||
      words.every((part) => part === word || /^(?:the|one|वाला|વાળો|please|actually|instead|use|make|it|go|with)$/u.test(part));
    return byOrder || standalone ? [position] : [];
  }));
  const ordinal = positions.size === 1 ? [...positions][0] : undefined;
  const hasOrder = words.some((word) => orderWord.test(word));
  const mentionsRobot = words.some((word) => robotWord.test(word));
  const contextual = /\b(?:it|this|that|same|the one|those)\b|વાળો|वाला/u.test(clean);
  const hypothetical = /^(?:what|how|which|who|why|when|would it|is|are|was|did)\b/u.test(clean);
  const negative = /\b(?:dont|do not|never|without|not yet|shouldnt|should not|cannot|cant)\b|मत|नहीं|નહીં|નથી/u.test(clean);
  const explicitAssign = /\b(?:assign(?:ed)?|reassign|allocate|dispatch|delegate)\b|असाइन|सौंप|સોંપ|અસાઇન/u.test(clean);
  const action = /\b(?:give|put|take|handle(?:d)?|process|send|route|deliver|carry|task|responsible for|hand (?:it |this |that )?off)\b|दे दो|दीजिए|આપ/u.test(clean) ||
    /\b(?:de do|de dijiye|bhej do|sambhal lo)\b/u.test(clean);
  const correction = /\b(?:actually|instead|switch|change|rather|use|correction|matlab)\b|असल में|બદલે|ખરેખર/u.test(clean);
  const references = new Set([
    ...text.matchAll(/\b(?:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|demo-order-\d+)\b/giu),
    ...text.matchAll(/\b(?:ref(?:erence)?|order)\s+([a-f0-9]{8})\b(?!-)/giu),
  ].map((match) => (match[1] ?? match[0]).toLowerCase()));
  const reference = references.size === 1 ? [...references][0] : undefined;
  const assign = !hypothetical && !negative && (explicitAssign && (hasOrder || mentionsRobot || room || reference || contextual) ||
    action && (hasOrder || reference || contextual && (mentionsRobot || /\b(?:handle|process|dispatch)\b/u.test(clean))) ||
    mentionsRobot && (hasOrder || reference) && /\buse\b/u.test(clean));
  const query = !assign && (hasOrder || /\bqueue\b|कतार|કતાર/u.test(clean)) &&
    (hypothetical && !/^(?:what happens if|how (?:do|can) i)\b/u.test(clean) ||
      /\b(?:show|list|read|current|status)\b|^(?:the )?(?:pending|waiting|order queue)\b|बताओ|બતાવો/u.test(clean) &&
      !(correction && (ordinal || room || mentionsRobot)));
  const reviseRobot = !hypothetical && !negative && mentionsRobot && (correction || /\bother\b/u.test(clean));
  const otherRobot = mentionsRobot && /\bother\b|दूसरे|બીજા/u.test(clean);
  const bulk = /\b(?:all|both|every|each|multiple|several|two|three|\d+)\s+(?:(?:the|waiting|pending|queued)\s+)*(?:orders|deliveries)\b|सभी ऑर्डर|બધા ઓર્ડર/u.test(clean);
  const inferIntent = !assign && !query && !negative && !hypothetical && !correction && !bulk &&
    hasOrder && robot !== undefined && Boolean(room || ordinal || reference) &&
    !/\b(?:load|loaded|release|recall|handover|collect|collected|cancel|delivered|arrived|available|busy|stock|cash|payment)\b/u.test(clean);
  return { assign, inferIntent, query, negative, hypothetical, correction, contextual, bulk, reviseRobot, otherRobot,
    hasOrder, mentionsRobot, room, robot, ordinal, reference, conflictingRooms: rooms.length > 1,
    conflictingRobots: robots.size > 1, conflictingOrdinals: positions.size > 1, conflictingReferences: references.size > 1 };
}

export type DispatchHint = { assign?: true; robot?: number };
