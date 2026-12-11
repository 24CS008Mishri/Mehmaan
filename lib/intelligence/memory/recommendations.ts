import type { InventoryItem } from '../../inventory';
import type { StoreState } from '../../operations';
import { prediction } from './contracts';
import { optionalMemory, type MemoryScope } from './gateway';

const prices = new Map([['water-bottle', 20], ['chai', 25], ['coffee', 90], ['towel', 0]]);
const hours = new Set([7, 8, 12, 13, 18, 20, 22]);
const signature = (item: InventoryItem) => JSON.stringify([item.id, item.quantity, item.pricePaise]);
type Score = { prediction: string; version: number; score: number };

export async function recommendationPlan(auth: MemoryScope, items: readonly InventoryItem[], state: StoreState,
  stay: string, preferred: unknown, signal: AbortSignal, now = new Date()) {
  const enabled = process.env.MEHMAAN_CORE_VAANI_MODE === 'development';
  const syntheticPersona = auth.scope.kind === 'demo' ? process.env.MEHMAAN_CORE_DEMO_PERSONA : undefined;
  const demoHour = auth.scope.kind === 'demo' ? process.env.MEHMAAN_CORE_DEMO_HOUR : undefined;
  const hour = demoHour ? Number(demoHour) :
    Number(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hourCycle: 'h23' }).format(now));
  const priorOrders = state.orders.filter(order => order.stayId === stay && !/^cancelled$/iu.test(order.phase)).slice(-4);
  const known = items.filter(item => prices.get(item.id) === item.pricePaise / 100 && item.quantity >= 2 && item.quantity <= 400);
  const compatible = ['business', 'family', 'budget'].includes(syntheticPersona ?? '') && hours.has(hour) && known.length >= 2;
  let fallback = !syntheticPersona ? 'persona unavailable' : compatible ? 'model unavailable' : 'incompatible features';
  const scores = new Map<string, Score>();
  if (compatible) {
    const findings = await Promise.all(known.map(async item => {
      const response = await optionalMemory(auth, { task: 'recommendation', features: {
        item: item.id, persona: syntheticPersona, price: item.pricePaise / 100, stock: item.quantity, hour,
        preferred: preferred === item.id, recent_orders: Math.min(3, priorOrders.filter(order => order.items.includes(item.id)).length),
      } }, prediction, signal, 650, 'predict');
      return { item, response };
    }));
    const model = findings[0]?.response?.model_id;
    const version = findings[0]?.response?.version;
    if (model && version && findings.every(({ response }) => response?.id && response.model_id === model &&
        response.version === version && typeof response.prediction === 'number')) {
      for (const { item, response } of findings) {
        scores.set(item.id, { prediction: response!.id!, version, score: Number(response!.prediction) });
      }
      fallback = enabled ? '' : 'shadow';
    }
  }
  const applicable = (current: readonly InventoryItem[]) =>
    items.length === current.length && items.every((item, index) => signature(item) === signature(current[index]));
  return {
    rank(current: readonly InventoryItem[]) {
      if (!enabled || !applicable(current)) return [...current];
      const scored = current.filter(item => scores.has(item.id))
        .sort((a, b) => scores.get(b.id)!.score - scores.get(a.id)!.score);
      let index = 0;
      return current.map(item => scores.has(item.id) ? scored[index++] : item)
        .sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));
    },
    evidence(current: readonly InventoryItem[], shown: readonly string[]) {
      const valid = applicable(current);
      const options = current.map(item => ({ id: item.id, price: item.pricePaise, stock: item.quantity,
        ...(valid ? scores.get(item.id) : undefined) }));
      const first = current.find(item => item.id === shown[0]);
      const personalized = enabled && valid && first?.id === preferred && first?.id !== current[0]?.id;
      return { options, shown, fallback: valid ? fallback || undefined : 'baseline',
        reason: personalized ? `Based on your saved preference for ${first?.englishName}.` : undefined };
    },
  };
}
