import { randomUUID } from 'node:crypto';
import { applyRoomOperation, roomOperation, roomOperations } from '../hotel/lifecycle';
import { floors } from '../hotel/layout';
import type { Actor, Turn, TurnResult } from '../pal/contracts';
import type { Conversation, RecordState } from '../pal/database';
import { agreement, decline } from '../voice/languages';
import { normalize } from '../voice/parse';
import type { AgentTurn } from './context';
import { markIntent } from './evaluation/interpretation';
import { floorFilter, floorFollowup, housekeepingTopic, pendingOnly, requestedTask, roomFilter, taskVersion } from './housekeeping';

type Operation = 'claim-cleaning' | 'complete-cleaning';
export type CleaningPlan = {
  schema: 1; id: string; turnId: string; expiresAt: number; operation: Operation;
  taskId: string; version: string; description: string;
};

const queue = { tab: 'queue', label: 'Open Request Queue' };
const response = (spoken: string, status: TurnResult['status'] = 'reply'): TurnResult => ({ spoken, status, receipts: [], link: queue });
const claim = /^(?:please )?(?:assign (?:me\b|.+\bto me\b)|claim\b|take (?:this|that|the|room)\b)|\b(?:mujhe|mane) .+ assign kar (?:do|do please)\b|मुझे .+ सौंप (?:दो|दें)|મને .+ સોંપો/u;
const complete = /^(?:please )?(?:complete|finish|mark .+ clean(?:ed)?|i (?:have )?cleaned)\b|(?:सफाई पूरी (?:की|हो गई)|સફાઈ પૂરી કરી)/u;
const negative = /\b(?:dont|do not|never|nahi|nathi)\b|नहीं|मत|નહીં|નથી/u;

export function workerHousekeeping(doc: RecordState, actor: Extract<Actor, { role: 'worker' }>, conversation: Conversation,
  turn: Turn, text: string, context: AgentTurn, now = Date.now()): TurnResult | undefined {
  const clean = normalize(text);
  const pending = conversation.cleaningPlan;
  if (turn.cancel || decline.test(clean)) {
    conversation.cleaningPlan = undefined;
    return pending ? response('Cleaning action cancelled.', 'cancelled') : undefined;
  }
  const confirmation = turn.confirm ?? (agreement.test(clean) ? pending?.id : undefined);
  if (confirmation) {
    if (conversation.lastConfirmed?.id === confirmation) return conversation.lastConfirmed.result;
    if (pending?.id !== confirmation) return response('That confirmation is no longer active.', 'failed');
    conversation.cleaningPlan = undefined;
    if (pending.expiresAt <= now || pending.schema !== 1) return response('That preview expired. Ask again to review the task.', 'failed');
    const task = roomOperations(doc, actor, now).tasks.find(({ id }) => id === pending.taskId);
    if (!task || taskVersion(task) !== pending.version) return response('The cleaning task changed. Ask for the current queue.', 'failed');
    const command = roomOperation.safeParse({ op: pending.operation, id: task.id,
      ...(pending.operation === 'complete-cleaning' && { inspected: true }) });
    if (!command.success || (command.data.op !== 'claim-cleaning' && command.data.op !== 'complete-cleaning')) {
      return response('That cleaning action is unavailable.', 'failed');
    }
    const applied = applyRoomOperation(doc, actor, command.data, now);
    if (applied.status !== 200) return response(applied.error ?? 'That cleaning action is unavailable.', 'failed');
    const claimed = command.data.op === 'claim-cleaning';
    const receipt = { reference: task.id, title: claimed ? 'Cleaning task claimed' : 'Cleaning recorded',
      detail: `Room ${task.room}`, tab: queue.tab };
    const result = { ...response(claimed ? `Room ${task.room} cleaning is assigned to you.` :
      `Cleaning recorded for Room ${task.room}. Reception inspection is pending.`, 'completed'), receipts: [receipt] };
    conversation.receipts.push(receipt);
    conversation.lastConfirmed = { id: confirmation, result };
    return result;
  }
  if (!text) return;
  conversation.cleaningPlan = undefined;
  const focus = context.focus?.topic === 'housekeeping' ? context.focus : undefined;
  const floor = floorFilter(clean);
  const room = roomFilter(clean);
  const referenced = /\b(?:that|this|it|(?:first|second|third|fourth|fifth) (?:one|task)|(?:pehla|pehli|pahelu|pehlu) (?:wala|vali|task))\b|पहला वाला|पहली वाली|પહેલું કામ|પહેલો વાળો/u.test(clean);
  const housekeeping = housekeepingTopic.test(clean) || /\bcleaned\b/u.test(clean);
  const followup = focus && floorFollowup.test(clean) && (floor || room || pendingOnly.test(clean));
  const operation: Operation | undefined = claim.test(clean) ? 'claim-cleaning' : complete.test(clean) ? 'complete-cleaning' : undefined;
  if (!housekeeping && !followup && !(operation && focus && (room || referenced))) return;
  if (floor === 'invalid' || room === 'invalid') {
    context.remember({ topic: 'housekeeping', pendingOnly: false, tasks: [] });
    return response('Choose a room or floor in the hotel directory.', 'missing');
  }
  const tasks = roomOperations(doc, actor, now).tasks;
  if (operation && negative.test(clean)) return response('The cleaning task stays as it is.');
  if (operation) {
    const matches = requestedTask(clean, tasks, focus?.tasks ?? []);
    if (matches.length !== 1) return response('Which current cleaning task do you mean? Give the room number or ask for the cleaning queue again.', 'missing');
    const [task] = matches;
    const eligible = operation === 'claim-cleaning' ? task.status === 'pending' : task.status === 'claimed' && task.worker === actor.workerId;
    if (!eligible || floor && task.floor !== floor) return response('That cleaning task is no longer eligible for this action.', 'failed');
    const description = operation === 'claim-cleaning' ? `Claim cleaning for Room ${task.room}` :
      `Confirm you have cleaned Room ${task.room} and send it to Reception for inspection`;
    conversation.cleaningPlan = { schema: 1, id: randomUUID(), turnId: turn.turnId, expiresAt: now + 120_000,
      operation, taskId: task.id, version: taskVersion(task), description };
    return { ...response(`${description}?`, 'pending'), pending: { id: conversation.cleaningPlan.id, description },
      actionSummary: { title: operation === 'claim-cleaning' ? 'Review housekeeping claim' : 'Review cleaning completion',
        fields: [{ label: 'Room', value: task.room }, { label: 'Action', value: description }] } };
  }
  if (/\b(?:approve|release|sign off|pass inspection)\b/u.test(clean)) {
    markIntent('authorization');
    return response('Reception must approve room readiness after inspection.', 'failed');
  }
  markIntent('housekeeping');
  const selectedFloor = floor ?? (followup ? focus.floor : undefined);
  const onlyPending = pendingOnly.test(clean) || Boolean(followup && focus.pendingOnly);
  const mine = /\b(?:my|mine|assigned to me)\b/u.test(clean) || Boolean(followup && focus.mine);
  const overdue = /\b(?:urgent|overdue|delayed)\b/u.test(clean);
  const rows = tasks.filter(task => (onlyPending ? task.status === 'pending' : task.status !== 'ready') &&
    (!selectedFloor || task.floor === selectedFloor) && (!room || task.room === room) && (!mine || task.worker === actor.workerId) &&
    (!overdue || now - task.createdAt >= 2 * 3_600_000)).sort((a, b) => a.room.localeCompare(b.room) || a.createdAt - b.createdAt);
  const ranked = /\b(?:most|busiest)\b/u.test(clean);
  context.remember({ topic: 'housekeeping', floor: selectedFloor, pendingOnly: onlyPending, mine,
    tasks: ranked ? [] : rows.slice(0, 5).map(task => ({ id: task.id, version: taskVersion(task) })) });
  if (!rows.length) return response('No matching housekeeping tasks in your queue.');
  if (ranked) {
    const counts = floors.filter(floor => !selectedFloor || floor.id === selectedFloor).map(floor => ({
      name: floor.name, count: rows.filter(task => task.floor === floor.id).length,
    }));
    const max = Math.max(...counts.map(({ count }) => count));
    return response(`${counts.filter(({ count }) => count === max).map(({ name }) => name).join(' and ')}: ${max} matching housekeeping ${max === 1 ? 'task' : 'tasks'}.`);
  }
  const list = rows.slice(0, 5).map((task, index) => `${index + 1}. Room ${task.room}, ${task.status}`).join('. ');
  return response(`${rows.length} matching housekeeping ${rows.length === 1 ? 'task' : 'tasks'}. ${list}.`);
}
