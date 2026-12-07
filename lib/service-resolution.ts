import { normalize } from './voice/parse';

export type ServiceCompletion = { note: string; completed: boolean };
export const resolutionNoteLimit = 500;

export function serviceWorkOutstanding(text: string) {
  const words = normalize(text);
  const incomplete = /\b(?:not (?:yet )?(?:fixed|repaired|resolved|finished|completed|restored|working|tested|verified|done)|(?:havent|hasnt|hadnt|didnt|couldnt|cannot|cant) (?:yet )?(?:fix|fixed|repair|repaired|resolve|resolved|finish|finished|complete|completed|restore|restored|test|tested|verify|verified|done|do)|still (?:broken|leaking|blocked|failing|unresolved|not working|needs?|waiting)|(?:waiting|awaiting) (?:for )?(?:parts|repair|maintenance|a technician)|(?:repair|work|fix|resolution) (?:is )?(?:pending|planned|scheduled|outstanding|deferred|on hold))\b/u;
  const planned = /\b(?:will|ill|well|theyll|shell|hell|going to|plan(?:ning)? to|scheduled to|need to|needs to|to be)\s+(?:(?:try|come back) to |(?:still|just) )?(?:fix(?:ed)?|repair(?:ed)?|resolve(?:d)?|replace(?:d)?|restore(?:d)?|finish(?:ed)?|complete(?:d)?|test(?:ed)?|verify|verified|do (?:it|the work)|work on it|take care of it)\b/u;
  const timed = /(?:^\s*|[.!?;]\s*|\b(?:then|to)\s+)(?:fix|repair|resolve|replace|restore|finish|complete|verify|test)\b[^.!?;]{0,60}\b(?:tomorrow|later|next (?:week|shift|month)|pending)\b/iu;
  const unresolved = /\b(?:no (?:repair|repairs|work) (?:was |were |has been |have been )?(?:done|completed|performed)|(?:remains?|is) unresolved)\b/u;
  return incomplete.test(words) || planned.test(words) || timed.test(text) || unresolved.test(words);
}

export function serviceCompletionError(completion?: ServiceCompletion) {
  const note = completion?.note.trim() ?? '';
  if (serviceWorkOutstanding(note)) return 'The work is still planned or incomplete. Leave the request open until it is resolved.';
  if (completion?.completed !== true) return 'Confirm that the issue is resolved before completing the request.';
  if (note.length < 8 || note.length > resolutionNoteLimit || !/\p{L}/u.test(note)) {
    return 'Enter a brief note describing the completed work.';
  }
}
