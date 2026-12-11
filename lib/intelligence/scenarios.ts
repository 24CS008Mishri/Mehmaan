import { z } from 'zod';
import { normalize } from '../voice/parse';
import { coreService } from './client';

const latest = z.object({ run: z.object({
  config: z.object({ occupied_rooms: z.number(), hours: z.number(), seed: z.number(), scenario: z.string() }),
  baseline: z.number(), assisted: z.number(), baseline_stockouts: z.number(), assisted_stockouts: z.number(),
  assisted_restock: z.number(),
}).nullable() });

export async function describeScenario(input: string, scope: { kind: 'hotel' | 'demo'; id: string }, signal: AbortSignal) {
  const text = normalize(input);
  const hypothetical = /\b(?:what (?:if|happens if|should we do if)|compare|latest|last|simulate|scenario|simulation)\b/u.test(text);
  if (!hypothetical) return;
  const cases = [
    ['festival', /\bfestival\b/u], ['high-occupancy', /\b(?:high occupancy|all rooms (?:are )?occupied|full occupancy)\b/u],
    ['reduced-staff', /\b(?:reduced staff|workers? (?:are )?unavailable)\b/u],
    ['shortage', /\b(?:shortage|bottles? run out)\b/u], ['checkout-rush', /\bcheckout rush\b/u],
    ['robot-unavailable', /\b(?:robot unavailable|robots unavailable|human fallback)\b/u],
    ['simultaneous-orders', /\bsimultaneous orders\b/u], ['normal', /\bnormal operations\b/u],
  ] as const;
  const choices = cases.filter(([, pattern]) => pattern.test(text));
  if (!choices.length && !/\b(?:scenario|simulation) (?:result|results|run)\b/u.test(text) &&
      !/\b(?:last|latest) (?:scenario|simulation)\b/u.test(text)) return;
  try {
    const rows = await Promise.all((choices.length ? choices.map(([scenario]) => scenario) : ['']).map(async scenario => {
      const response = await coreService('/simulations/latest?' + new URLSearchParams(scenario ? { scenario } : {}),
        scope, signal);
      if (!response.ok) throw new Error('Scenario service unavailable');
      const { run } = latest.parse(await response.json());
      if (!run) return `No completed ${scenario.replaceAll('-', ' ') || 'hotel'} scenario is available. Run it in Digital Twin.`;
      return `The latest ${run.config.scenario.replaceAll('-', ' ')} scenario used ${run.config.occupied_rooms} occupied rooms over ${run.config.hours} hours with seed ${run.config.seed}. Baseline completed ${run.baseline} requests with ${run.baseline_stockouts} stockouts. CORE-assisted completed ${run.assisted} with ${run.assisted_stockouts} stockouts and received ${run.assisted_restock} additional stock units. These are simulated outcomes.`;
    }));
    return rows.join(' ');
  } catch {
    return 'Saved Digital Twin results are unavailable right now.';
  }
}
