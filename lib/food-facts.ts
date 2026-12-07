import { z } from 'zod';

export const dietaryTypes = ['vegetarian', 'vegan', 'halal', 'kosher'] as const;
export const foodAllergens = {
  peanut: 'peanuts', 'tree-nut': 'tree nuts', milk: 'milk', egg: 'eggs', wheat: 'wheat', gluten: 'gluten',
  soy: 'soy', sesame: 'sesame', fish: 'fish', shellfish: 'shellfish', mustard: 'mustard',
  celery: 'celery', lupin: 'lupin', sulphites: 'sulphites',
} as const;
export type FoodAllergen = keyof typeof foodAllergens;
export type DietaryType = typeof dietaryTypes[number];

export const foodFactsSchema = z.object({
  source: z.string().trim().min(1).max(120),
  reviewedOn: z.iso.date().refine((date) => date <= new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(new Date())),
  diets: z.partialRecord(z.enum(dietaryTypes), z.boolean()).optional(),
  ingredients: z.array(z.string().trim().min(1).max(70)).max(40).optional(),
  completeIngredients: z.boolean().optional(),
  allergens: z.partialRecord(z.enum(Object.keys(foodAllergens) as [FoodAllergen, ...FoodAllergen[]]), z.object({
    ingredient: z.enum(['present', 'not-listed', 'unknown']),
    crossContact: z.enum(['possible', 'not-identified', 'unknown']),
  })).optional(),
}).refine((facts) => !facts.completeIngredients || Boolean(facts.ingredients?.length));

export type FoodFacts = z.infer<typeof foodFactsSchema>;
