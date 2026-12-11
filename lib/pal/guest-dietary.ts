import { dietaryTypes, foodAllergens, type DietaryType, type FoodAllergen } from '../food-facts';
import type { Inventory, InventoryItem } from '../inventory';
import { normalize } from '../voice/parse';
import { catalogMentions, orderRequest, type DraftOrderLine } from './guest-order';
import { reviewStock } from './guest-stock';

type Requirement = { kind: 'diet'; diet: DietaryType } | { kind: 'ingredient'; name: string } | { kind: 'available' };
export type OrderCondition = { targets: { id: string; quantity: number }[]; requirement: Requirement; expected: boolean };
type Conditional = { kind: 'quote'; lines: DraftOrderLine[]; condition: OrderCondition } |
  { kind: 'clarify'; spoken: string; alternative?: DraftOrderLine[] };

const allergy = /\b(?:allerg(?:y|ies|ic|ens?|enic)|anaphylaxis|cross (?:contact|contamination)|coeliac|celiac|[a-z]+ free|safe for (?:my|our|him|her|them|me)|cannot eat|cant eat)\b|एलर्जी|એલર્જી/u;
const allergenPatterns: Record<FoodAllergen, RegExp> = {
  peanut: /\b(?:peanuts?|groundnuts?|ground nuts?)\b|मूंगफली|મગફળી/u,
  'tree-nut': /\b(?:nuts?|tree nuts?|almonds?|walnuts?|cashews?|pistachios?|hazelnuts?|pecans?|brazil nuts?|macadamias?)\b/u,
  milk: /\b(?:milk|dairy|lactose)\b/u, egg: /\beggs?\b/u, wheat: /\bwheat\b/u, gluten: /\bgluten\b/u,
  soy: /\b(?:soy|soya|soybeans?)\b/u, sesame: /\bsesame\b/u, fish: /\bfish\b/u,
  shellfish: /\b(?:shellfish|prawns?|shrimp|crabs?|lobsters?|molluscs?)\b/u,
  mustard: /\bmustard\b/u, celery: /\bcelery\b/u, lupin: /\blupin\b/u, sulphites: /\bsul(?:f|ph)ites\b/u,
};
const kitchen = 'Please check with Mehmaan’s kitchen or reception before ordering.';

function namedProducts(text: string, catalog: readonly InventoryItem[]) {
  const ids = new Set(catalogMentions(text, catalog).flatMap((match) => match.ids));
  return catalog.filter((item) => ids.has(item.id));
}

export function allergyReply(text: string, catalog: readonly InventoryItem[], context: readonly InventoryItem[] = [],
  previous?: readonly FoodAllergen[]) {
  const words = normalize(text);
  const detected = (Object.keys(allergenPatterns) as FoodAllergen[]).filter((key) => allergenPatterns[key].test(words));
  const allergenQuestion = detected.length && /\b(?:do|does|is|are|can|what)\b/u.test(words) && /\b(?:contain\w*|ingredient\w*)\b/u.test(words);
  const explicit = (allergy.test(words) || allergenQuestion || detected.length && /\b(?:without|no|must avoid)\b/u.test(words)) &&
    (detected.length || /\b(?:allerg\w*|anaphylaxis|cross (?:contact|contamination)|coeliac|celiac|(?:can ?not|cant) eat|safe for)\b|एलर्जी|એલર્જી/u.test(words));
  const mentioned = namedProducts(text, catalog);
  const food = mentioned.filter(({ category }) => /^(?:beverage|snack|meal|food|breakfast|lunch|dinner)$/iu.test(category));
  const purchase = previous && (orderRequest(text, catalog)?.kind === 'order' ||
    /\b(?:what about|how about|anything else|something else|instead|send|bring)\b|^(?:please )?order\b/u.test(words));
  // A follow-up can only carry the concern forward to food, drink, or another menu recommendation.
  if (!explicit && !(purchase && (food.length || !mentioned.length))) return;
  const keys = detected.length ? detected : previous ?? [];
  const products = mentioned.length ? mentioned : context;
  const facts: string[] = [];
  for (const item of products) {
    for (const key of keys) {
      const record = item.foodFacts?.allergens?.[key];
      if (!record) continue;
      const name = foodAllergens[key];
      const part = record.ingredient === 'present' ? `lists ${name} as an ingredient` :
        record.ingredient === 'not-listed' ? `doesn’t list ${name} as an ingredient` : `doesn’t verify whether ${name} are used as an ingredient`;
      const contact = record.crossContact === 'possible' ? `cross-contact with ${name} is possible` :
        record.crossContact === 'not-identified' ? `cross-contact was not identified at the time of review` : 'cross-contact has not been verified';
      facts.push(`The kitchen record for ${item.englishName.toLowerCase()} ${part}, and ${contact}.`);
    }
  }
  if (facts.length) return { spoken: `${facts.join(' ')} I cannot confirm it is safe for an allergy. ${kitchen}`, allergens: [...keys] };
  const product = products.length === 1 ? `the ${products[0].englishName.toLowerCase()}` : 'the item';
  const substance = keys.length === 1 ? foodAllergens[keys[0]] : 'the allergen';
  return { spoken: `I cannot confirm that ${product} is free from ${substance} or cross-contamination. ${kitchen}`, allergens: [...keys] };
}

export function dietaryReply(text: string, catalog: readonly InventoryItem[], context: readonly InventoryItem[] = []) {
  const words = normalize(text);
  const diet = dietaryTypes.find((entry) => words.split(' ').includes(entry));
  const ingredients = /\b(?:ingredients?|made with|contain(?:s)?|what is in)\b/u.test(words);
  const query = /\b(?:is|are|does|do|what|which|tell|show)\b/iu.test(words);
  if ((!diet && !ingredients) || !query && !(diet && /\b(?:something|anything|need|want)\b/u.test(words))) return;
  const mentioned = namedProducts(text, catalog);
  const products = mentioned.length ? mentioned : context;
  if (products.length !== 1) return products.length || diet ? 'Which item’s dietary information would you like me to check?' : undefined;
  const [item] = products;
  if (diet) {
    const verified = item.foodFacts?.diets?.[diet];
    return verified === undefined ? `I don’t have confirmed ${diet} information for the ${item.englishName.toLowerCase()}. Please check with the kitchen or reception.` :
      `The kitchen record lists the ${item.englishName.toLowerCase()} as ${verified ? diet : `not ${diet}`}.`;
  }
  const listed = item.foodFacts?.ingredients;
  return listed?.length ? `Recorded ingredients for the ${item.englishName.toLowerCase()} include ${new Intl.ListFormat('en-IN').format(listed)}.${item.foodFacts?.completeIngredients ? '' : ' Please check the full list with the kitchen.'}` :
    `I don’t have confirmed ingredients for the ${item.englishName.toLowerCase()}. Please check with the kitchen or reception.`;
}

export function evaluateOrderCondition(condition: OrderCondition, inventory: Inventory): boolean | undefined {
  const values = condition.targets.map(({ id, quantity }) => {
    const item = inventory.items[id];
    if (!item) return undefined;
    if (condition.requirement.kind === 'available') return item.availability === 'active' && !item.pricePending && item.quantity >= quantity;
    if (condition.requirement.kind === 'diet') return item.foodFacts?.diets?.[condition.requirement.diet];
    const { name } = condition.requirement;
    const ingredients = item.foodFacts?.ingredients;
    if (ingredients?.some((value) => normalize(value) === name)) return true;
    return item.foodFacts?.completeIngredients && ingredients?.length ? false : undefined;
  });
  if (values.some((value) => value === undefined)) return;
  return values.every((value) => value === true) === condition.expected;
}

function parseRequirement(text: string): { requirement: Requirement; negative: boolean } | undefined {
  const words = normalize(text);
  if (/\b(?:and|or)\b/u.test(words)) return;
  const diet = dietaryTypes.find((name) => new RegExp(`\\b${name}$`, 'u').test(words));
  if (diet) return { requirement: { kind: 'diet', diet }, negative: /\b(?:not|non|isnt|arent)\b/u.test(words) };
  if (/\b(?:available|in stock|unavailable|sold out|out of stock)$/u.test(words)) return { requirement: { kind: 'available' },
    negative: /\b(?:not|isnt|arent|unavailable|sold out|out of stock)\b/u.test(words) };
  const ingredient = /\b(?:has|contains?|made with|without) (?:no |any )?([\p{L} ]{1,45})$/u.exec(words);
  if (ingredient) return { requirement: { kind: 'ingredient', name: ingredient[1].trim() },
    negative: /\b(?:no|not|doesnt|dont|without)\b/u.test(words) };
}

function dietaryOrder(text: string, catalog: readonly InventoryItem[], inventory: Inventory): Conditional | undefined {
  // The canonical product name can appear in a plain order without imposing a
  // dietary requirement on the whole order.
  const words = normalize(text).replace(/(?<!\bnon )\bvegetarian thali\b/gu, 'thali');
  if (/\b(?:im|i am|were|we are) not\b/u.test(words)) return;
  const diet = dietaryTypes.find((name) => new RegExp(`\\b${name}\\b`, 'u').test(words));
  if (!diet) return;
  const request = orderRequest(text, catalog);
  if (request?.kind !== 'order' || request.incomplete) return;
  const condition: OrderCondition = { targets: request.lines.map(({ ids, quantity }) => ({ id: ids[0], quantity })),
    requirement: { kind: 'diet', diet }, expected: !new RegExp(`\\bnon ${diet}\\b`, 'u').test(words) };
  if (request.lines.every(({ ids }) => ids.length === 1) && evaluateOrderCondition(condition, inventory) === true) {
    return { kind: 'quote', lines: request.lines, condition };
  }
  return { kind: 'clarify', spoken: `I can’t verify that the requested items meet that dietary requirement. ${kitchen}` };
}

export function conditionalGuestOrder(text: string, catalog: readonly InventoryItem[], inventory: Inventory): Conditional | undefined {
  const [main, fallback] = text.split(/\b(?:otherwise|or else)\b|\bif not(?=\s*[,.;])/iu, 2);
  const trigger = /\b(?:(?:but )?only )?(if|unless)\b/iu.exec(main);
  if (!trigger) return dietaryOrder(text, catalog, inventory);
  const leading = !main.slice(0, trigger.index).trim();
  const after = main.slice(trigger.index + trigger[0].length);
  const split = leading ? /^([^,;.!?]+)[,;]\s*([\s\S]+)$/u.exec(after) : undefined;
  const orderText = leading ? split?.[2] : main.slice(0, trigger.index);
  const conditionText = (leading ? split?.[1] : after)?.trim();
  const primary = orderText && orderRequest(orderText, catalog);
  if (!primary || primary.kind !== 'order') {
    const request = orderRequest(text, catalog);
    if (request?.kind === 'order') return { kind: 'clarify', spoken: 'What condition should I check before preparing your order?' };
    return;
  }
  if (primary.incomplete || !conditionText) return { kind: 'clarify', spoken: 'Which item and condition should I check before preparing your order?' };
  const other = fallback && orderRequest(`Send ${fallback.replace(/^[\s,.:;]+/u, '')}`, catalog);
  const alternate = other && other.kind === 'order' && !other.incomplete && reviewStock(other.lines, inventory).kind === 'available'
    ? other.lines : undefined;
  const mentioned = catalogMentions(conditionText, catalog);
  const candidates = mentioned.length ? mentioned.map((line) => ({ ...line,
    quantity: line.explicitQuantity ? line.quantity : primary.lines.find(({ ids }) => ids.some((id) => line.ids.includes(id)))?.quantity ?? 1 })) : primary.lines;
  const rule = parseRequirement(conditionText);
  const condition: OrderCondition | undefined = rule && candidates.every(({ ids }) => ids.length === 1) ? {
    targets: candidates.map(({ ids, quantity }) => ({ id: ids[0], quantity })), requirement: rule.requirement,
    expected: rule.negative === (trigger[1].toLowerCase() === 'unless'),
  } : undefined;
  const verified = condition && evaluateOrderCondition(condition, inventory);
  if (condition && verified === true) return { kind: 'quote', lines: primary.lines, condition };
  if (condition && verified === false && alternate) return { kind: 'quote', lines: alternate, condition: { ...condition, expected: !condition.expected } };
  const product = candidates.length === 1 && candidates[0].ids.length === 1 ? `the ${inventory.items[candidates[0].ids[0]].englishName.toLowerCase()}` : 'the requested items';
  const diet = rule?.requirement.kind === 'diet' ? rule.requirement.diet : undefined;
  const preface = verified === false ? `The catalog does not confirm the requested condition for ${product}.` :
    diet ? `I need to verify whether ${product} is ${diet}. I don’t have confirmed dietary information for it.` :
      `I can’t verify the condition for ${product}.`;
  const fallbackNames = alternate?.map(({ ids, quantity }) => `${quantity > 1 ? `${quantity} ` : ''}${inventory.items[ids[0]].englishName.toLowerCase()}`);
  return { kind: 'clarify', spoken: fallbackNames ? `${preface} Would you prefer to order ${new Intl.ListFormat('en-IN').format(fallbackNames)} instead?` :
    `${preface} Please check with reception or tell me what you’d like instead.`, alternative: alternate };
}
