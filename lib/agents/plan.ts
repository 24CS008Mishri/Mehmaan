import { z } from 'zod';
import type { Actor, Turn, TurnResult } from '../pal/contracts';
import type { Conversation } from '../pal/database';
import { normalize } from '../voice/parse';
import { beginAgentTurn, type AgentTurn } from './context';
import { housekeepingTopic } from './housekeeping';
import { orderRequest } from '../pal/guest-order';
import { roomServiceRequest } from '../pal/guest-service';
import type { InventoryItem } from '../inventory';

const argumentsSchema = z.object({ text: z.string().trim().min(1).max(500) }).strict();
const output = z.object({ spoken: z.string(), status: z.enum(['reply', 'missing', 'pending', 'completed', 'cancelled', 'failed']),
  receipts: z.array(z.object({ reference: z.string(), title: z.string(), detail: z.string(), tab: z.string() })),
  pending: z.object({ id: z.string(), description: z.string() }).optional() });
const tool = (role: Actor['role'], kind: 'read' | 'proposal', description: string) => ({ role, kind, description,
  arguments: argumentsSchema, output, confirmation: kind === 'proposal' ? 'PAL preview' : 'none',
  idempotency: 'session turn ID and PAL confirmation ID', validation: 'current PAL actor and domain state',
  failure: 'return a focused clarification or block the pending write' } as const);

export const tools = {
  'guest.bill': tool('guest', 'read', 'Read the active stay’s outstanding balance'),
  'guest.guide': tool('guest', 'read', 'Read published property information'),
  'guest.order-status': tool('guest', 'read', 'Read a stay-scoped saved order or delivery'),
  'guest.service-status': tool('guest', 'read', 'Read a stay-scoped service ticket'),
  'guest.order': tool('guest', 'proposal', 'Preview a catalog order, optionally with a supported maintenance request'),
  'guest.maintenance': tool('guest', 'proposal', 'Preview a service report'),
  'guest.order-change': tool('guest', 'proposal', 'Preview an eligible saved-order amendment or cancellation'),
  'staff.operations': tool('staff', 'read', 'Read inventory, allocations, room readiness, reservations or operational alerts'),
  'staff.stock': tool('staff', 'proposal', 'Preview an inventory change'),
  'staff.reservation-guide': tool('staff', 'read', 'Explain which required details the authorized booking form collects'),
  'worker.housekeeping': tool('worker', 'read', 'Read the role-filtered housekeeping queue'),
  'worker.queue': tool('worker', 'read', 'Read eligible requests and deliveries'),
  'worker.cleaning-action': tool('worker', 'proposal', 'Preview a housekeeping claim or completion'),
} as const;
type ToolId = keyof typeof tools;
type Step = { id: string; tool?: ToolId; args: z.infer<typeof argumentsSchema>; dependsOn: string[] };
export type PlanStep = { id: string; capability: ToolId | 'unsupported'; status: 'answered' | 'needs-details' | 'awaiting-confirmation' |
  'unsupported' | 'blocked' | 'committed' | 'failed'; receipt?: string };
type Plan = { schema: 1; id: string; steps: Step[] };

const continuation = /^(?:please )?(?:also )?(?:tell|show|check|list|give|order|bring|send|add|receive|record|set|cancel|amend|claim|assign|fix|repair|report|complete|finish|book|reserve|approve|release|unlock|delete|pay|refund|email|print|navigate|which|what|how|where|when|is|are|do (?:you|we|i)|can|could|would)\b|^(?:बताओ|दिखाओ|भेजो|મોકલો|બતાવો|આપો)/u;
const readCue = /^(?:please )?(?:could you |can you |would you )?(?:tell|show|check|list|which|what|whats|how|where|when|is|are|do|can)\b/u;
const stockWords = /\b(?:stock|inventory|restock|demand|requirements|allocations?|bottles?)\b|स्टॉक|સ્ટોક/u;
const management = /\b(?:rooms?|reservations?|maintenance|alerts?|anomal\w*|workload)\b/u;
const negative = /^(?:please )?(?:no|dont|do not|never|without)\b/u;

function classify(role: Actor['role'], text: string, menu: readonly InventoryItem[]): ToolId | undefined {
  const clean = normalize(text).replace(/^(?:hi|hello|hey)\s+/u, '');
  if (negative.test(clean)) return;
  if (role === 'guest') {
    if (readCue.test(clean)) {
      if (/\b(?:bill|owe|balance|charges)\b/u.test(clean)) return 'guest.bill';
      if (/\b(?:service request|maintenance request|ticket)\b/u.test(clean)) return 'guest.service-status';
      if (/\b(?:delivery|order)\b/u.test(clean) && /\b(?:where|status|track|arrived|delivered)\b/u.test(clean)) return 'guest.order-status';
      if (/\b(?:wi fi|wifi|check out|checkout|check in|checkin|hours|breakfast|restaurant|parking|pool|gym)\b/u.test(clean)) return 'guest.guide';
    }
    if (/^(?:please )?(?:bring|send|order|deliver|get me|give me|i (?:need|want|would like))\b/u.test(clean)) return 'guest.order';
    if (/^(?:please )?(?:fix|repair|report)\b/u.test(clean)) return 'guest.maintenance';
    if (/^(?:please )?(?:cancel|amend|change)\b.*\border\b/u.test(clean)) return 'guest.order-change';
    const service = roomServiceRequest(text, text, '');
    if (service && 'draft' in service && service.draft && !service.followUp) return 'guest.maintenance';
    if (orderRequest(text, menu)?.kind === 'order') return 'guest.order';
  }
  if (role === 'staff') {
    if (readCue.test(clean) && (stockWords.test(clean) || management.test(clean) || housekeepingTopic.test(clean))) return 'staff.operations';
    if (/^(?:please )?(?:add|receive|record|set|correct|update)\b/u.test(clean) && stockWords.test(clean)) return 'staff.stock';
    if (/^(?:please )?(?:reserve|book)\b/u.test(clean)) return 'staff.reservation-guide';
  }
  if (role === 'worker') {
    if (/^(?:please )?(?:assign|claim|finish|complete|mark)\b/u.test(clean) &&
        (housekeepingTopic.test(clean) || /\b(?:first|second|third|fourth|fifth) (?:one|task)\b|\b(?:that|this) (?:task|one)\b/u.test(clean))) return 'worker.cleaning-action';
    if (readCue.test(clean) && housekeepingTopic.test(clean)) return 'worker.housekeeping';
    if (readCue.test(clean) && /\b(?:deliveries|orders|requests|queue)\b/u.test(clean)) return 'worker.queue';
  }
}

export function buildPlan(actor: Actor, turn: Turn, menu: readonly InventoryItem[]): Plan | undefined {
  if (!turn.transcript || turn.confirm || turn.cancel || turn.welcome || turn.payment || turn.paymentComplete || turn.recap) return;
  // A conjunction inside a product list stays attached to that order. Semicolons and explicit
  // sequencing words introduce a new clause, including a clause the registry cannot resolve.
  const boundary = /\s*;\s*|\s+(?:and then|then|also)\s+|\s*(?:,\s*)?\s+(?:and|aur|ane|और|અને)\s+|(?<=[.!?])\s+/giu;
  const segments: string[] = [];
  function append(text: string, hardBoundary: boolean) {
    const clause = text.trim();
    if (!clause) return;
    if (actor.role === 'guest' && !segments.length &&
        /^(?:(?:hi|hello|hey)(?: |$))?(?:(?:i|we) (?:just |have just )?(?:checked in|arrived)|(?:im|were|i am|we are) (?:really |very )?(?:tired|exhausted))?$/u.test(normalize(clause))) return;
    if (!segments.length || hardBoundary || continuation.test(normalize(clause)) || negative.test(normalize(clause))) segments.push(clause);
    else segments[segments.length - 1] += ` and ${clause}`;
  }
  let start = 0;
  let hardBoundary = false;
  for (const match of turn.transcript.matchAll(boundary)) {
    append(turn.transcript.slice(start, match.index), hardBoundary);
    hardBoundary = /;|\b(?:then|also)\b/iu.test(match[0]) || /[.!?]$/u.test(turn.transcript.slice(0, match.index));
    start = match.index + match[0].length;
  }
  append(turn.transcript.slice(start), hardBoundary);
  if (segments.length < 2 || !segments.some(text => classify(actor.role, text, menu))) return;
  const steps = segments.map((text, index): Step => {
    const id = `${turn.turnId}-${index + 1}`;
    const capability = classify(actor.role, text, menu);
    const previous = index && classify(actor.role, segments[index - 1], menu);
    return { id, tool: capability, args: { text }, dependsOn: capability === 'worker.cleaning-action' && previous === 'worker.housekeeping'
      ? [`${turn.turnId}-${index}`] : [] };
  });
  return { schema: 1, id: turn.turnId, steps };
}

type Runner = (capability: ToolId, text: string, context: AgentTurn, staged: Conversation, companion?: string) => TurnResult | undefined;

export function executePlan(plan: Plan, actor: Actor, conversation: Conversation, now: number, run: Runner): TurnResult {
  const fail = (spoken: string, planSteps?: PlanStep[]): TurnResult => {
    conversation.pending = undefined;
    conversation.cleaningPlan = undefined;
    conversation.planConfirmation = undefined;
    const result: TurnResult = { spoken, status: 'missing', receipts: [], planSteps };
    conversation.turns[plan.id] = result;
    conversation.last = result;
    return result;
  };
  if (plan.steps.length > 5) return fail('Please split this request into groups of at most five actions.');
  const staged: Conversation = { ...structuredClone({ ...conversation, turns: {} }), turns: {},
    pending: undefined, cleaningPlan: undefined, question: undefined, orderChoice: undefined, mayaStockChoice: undefined, mayaInventoryDraft: undefined };
  const steps: PlanStep[] = plan.steps.map(step => ({ id: step.id, capability: step.tool ?? 'unsupported',
    status: step.tool ? 'blocked' : 'unsupported' }));
  const proposals = plan.steps.filter(step => step.tool && tools[step.tool].kind === 'proposal');
  const [first, second] = proposals;
  const merge = proposals.length === 2 && first.tool === 'guest.order' && second.tool === 'guest.maintenance';
  const blocked = steps.some(step => step.status === 'unsupported') || proposals.length > 1 && !merge;
  const readings: TurnResult[] = [];
  let proposal: TurnResult | undefined;
  let detail: TurnResult | undefined;
  const order = [...plan.steps.entries()].sort(([, a], [, b]) =>
    Number(Boolean(a.tool && tools[a.tool].kind === 'proposal')) - Number(Boolean(b.tool && tools[b.tool].kind === 'proposal')));
  for (const [index, step] of order) {
    const capability = step.tool;
    if (!capability || merge && step === second) continue;
    const definition = tools[capability];
    if (definition.role !== actor.role || !definition.arguments.safeParse(step.args).success) continue;
    if (definition.kind === 'proposal' && (blocked || detail || step.dependsOn.some(id =>
      steps.find(row => row.id === id)?.status !== 'answered'))) continue;
    const context = beginAgentTurn(staged, actor, now, false);
    const result = run(capability, step.args.text, context, staged, merge && step === first ? second.args.text : undefined);
    if (!result || !definition.output.safeParse(result).success || result.receipts.length ||
        (definition.kind === 'read' && result.status !== 'reply') || (definition.kind === 'proposal' && result.status !== 'pending')) {
      detail ??= result?.status === 'missing' ? result : { spoken: 'Please give the missing details for that step.', status: 'missing', receipts: [] };
      steps[index].status = 'needs-details';
      continue;
    }
    if (definition.kind === 'read') {
      readings.push(result);
      steps[index].status = 'answered';
    } else {
      proposal = result;
      steps[index].status = 'awaiting-confirmation';
      if (merge) steps[plan.steps.indexOf(second)].status = 'awaiting-confirmation';
    }
  }
  const text = readings.map(result => result.spoken).join(' ');
  const unsupported = steps.flatMap((step, index) => step.status === 'unsupported' ? [index + 1] : []);
  if (blocked || detail) return fail([text, blocked ? (unsupported.length
    ? `I could not handle ${unsupported.length === 1 ? 'step' : 'steps'} ${unsupported.join(', ')}. Please restate that part separately. No action is awaiting confirmation.`
    : 'Please request the changes separately so each can be reviewed.') : detail?.spoken].filter(Boolean).join(' '), steps);
  const primary = proposal ?? readings.at(-1);
  if (!primary) return fail('Please restate which actions you want me to take.', steps);
  const result: TurnResult = { ...primary, spoken: [text, proposal?.spoken].filter(Boolean).join(' '), speechLocale: 'en-IN', planSteps: steps };
  Object.assign(conversation, { ...staged, turns: conversation.turns });
  const orderAction = staged.pending?.actions.find(action => action.type === 'PLACE_ORDER');
  conversation.planConfirmation = proposal?.pending ? { id: proposal.pending.id, steps, order: orderAction?.order.id } : undefined;
  conversation.turns[plan.id] = result;
  conversation.last = result;
  return result;
}

export function finishPlan(conversation: Conversation, turn: Turn, result: TurnResult) {
  const plan = conversation.planConfirmation;
  if (!plan || result.planSteps) return result;
  const confirmation = conversation.lastConfirmed;
  if ((confirmation?.id === plan.id && result.status === 'completed' && result.receipts.length) ||
      turn.confirm === plan.id && result.status === 'failed') {
    const confirmed = result.status === 'completed';
    let nextReceipt = 0;
    const planSteps = plan.steps.map((step): PlanStep => {
      if (step.status !== 'awaiting-confirmation') return step;
      const receipt = confirmed ? result.receipts[nextReceipt++]?.reference : undefined;
      return { ...step, status: receipt ? 'committed' : 'failed', ...(receipt && { receipt }) };
    });
    const updated = { ...result, planSteps };
    conversation.turns[turn.turnId] = updated;
    conversation.last = updated;
    if (confirmation?.id === plan.id) confirmation.result = updated;
    conversation.planConfirmation = undefined;
    return updated;
  }
  if (result.pending?.id !== plan.id && !turn.confirm) conversation.planConfirmation = undefined;
  const revisedOrder = conversation.pending?.actions.find(action => action.type === 'PLACE_ORDER');
  if (result.pending && plan.order && revisedOrder?.order.id === plan.order) {
    const updated = { ...result, planSteps: plan.steps };
    conversation.planConfirmation = { ...plan, id: result.pending.id };
    conversation.turns[turn.turnId] = updated;
    conversation.last = updated;
    return updated;
  }
  return result;
}
