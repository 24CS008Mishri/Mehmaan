import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoState } from '../lib/operations';
import { inventoryFor, orderCatalog, type InventoryItem } from '../lib/inventory';
import { recommendGuestOrder, readGuestBudget } from '../lib/pal/guest-recommendations';
import { applyCorrection, previewFingerprint, runPreview } from '../lib/intelligence/memory/interpretation';
import { recommendationPlan } from '../lib/intelligence/memory/recommendations';
import type { MemoryScope } from '../lib/intelligence/memory/gateway';

const auth: MemoryScope = { scope: { kind: 'demo', id: 'a'.repeat(64) }, subject: 'b'.repeat(64), audience: 'guest' };
const state = createDemoState();
const inventory = inventoryFor(state);
const menu = orderCatalog(inventory);
const hot = 'Suggest a hot drink';
const same = (items: readonly InventoryItem[]) => [...items];

afterEach(() => vi.unstubAllEnvs());

describe('Phase 3 PAL memory boundaries', () => {
  it('limits ranking to eligible options and excludes constrained budget and exclusion paths', () => {
    const rank = vi.fn(same);
    const offer = recommendGuestOrder(hot, menu, inventory, undefined, rank);
    expect(rank).toHaveBeenCalledOnce();
    expect(offer?.eligible?.every(item => item.quantity > 0 && item.temperature === 'hot')).toBe(true);
    rank.mockClear();
    const budget = hot + ' under 80 rupees';
    recommendGuestOrder(budget, menu, inventory, readGuestBudget(budget), rank);
    recommendGuestOrder(hot + ' without tea', menu, inventory, undefined, rank);
    expect(rank).not.toHaveBeenCalled();
  });

  it('uses the baseline when shadowing or when the eligible stock snapshot changes', async () => {
    const items = recommendGuestOrder(hot, menu, inventory)!.eligible!;
    vi.stubEnv('MEHMAAN_CORE_DEMO_PERSONA', '');
    vi.stubEnv('MEHMAAN_CORE_VAANI_MODE', 'shadow');
    const shadow = await recommendationPlan(auth, items, state, 'stay-a', 'coffee', new AbortController().signal);
    expect(shadow.rank(items)).toEqual(items);
    vi.stubEnv('MEHMAAN_CORE_VAANI_MODE', 'development');
    const development = await recommendationPlan(auth, items, state, 'stay-a', 'coffee', new AbortController().signal);
    expect(development.rank(items)[0].id).toBe('coffee');
    const changed = items.map(item => ({ ...item, quantity: item.quantity - 1 }));
    expect(development.rank(changed)).toEqual(changed);
  });

  it('fingerprints only approved linguistic input and separates subjects', () => {
    expect(previewFingerprint('Moonrise special!', auth)).toBe(previewFingerprint('moonrise special', auth));
    expect(previewFingerprint('Moonrise special', { ...auth, subject: 'c'.repeat(64) }))
      .not.toBe(previewFingerprint('Moonrise special', auth));
    expect(previewFingerprint('Contact me at agent@example.com', auth)).toBeUndefined();
    expect(previewFingerprint('Order to room 1201', auth)).toBeUndefined();
  });

  it('validates canonical order slots with PAL and preserves safety and confirmations', () => {
    const alias = 'Moonrise special';
    const interpretation = applyCorrection(alias, 'coffee:2', state);
    const turn = { transcript: alias, turnId: 'fixture', locale: 'en-IN' as const };
    expect(runPreview(turn).canonical).toBeUndefined();
    expect(runPreview(turn, interpretation).canonical).toBe('coffee:2');
    expect(runPreview(turn, interpretation).result.status).toBe('pending');
    for (const text of ['I cannot breathe', 'I am allergic to peanuts', 'Cancel it', 'Do not bring coffee',
      'Show my bill', 'Bring coffee to room 1002', 'Coffee without milk']) {
      expect(applyCorrection(text, 'coffee:2', state), text).toBeUndefined();
    }
    expect(applyCorrection(alias, 'coffee:99', state)).toBeUndefined();
    expect(applyCorrection(alias, 'unknown-item:2', state)).toBeUndefined();
  });
});
