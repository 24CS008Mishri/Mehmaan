import { expect, test } from 'vitest';
import { seedInventory } from '../inventory';
import { inventoryCommand } from './inventory-command';
import { resolveInventoryMeaning } from './inventory-meaning';

const inventory = seedInventory();

test.each([
  ['Add a new product burger with price of 25 rupees and quantity is 20', 'Burger', 2500, 20],
  ['Add a new product burger price is twenty-five rupees and quantity is twenty', 'Burger', 2500, 20],
  ['Create burger, price twenty-five … actually make the price thirty, quantity twenty', 'Burger', 3000, 20],
  ['Naya item masala burger add karo … price pachaas rupaye … stock bees', 'Masala burger', 5000, 20],
])('extracts a complete instruction from %s', (text, name, pricePaise, quantity) => {
  expect(inventoryCommand(String(text), inventory)).toEqual({ kind: 'create', item: { name, pricePaise, quantity } });
});

test('asks only for missing fields, including for an unmatched receipt', () => {
  const draft = inventoryCommand('Create lime soda, price ₹40', inventory);
  expect(draft).toMatchObject({ kind: 'ask', reply: 'How many units are in stock?' });
  if (draft?.kind !== 'ask') throw new Error('Expected follow-up');
  expect(inventoryCommand('Twelve', inventory, draft.pending)).toEqual({
    kind: 'create', item: { name: 'Lime soda', pricePaise: 4000, quantity: 12 },
  });
  const unknown = inventoryCommand('Add 20 burgers', inventory);
  expect(unknown).toMatchObject({ kind: 'ask', reply: 'Create Burger? What price should it sell for?' });
  if (unknown?.kind !== 'ask') throw new Error('Expected follow-up');
  expect(inventoryCommand('twenty-five rupees', inventory, unknown.pending)).toMatchObject({
    kind: 'create', item: { name: 'Burger', pricePaise: 2500, quantity: 20 },
  });
});

test('handles relative and absolute Hinglish instructions and duplicate names', () => {
  expect(inventoryCommand('Chai ka stock 20 kar do', inventory)).toMatchObject({
    kind: 'preview', ids: ['chai'], plan: { movement: { kind: 'correct', quantity: 20 } },
  });
  expect(inventoryCommand('Chai ke stock mein 20 aur add karo', inventory)).toMatchObject({
    kind: 'preview', ids: ['chai'], plan: { movement: { kind: 'receive', quantity: 20 } },
  });
  expect(inventoryCommand('Create chai price 25 quantity 20', inventory)).toMatchObject({ kind: 'read', existingId: 'chai' });
});

test('asks about a correction with no clear target', () => {
  const question = inventoryCommand('Create burger, price 25, quantity 20, actually 30', inventory);
  expect(question).toMatchObject({ kind: 'ask', pending: { field: 'correction', value: 30 } });
  if (question?.kind !== 'ask') throw new Error('Expected clarification');
  expect(inventoryCommand('the selling price', inventory, question.pending)).toMatchObject({
    kind: 'create', item: { name: 'Burger', pricePaise: 3000, quantity: 20 },
  });
});

test('cloud meaning may interpret paraphrases but cannot invent a match to an existing item', () => {
  const meaning = { action: 'receive' as const, quantity: 6, itemId: 'coffee', name: 'Coffee', reason: null, pricePaise: null };
  expect(resolveInventoryMeaning(meaning, 'Could you put another half dozen coffee on the shelf?', inventory))
    .toMatchObject({ kind: 'preview', ids: ['coffee'], plan: { movement: { kind: 'receive', quantity: 6 } } });
  expect(resolveInventoryMeaning(meaning, 'Put another half dozen burgers on the shelf', inventory)).toBeUndefined();
});
