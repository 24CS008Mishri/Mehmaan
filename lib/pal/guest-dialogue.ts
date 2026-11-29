import { normalize } from '../voice/parse';

type SocialCue = 'farewell' | 'finished' | 'no' | 'thanks' | 'wait' | 'later' | 'yes' | 'modifier';
const clauses: [SocialCue, RegExp][] = [
  ['farewell', /^(?:goodbye|good bye|bye(?: bye)?|see you(?: later)?|talk to you later|have a (?:good|great|nice) day|(?:you can )?stop listening(?: now)?|(?:please )?(?:end|close) (?:this |the )?(?:conversation|call)(?: now)?|अलविदा|फिर मिलेंगे|આવજો|ફરી મળીશું)(?: |$)/u],
  ['finished', /^(?:thats (?:all|it|everything)(?: (?:i need(?:ed)?|from me))?|that (?:is|would be|will be) (?:all|it|everything)|(?:im|were|i am|we are) (?:all set|good|fine|done|sorted|okay)|(?:no|nothing) (?:else|more)(?: (?:i need|(?:is )?(?:needed|required)))?|nothing (?:else )?(?:for me|at the moment)|(?:i|we) (?:dont|do not) (?:need|want) (?:anything else|anything more|any more help|any further help)|all good|all sorted|all set|everything(?:s| is) (?:fine|done|sorted)|bas(?: itna hi| ho gaya)?|aur kuch nahi(?: chahiye)?|बस(?: इतना ही| हो गया)?|और कुछ नहीं(?: चाहिए)?|બસ(?: એટલું જ| થઈ ગયું)?|બીજું કંઈ(?: જોઈએ)? નહીં)(?: |$)/u],
  ['wait', /^(?:not yet|hold on|wait(?: a (?:moment|minute|second))?|give me (?:a|one) (?:moment|minute|second)|(?:let me |i need to )think(?: about it)?)(?: |$)/u],
  ['later', /^(?:not (?:right now|now|at the moment)|maybe later|abhi nahi|अभी नहीं|હમણાં નહીં)(?: |$)/u],
  ['no', /^(?:no(?:pe| nah)?|nah|negative|nahi|nahin|नहीं|ના|નહીં)(?: |$)/u],
  ['thanks', /^(?:thanks(?: a lot)?|thank you|thankyou|much appreciated|(?:i )?appreciate (?:it|your help)|shukriya|dhanyavaad|dhanyavad|शुक्रिया|धन्यवाद|આભાર|gracias)(?: |$)/u],
  ['yes', /^(?:yes|yep|yeah|sure|okay|ok|haan|han|हाँ|हां|जी हाँ|હા)(?: |$)/u],
  ['modifier', /^(?:for (?:now|today|the moment|your (?:help|time)|helping|asking|checking(?: in)?)|at the moment|right now|today|anyway|very much|again|please|so much|here|i think|and|ji|जी|જી)(?: |$)/u],
];

export function trimSpeechFillers(text: string) {
  return text.trim().replace(/^(?:(?:u+h+|u+m+|erm+|a+h+|oh|h+m+|well|so|अं|उम्|હમ્)(?:[\s,.!?…—-]+|$))+/iu, '')
    .replace(/\s+(?:u+h+|u+m+|erm+|h+m+)[.!?…]*$/iu, '');
}

function socialCues(text: string) {
  const found = new Set<SocialCue>();
  let rest = normalize(trimSpeechFillers(text));
  while (rest) {
    const entry = clauses.find(([, pattern]) => pattern.test(rest));
    if (!entry) return;
    found.add(entry[0]);
    rest = rest.replace(entry[1], '');
  }
  return found;
}

export function guestDialogue(text: string): { kind: 'end' | 'decline' | 'wait' | 'later' | 'thanks' | 'yes' | 'request'; request?: string } | undefined {
  const cleaned = trimSpeechFillers(text);
  const cues = socialCues(cleaned);
  if (cues) {
    if (cues.has('farewell')) return { kind: 'end' };
    if (cues.has('yes') && cues.has('no')) return;
    if (cues.has('finished')) return { kind: 'end' };
    if (cues.has('wait')) return { kind: 'wait' };
    if (cues.has('later')) return { kind: 'later' };
    if (cues.has('no')) return { kind: 'decline' };
    if (cues.has('yes')) return { kind: 'yes' };
    if (cues.has('thanks')) return { kind: 'thanks' };
    return;
  }

  // A polite decline or thanks can introduce a separate request in the same turn.
  const mixed = /^(.*?)(?:\s*[,;.!?]+\s*|\s+(?=(?:but|however|instead|actually|also|lekin|magar|लेकिन|મગર|પણ|(?:could|can|would) you|i (?:need|want|would like)|(?:please )?(?:send|bring|show|tell|report))(?:\s|$)))(?:(?:but|however|instead|actually|also|lekin|magar|लेकिन|મગર|પણ)\s+)?(.+)$/iu.exec(cleaned);
  const opening = mixed && socialCues(mixed[1]);
  const tail = mixed?.[2].trim();
  if (opening && tail && !socialCues(tail) &&
      (opening.has('yes') || opening.has('no') || opening.has('thanks') || opening.has('finished'))) {
    return { kind: 'request', request: tail };
  }
  const yes = /^(?:yes|yep|yeah|sure|okay|ok|haan|han|हाँ|हां|હા)[,!.:\s]+(?:please\s+)?(.+)$/iu.exec(cleaned)?.[1];
  if (yes && !socialCues(yes)) return { kind: 'request', request: yes };
}
