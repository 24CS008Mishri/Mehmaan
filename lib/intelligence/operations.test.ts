import { expect, test } from 'vitest';
import { answerOperations, inventoryEvidence, operationsReport, recordDemandSignal } from './operations';
import type { Activity } from '../inventory';
import { seedInventory } from '../inventory';
import type { RecordState } from '../pal/database';

const now = Date.parse('2026-12-10T05:30:00Z');
const movement = (at: string, kind: Activity['kind'], before: number, after: number): Activity => ({
  id: at + kind, itemId: 'water-bottle', at, kind, before, after, change: after - before, source: 'Staff dashboard',
});

test('keeps allocated, returned and wasted units distinct and excludes a day touched by stockout', () => {
  const entries = [movement('2026-12-02T12:00:00Z', 'opening', 0, 20),
    movement('2026-12-08T08:00:00Z', 'order', 20, 15), movement('2026-12-08T09:00:00Z', 'return', 15, 17),
    movement('2026-12-08T10:00:00Z', 'wastage', 17, 16), movement('2026-12-09T10:00:00Z', 'order', 16, 0),
    movement('2026-12-09T12:00:00Z', 'receive', 0, 7)];
  const days = inventoryEvidence(entries, now);
  expect(days.at(-2)).toMatchObject({ allocated: 5, returned: 2, wastage: 1, covered: true });
  expect(days.at(-1)).toMatchObject({ allocated: 16, censored: true, covered: false });
});

test('uses net usable stock once and retains stable review identifiers for unchanged evidence', () => {
  const inventory = seedInventory({ 'water-bottle': 1 });
  inventory.activity = [movement('2026-12-02T12:00:00Z', 'opening', 0, 71),
    ...Array.from({ length: 7 }, (_, i) => movement(`2026-12-0${i + 3}T08:00:00Z`, 'order', 71 - i * 10, 61 - i * 10))];
  const doc: RecordState = { state: { inventory, stock: {}, orders: [], escalations: [] }, revision: 0, sessions: {}, rates: {} };
  const actor = { role: 'staff' as const, id: 'reception' };
  const report = operationsReport(doc, actor, now);
  const water = report.forecast.find(row => row.id === 'water-bottle')!;
  expect(water).toMatchObject({ expected: 10, shortage: 9, restock: 9 + water.reserve });
  const alert = report.alerts.find(row => row.category === 'shortage')!;
  doc.operationReviews = { [alert.id]: [{ at: now, status: 'acknowledged', actor: 'restricted' }] };
  expect(operationsReport(doc, actor, now + 1000).alerts.find(row => row.id === alert.id)?.review?.status).toBe('acknowledged');
  expect(answerOperations('which items might run out tomorrow', () => report)).toMatch(/10 tomorrow/u);
  expect(report.forecast.find(row => row.id === 'coffee')?.expected).toBe(null);
});

test('an unmet identified quote censors an otherwise covered day without changing inventory', () => {
  const inventory = seedInventory({ 'water-bottle': 2 });
  inventory.activity = [movement('2026-12-02T12:00:00Z', 'opening', 0, 2)];
  const doc: RecordState = { state: { inventory, stock: {}, orders: [], escalations: [] }, revision: 0, sessions: {}, rates: {} };
  const yesterday = Date.parse('2026-12-09T12:00:00Z');
  recordDemandSignal(doc, 'water-bottle', 7, 'stockout', yesterday);
  const report = operationsReport(doc, { role: 'staff', id: 'reception' }, now);
  const water = report.forecast.find(row => row.id === 'water-bottle')!;
  expect(water.history.at(-1)).toMatchObject({ covered: false, censored: true, quoteUnits: 7, stockoutQuoteUnits: 7, allocated: 0 });
  expect(water.usable).toBe(2);
});
