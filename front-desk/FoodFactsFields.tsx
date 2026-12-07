import { dietaryTypes, foodAllergens, foodFactsSchema, type FoodAllergen, type FoodFacts } from '../lib/food-facts';

const allergenKeys = Object.keys(foodAllergens) as FoodAllergen[];

export function readFoodFacts(form: FormData): FoodFacts | null | undefined {
  const field = (name: string) => String(form.get(name) ?? '').trim();
  const diets = Object.fromEntries(dietaryTypes.flatMap((name) => field(`diet-${name}`) ?
    [[name, field(`diet-${name}`) === 'yes']] : []));
  const ingredients = field('food-ingredients').split(',').map((part) => part.trim()).filter(Boolean);
  const allergens = Object.fromEntries(allergenKeys.flatMap((name) => {
    const ingredient = field(`allergen-${name}`) || 'unknown';
    const crossContact = field(`contact-${name}`) || 'unknown';
    return ingredient === 'unknown' && crossContact === 'unknown' ? [] : [[name, { ingredient, crossContact }]];
  }));
  const source = field('food-source');
  const reviewedOn = field('food-review');
  const completeIngredients = field('food-complete') === 'on';
  if (!source && !reviewedOn && !ingredients.length && !Object.keys(diets).length && !Object.keys(allergens).length && !completeIngredients) return null;
  if (completeIngredients && !ingredients.length) return;
  const result = foodFactsSchema.safeParse({ source, reviewedOn, diets, ingredients, completeIngredients, allergens });
  return result.success ? result.data : undefined;
}

export default function FoodFactsFields({ facts }: { facts?: FoodFacts | null }) {
  return <details>
    <summary>Verified ingredients and dietary information</summary>
    <div className="folio-flow">
      <label className="field">Verified source <input className="input" name="food-source" maxLength={120} defaultValue={facts?.source} /></label>
      <label className="field">Review date <input className="input" name="food-review" type="date" defaultValue={facts?.reviewedOn} /></label>
      <label className="field">Verified ingredients <input className="input" name="food-ingredients" defaultValue={facts?.ingredients?.join(', ')} /></label>
      <label><input name="food-complete" type="checkbox" defaultChecked={facts?.completeIngredients} /> The ingredient list is complete</label>
      <div className="inventory-fields">{dietaryTypes.map((name) => <label key={name} className="field">{name[0].toUpperCase()}{name.slice(1)}
        <select className="input" name={`diet-${name}`} defaultValue={facts?.diets?.[name] === undefined ? '' : facts.diets[name] ? 'yes' : 'no'}>
          <option value="">Unverified</option><option value="yes">Verified yes</option><option value="no">Verified no</option>
        </select>
      </label>)}</div>
      <details><summary>Allergens and cross-contact</summary>
        {allergenKeys.map((name) => <div className="inventory-fields" key={name}>
          <label className="field">{foodAllergens[name]} in ingredients
            <select className="input" name={`allergen-${name}`} defaultValue={facts?.allergens?.[name]?.ingredient ?? 'unknown'}>
              <option value="unknown">Unverified</option><option value="present">Present</option><option value="not-listed">Not listed</option>
            </select></label>
          <label className="field">{foodAllergens[name]} cross-contact
            <select className="input" name={`contact-${name}`} defaultValue={facts?.allergens?.[name]?.crossContact ?? 'unknown'}>
              <option value="unknown">Unverified</option><option value="possible">Possible</option><option value="not-identified">Not identified in review</option>
            </select></label>
        </div>)}
      </details>
    </div>
  </details>;
}
