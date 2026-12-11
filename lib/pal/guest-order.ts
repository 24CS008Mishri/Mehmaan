import { formatINR, type BillLine } from '../billing';
import type { InventoryItem } from '../inventory';
import { normalize, spokenNumber } from '../voice/parse';
import { quantityCorrection } from './repair';

export type DraftOrderLine = { ids: string[]; quantity: number; note?: string };
type Mention = DraftOrderLine & { start: number; end: number; explicitQuantity: boolean };
type Edit = { kind: 'revise'; lines: DraftOrderLine[] } | { kind: 'clarify'; message: string };
const quantities = 'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|\\d+';
const quantityUnit = /^(?:cups?|bottles?|pieces?|plates?|packs?|packets?|servings?|bowls?|sachets?|glasses?|units?)$/u;
const connect = /\b(?:and|plus|as well as|aur|ane)\b|और|અને/u;
const nextLine = /^(?:please )?(?:also )?(?:(?:send|bring|order|deliver|request|add)(?: (?:me|us))?|get (?:me|us))$/u;
const trailingRequest = /(?:\s+(?:please|chahiye|bhej do|de do|moklo|aapo|aapjo|chahiye ji)|\s*(?:चाहिए|भेज दो|दे दो|મોકલો|આપો|જોઈએ))+$/u;
const readOnly = /\b(?:do (?:you|you guys|you folks|yall|they) (?:happen to )?(?:have|stock|carry|sell|serve)|have you got|is there|are there|available|availability|in stock|how much|prices?|pricing|costs?|if (?:i|we) (?:were to )?(?:order|buy|get|take)|how many .* left|mil(?:ta|ti|te) ha[i]|hai kya|(?:daam|kitne? ka|kitni ki|kitne? ki)|(?:su|shu) .* (?:male|chhe)|ketl\w* (?:rupiya|bhav))\b|उपलब्ध|कितने की|कितने का|कीमत|दाम|क्या[^।]*(?:है|मिले)|ઉપલબ્ધ|ભાવ|કેટલા|કેટલી|(?:શું|છે કે)/u;
const buyer = /\b(?:send|bring|order|deliver|get (?:me|us)|give (?:me|us)|(?:i|we) (?:need|want|would like|will take|ll take)|(?:can|could|may) (?:i|we) (?:have|get)|chahiye|bhej\w*|de do|dena|mokl\w*|aapo|apjo|joie|joye|joitu|lavjo|laavo)\b|भेज|चाहिए|दे दो|दीजिए|ला दो|મોકલ|આપો|આપજો|જોઈએ|લાવો/u;
const correctionMarker = /\b(?:actually|sorry|i mean|make (?:it|that)|instead(?: of)?|rather|matlab)\b|असल में|માફ કરશો|ખરેખર/giu;
const romanGujaratiRequest = /\b(?:aapjo|aapsho|mokljo|moklavo|lavsho)\b/u;
const explicitDecline = /^(?:please )?(?:(?:no|no thanks|nah) )?(?:leave it|forget it|never mind|nevermind|skip it|drop it|leave (?:the|my|that) order|dont bother)(?: please| thanks)?$/u;

export function declinesOrderQuote(text: string) {
  return explicitDecline.test(normalize(text).replace(/^(?:actually|sorry) /u, ''));
}

function singular(word: string) {
  return word.replace(/\b(sandwich|toothbrush)es\b/gu, '$1').replace(/\b([a-z]{3,})s\b/gu, '$1');
}

function itemAliases(catalog: readonly InventoryItem[]) {
  const entries = new Map<string, Set<string>>();
  for (const item of catalog) {
    for (const alias of [item.englishName, item.hindiName ?? '', ...item.aliases]) {
      const name = singular(normalize(alias));
      if (!name) continue;
      const ids = entries.get(name) ?? new Set<string>();
      ids.add(item.id);
      entries.set(name, ids);
    }
  }
  return { entries, longest: Math.max(0, ...[...entries.keys()].map((name) => name.split(' ').length)) };
}

function mentions(text: string, catalog: readonly InventoryItem[]) {
  const words = normalize(text).split(' ');
  const { entries, longest } = itemAliases(catalog);
  const items: Mention[] = [];
  for (let index = 0; index < words.length; index++) {
    for (let size = Math.min(longest, words.length - index); size > 0; size--) {
      const ids = entries.get(singular(words.slice(index, index + size).join(' ')));
      if (!ids) continue;
      const unit = words[index - 1] === 'of' ? index - 2 : index - 1;
      let at = (quantityUnit.test(words[unit] ?? '') || [...ids].some((id) => {
        const label = catalog.find((item) => item.id === id)?.unit.toLowerCase();
        return label && [label, `${label}s`].includes(words[unit]);
      })) ? unit - 1 : index - 1;
      // Sizes such as “two 500 ml bottles of water” are part of the catalogue alias, not the count.
      const count = spokenNumber(words[at]);
      const explicitQuantity = count !== undefined || ['a', 'an'].includes(words[at]);
      if (!explicitQuantity) at = index;
      items.push({ ids: [...ids], quantity: count ?? 1, start: at, end: index + size, explicitQuantity });
      index += size - 1;
      break;
    }
  }
  return { words, items };
}

export function catalogMentions(text: string, catalog: readonly InventoryItem[]) {
  return mentions(text, catalog).items;
}

export function splitOrderPricing(text: string) {
  const clauses = text.split(/(?<=[.!?;])\s+|,?\s+and\s+(?=(?:do (?:i|we) (?:have|need) to pay|are .*complimentary|is .*free))/iu);
  const pricing = /\b(?:have to pay|need to pay|will .+ (?:cost|be charged)|are .*complimentary|is .*free|do you charge)\b/iu;
  const ordering = clauses.filter((clause) => buyer.test(normalize(clause)) && !readOnly.test(normalize(clause)));
  if (ordering.length && clauses.some((clause) => !ordering.includes(clause) && pricing.test(clause))) return ordering.join(' ');
}

export function orderRequest(text: string, catalog: readonly InventoryItem[]) {
  const normalized = normalize(text);
  if (readOnly.test(normalized)) return { kind: 'inquiry' as const, items: catalogMentions(text, catalog) };
  const clauses = text.split(/(?<=[.!?;])\s+/u);
  const instructions = clauses.filter((clause) => buyer.test(normalize(clause)) || romanGujaratiRequest.test(normalize(clause)));
  const { words, items } = mentions(instructions.length && instructions.length < clauses.length ? instructions.join(' and ') : text, catalog);
  if (!items.length) return;
  if (/^(?:please )?(?:(?:i|we) (?:dont|do not) want|(?:dont|do not) (?:send|bring|get))\b/u.test(normalized) &&
    !/\b(?:my|the|this|that) order\b/u.test(normalized)) return { kind: 'decline' as const };
  const unknownSandwich = items.some(({ start, end }) => {
    const variant = words.slice(Math.max(0, start - 1), end).join(' ');
    return /^(?:cheese|vegetable|veggie|paneer) sandwich(?:es)?$/u.test(variant) &&
      /^sandwich(?:es)?$/u.test(words[start]);
  });
  const gaps = [words.slice(0, items[0].start), ...items.map(({ end }, index) => words.slice(end, items[index + 1]?.start))];
  if (!buyer.test(normalized) && !romanGujaratiRequest.test(normalized) &&
      gaps.some((gap) => gap.join(' ').replace(connect, '').trim().replace(/^(?:please$|(?:with(?:out)?|no|extra|less) .+)/u, ''))) return;
  const lines = items.map(({ ids, quantity, end }, index): DraftOrderLine => {
    const suffix = words.slice(end, items[index + 1]?.start).join(' ');
    const note = /^(?:with(?:out)? |no |extra |less |on the side\b).+/u.exec(suffix.split(connect)[0].trim())?.[0]
      ?.replace(trailingRequest, '').trim();
    return { ids, quantity, ...(note && { note: note.slice(0, 100) }) };
  });
  const unsupportedSpecifier = unknownSandwich || gaps.slice(1).some(([next]) => /^(?:kits?|bundles?|sets?|combos?|packs?)$/u.test(next ?? ''));
  const alternatives = gaps.slice(1, -1).some(gap => gap.some(word => /^(?:or|ya|या|અથવા)$/u.test(word)));
  const negatedLine = gaps.slice(1, -1).some(gap => /(?:^|\s)(?:not|no|without|skip|dont|do not|nahi|nathi)$/u.test(gap.join(' ')));
  const incomplete = unsupportedSpecifier || alternatives || negatedLine || gaps.some((gap, index) => index === 0 ? new RegExp(`\\b(?:${quantities}|a|an)\\b.+(?:${connect.source})$`, 'u').test(gap.join(' ')) :
    gap.join(' ').split(connect).slice(1).some((part) => {
      const tail = part.trim();
      if (!tail || index < gaps.length - 1 && nextLine.test(tail)) return false;
      return !/^(?:please$|thanks$|for (?:me|us)$|(?:send|bring|deliver) (?:it|them)$|with(?:out)?\b|no\b|extra\b|less\b)/u.test(tail);
    }));
  return { kind: 'order' as const, lines, incomplete, unsupportedSpecifier, alternatives };
}

export function itemChoice(text: string, candidates: readonly InventoryItem[]) {
  const clean = normalize(text);
  if (/\b(?:not|dont|without|neither)\b|नहीं|નહીં/u.test(clean)) return;
  const ordinal = /^(?:(?:option|number) )?(?:the )?(first|second|third|1|2|3|one|two|three)(?: (?:option|one|ones|please))?$/u.exec(clean)?.[1];
  if (ordinal) {
    const ranks: Record<string, number> = { first: 1, second: 2, third: 3 };
    return candidates[(spokenNumber(ordinal) ?? ranks[ordinal]) - 1];
  }
  const size = /\b(?:bigger|larger|largest|large|big|smaller|smallest|small)\b|बड़ी|बड़ा|छोटी|छोटा|મોટી|મોટા|નાની|નાના/u.test(clean);
  const price = /\b(?:cheaper|cheapest|lower priced|more expensive|pricier|costlier)\b|सस्ती|सस्ता|સસ્તી|સસ્તું/u.test(clean);
  if (size || price) {
    const value = (item: InventoryItem) => size ? item.volumeMl : item.pricePaise;
    const largest = /\b(?:bigger|larger|largest|large|big|more expensive|pricier|costlier)\b|बड़ी|बड़ा|મોટી|મોટા/u.test(clean);
    if (candidates.some((item) => value(item) === undefined)) return;
    const values = candidates.map((item) => value(item)!);
    const best = largest ? Math.max(...values) : Math.min(...values);
    const matches = candidates.filter((item) => value(item) === best);
    return matches.length === 1 ? matches[0] : undefined;
  }
  if (buyer.test(clean) || readOnly.test(clean)) return;
  const [match, extra] = mentions(clean, candidates).items;
  return !extra && match?.ids.length === 1 ? candidates.find((item) => item.id === match.ids[0]) : undefined;
}

function revisedQuantity(text: string): { count: number; relative: boolean } | undefined {
  const clean = normalize(text);
  const relative = new RegExp(`\\b(?:(${quantities}) (more|less|fewer)|(?:add|remove|subtract|take off) (${quantities}))\\b`, 'u').exec(clean);
  if (relative) return { count: (spokenNumber(relative[1] ?? relative[3]) ?? 0) *
    (relative[2] === 'more' || relative[0].startsWith('add ') ? 1 : -1), relative: true };
  const absolute = new RegExp(`^(?:(?:actually|sorry|please) )?(?:make (?:it|that|them)|change (?:it|that|the quantity) to|set (?:it|the quantity) to) (${quantities})$`, 'u').exec(clean);
  const count = absolute ? spokenNumber(absolute[1]) : quantityCorrection(text);
  if (count !== undefined) return { count, relative: false };
}

export function orderEdit(text: string, catalog: readonly InventoryItem[], draft: readonly DraftOrderLine[] = []): Edit | undefined {
  const clean = normalize(text);
  if (readOnly.test(clean)) return;
  const segments = text.split(correctionMarker).map((segment) => segment.trim());
  const [opening] = segments;
  const initial = segments.length > 1 ? orderRequest(opening, catalog) : undefined;
  const lines = initial?.kind === 'order' && !initial.incomplete ? initial.lines : draft;
  if (!lines.length) return;
  const modifier = /^(?:actually |please )?(without sugar|no sugar|with no sugar)(?: (?:please|(?:baaki|baki) same (?:rakho|rakhna)|keep (?:the rest|everything else) (?:the )?same))?$/u.exec(clean)?.[1];
  if (modifier) {
    const eligible = lines.filter(line => line.ids.length === 1 && /^(?:coffee|tea)$/u.test(line.ids[0]));
    if (eligible.length !== 1) return { kind: 'clarify', message: 'Which drink in your quote should have no added sugar?' };
    return { kind: 'revise', lines: lines.map(line => line === eligible[0] ? { ...line, note: modifier } : line) };
  }
  const substitution = /\b(?:replace|swap|switch|change) (.+?) (?:with|for|to) (.+)$/u.exec(clean) ??
    /\b(.+?) instead of (.+)$/u.exec(clean) ??
    /^(?:actually |sorry )?([^,;]{1,80})[,;]\s*not\s+([^,;.!?]{1,80})[.!?]*$/iu.exec(text.trim());
  const reverse = substitution && !/^(?:replace|swap|switch|change)\b/u.test(substitution[0]);
  const source = substitution?.[reverse ? 2 : 1];
  const target = substitution?.[reverse ? 1 : 2] ?? (segments.length > 1 ? segments.at(-1)! : '');
  const replacement = target && !/^(?:not|no)\b/iu.test(target) ? mentions(target, catalog).items : [];
  const editQuantity = revisedQuantity(text);
  const prior = source ?? segments.slice(initial ? 1 : 0, -1).join(' ');
  const explicitSources = mentions(prior, catalog).items.flatMap(({ ids }) => ids);
  const sameProduct = !substitution && editQuantity && replacement.length === 1 &&
    lines.some(line => line.ids.some(id => replacement[0].ids.includes(id)));
  const targeted = explicitSources.length ? explicitSources : !replacement.length || sameProduct ?
    mentions(text, catalog).items.flatMap(({ ids }) => ids) : [];
  const indexes = lines.flatMap(({ ids }, index) => ids.some((id) => targeted.includes(id)) ? [index] : []);
  if (!replacement.length && !editQuantity) {
    if (segments.length > 1 && /\b(?:not|no)\b/u.test(clean)) return { kind: 'clarify', message: 'What would you like instead?' };
    return;
  }
  const index = indexes.length === 1 ? indexes[0] : !targeted.length && lines.length === 1 ? 0 : -1;
  if (index < 0) return { kind: 'clarify', message: 'Which item in the quote should I change?' };
  if (replacement.length > 1) return { kind: 'clarify', message: 'Which product should replace that item?' };
  const original = lines[index];
  const entry = replacement[0];
  const quantity = entry?.explicitQuantity ? entry.quantity : editQuantity ?
    editQuantity.relative ? original.quantity + editQuantity.count : editQuantity.count : original.quantity;
  if (quantity < 0 || quantity > 250) return { kind: 'clarify', message: 'That quantity is outside the available order limits. How many would you like?' };
  const updated = lines.flatMap((line, at) => at === index ? quantity ? [{ ...line, quantity, ids: entry?.ids ?? line.ids }] : [] : [line]);
  return { kind: 'revise', lines: updated };
}

export function spokenItemName(item: InventoryItem) {
  return item.volumeMl && !/\d/u.test(item.englishName) ? `${item.englishName} ${item.volumeMl} ml` : item.englishName;
}

const englishCounts = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export function spokenProduct(label: string, plural: boolean) {
  const size = /\s+(\d+(?:\.\d+)?\s*(?:ml|l))$/iu.exec(label);
  const base = (size ? label.slice(0, size.index) : label).toLowerCase();
  const product = plural ? /(?:ch|sh|x|s)$/u.test(base) ? `${base}es` : `${base}s` : base;
  return `${size ? `${size[1]} ` : ''}${product}`;
}

export function speakOrder(lines: readonly BillLine[], catalog: readonly InventoryItem[]) {
  return new Intl.ListFormat('en-IN').format(lines.map(({ itemId, name, quantity }) => {
    const item = catalog.find(({ id }) => id === itemId);
    const label = item ? spokenItemName(item) : name;
    const count = englishCounts[quantity] ?? String(quantity);
    return `${count} ${spokenProduct(label, quantity !== 1)}`;
  }));
}

export function offerChoices(candidates: readonly InventoryItem[]) {
  return new Intl.ListFormat('en-IN').format(candidates.map((item) =>
    `${item.volumeMl ? spokenProduct(spokenItemName(item), true) : item.englishName} for ${formatINR(item.pricePaise)} each`));
}
