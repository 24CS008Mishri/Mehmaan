import { normalize, spokenNumber } from '../voice/parse';
import type { CatalogName } from '../inventory';

export function guestWording(text: string, catalog: readonly CatalogName[]) {
  // Repair a quantity homophone only where the entire remainder is a catalog name.
  const match = /^\s*((?:i\s+)?want|i(?:['’]d| would)\s+like)\s+to\s+(.+?)\s*[.!?]*$/iu.exec(text);
  if (!match) return text;
  const name = normalize(match[2]).replace(/s$/u, '');
  const found = catalog.some((item) => [item.englishName, item.hindiName ?? '', ...item.aliases]
    .some((alias) => normalize(alias).replace(/s$/u, '') === name));
  return found ? `${match[1]} two ${match[2]}` : text;
}

export function quantityCorrection(text: string) {
  const wording = normalize(text);
  if (!/(?:^|\s)(?:actually|sorry|make it|instead|rather|matlab|kar do)(?:\s|$)|असल में|कर दो|માફ કરશો|કરી દો|ખરેખર/u.test(wording)) return;
  const last = wording.split(/\b(?:actually|sorry|make it|instead|rather|matlab)\b|असल में|માફ કરશો|ખરેખર/u)
    .at(-1)?.trim().replace(/\s+(?:kar do|कर दो|કરી દો)$/u, '') ?? '';
  const counts = last.split(' ').map(spokenNumber).filter((value) => value !== undefined);
  return counts.length === 1 && counts[0] > 0 && counts[0] <= 250 ? counts[0] : undefined;
}

export const deferConfirmation = /^(?:not yet|wait|hold on|abhi nahi|अभी नहीं|હમણાં નહીં)$/u;

export function orderChoices(text: string, catalog: readonly CatalogName[]) {
  const request = /^(?:please )?(?:send|bring|i want|i need|i would like|order) (.+)$/u.exec(normalize(text))?.[1];
  if (!request) return;
  const words = request.split(' ');
  const count = spokenNumber(words[0]);
  const name = (count === undefined ? words : words.slice(1)).join(' ')
    .replace(/\s+to (?:my|the) room$/u, '').replace(/s$/u, '');
  if (!name || count !== undefined && (count < 1 || count > 250)) return;
  const exact = catalog.filter((item) =>
    [item.englishName, item.hindiName ?? '', ...item.aliases].some((alias) => normalize(alias).replace(/s$/u, '') === name));
  const matches = exact.length ? exact : catalog.filter(({ englishName }) => ` ${normalize(englishName)} `.includes(` ${name} `));
  if (matches.length >= 2) return { ids: matches.slice(0, 2).map(({ id }) => id), quantity: count ?? 1 };
}
