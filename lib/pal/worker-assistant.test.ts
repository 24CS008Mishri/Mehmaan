import { expect, test } from 'vitest';
import type { WorkerRequest } from '../worker-requests';
import type { Conversation } from './database';
import { answerWorkerTurn } from './worker-assistant';
import { serviceCompletionError } from '../service-resolution';

test('asks for a reference when a room has multiple open orders and resolves short or full references', () => {
  const conversation: Conversation = { receipts: [], turns: {} };
  const first = '8cf977ab-cd2b-4a32-8dbe-05e87481acf5';
  const second = 'c62a751c-d798-4bfd-8c79-6fce693f70ae';
  const order = { type: 'order', room: '1002', status: 'Claimed', claimedBy: 'alex', hasRoute: true, paymentPending: false,
    createdAt: '2026-01-01T00:00:00.000Z' } as const;
  const requests: WorkerRequest[] = [
    { ...order, id: first, items: [{ name: 'Towel', quantity: 2 }] },
    { ...order, id: second, items: [{ name: 'Water bottle', quantity: 1 }] },
  ];
  const context = { workerId: 'alex', requests, fleet: [] };
  const ask = (turnId: string, transcript: string) => answerWorkerTurn(context, conversation, { turnId, transcript, locale: 'en-IN' });
  expect(ask('choice', 'What should I load for room one zero zero two?')).toMatchObject({
    status: 'missing', spoken: expect.stringContaining('order c62a751c'),
  });
  expect(ask('short', 'What should I load for order 8cf977ab?')).toMatchObject({
    spoken: 'Room 1002: 2 × Towel. Verify these items before confirming loading.', link: { tab: 'prepare', reference: first },
  });
  expect(ask('full', `What should I load for order ${second}?`)).toMatchObject({
    spoken: 'Room 1002: 1 × Water bottle. Verify these items before confirming loading.', link: { tab: 'prepare', reference: second },
  });
  expect(ask('repeat', 'Repeat that').repeated).toBe(true);
  expect(ask('queue', 'Can you show me the request queue?').spoken).toBe('2 open requests. Room 1002.');
  expect(ask('full', 'What is the guest bill?').spoken).toBe('Room 1002: 1 × Water bottle. Verify these items before confirming loading.');
});

const at = '2026-01-01T00:00:00.000Z';
const waiting: WorkerRequest = {
  id: 'waiting-order', room: '1002', createdAt: at, status: 'Waiting', type: 'order', hasRoute: true, paymentPending: false,
  items: [{ name: 'Water bottle', quantity: 2 }],
};

test.each([
  "I just started my shift. What's waiting for me?",
  'What should I do first?',
  'Can you give me a shift briefing?',
  'I just clocked in.',
])('summarizes current shift work and fleet without claiming any of it: %s', (transcript) => {
  const conversation: Conversation = { receipts: [], turns: {} };
  const requests: WorkerRequest[] = [
    waiting, { ...waiting, id: 'waiting-2' }, { ...waiting, id: 'waiting-3' },
    { id: 'ticket', room: '1002', createdAt: at, status: 'Waiting', type: 'service', description: 'AC is leaking', urgency: 'Normal' },
    { ...waiting, id: 'mine', status: 'In progress', claimedBy: 'alex' },
    { ...waiting, id: 'other', status: 'Claimed', claimedBy: 'blair' },
    { ...waiting, id: 'history', status: 'Completed', claimedBy: 'alex' },
    { ...waiting, id: 'cancelled', status: 'Cancelled' },
    { ...waiting, id: 'held', status: 'On hold' },
  ];
  const context = { workerId: 'alex', requests, fleet: [
    { id: 'robot_1', name: 'Robot 1', available: true, label: 'Available at desk' },
    { id: 'robot_2', name: 'Robot 2', available: false, label: 'En route', room: '1002' },
  ] };
  const snapshot = structuredClone(context);
  const result = answerWorkerTurn(context, conversation, { turnId: 'shift', locale: 'en-IN', transcript });
  expect(result).toMatchObject({ status: 'reply', receipts: [], link: { tab: 'queue' } });
  expect(result.pending).toBeUndefined();
  expect(result.spoken).toContain('Waiting: 3 room service orders and 1 service ticket.');
  expect(result.spoken).toContain('You have 1 active request assigned to you.');
  expect(result.spoken).toContain('Robot 1: Available at desk. Robot 2: En route for room 1002.');
  expect(result.spoken).not.toContain('Robot 3');
  expect(context).toEqual(snapshot);
});

test('accepts completed work with a routine follow-up and requires an explicit attestation', () => {
  const note = 'Replaced the filter and tested cooling after the repair; we will monitor it tomorrow.';
  expect(serviceCompletionError({ note, completed: true })).toBeUndefined();
  expect(serviceCompletionError({ note, completed: false })).toContain('Confirm that the issue is resolved');
  expect(serviceCompletionError({ note: 'Replace the filter tomorrow.', completed: true })).toContain('still planned or incomplete');
  expect(serviceCompletionError({ note: 'No repair was done.', completed: true })).toContain('still planned or incomplete');
});

test('routes a worker with no waiting work to their claimed requests and handles missing fleet data', () => {
  const conversation: Conversation = { receipts: [], turns: {} };
  const turn = { turnId: 'shift', transcript: 'Where should I start?', locale: 'en-IN' } as const;
  const context = { workerId: 'alex', requests: [{ ...waiting, status: 'Claimed' as const, claimedBy: 'alex' }], fleet: [] };
  const result = answerWorkerTurn(context, conversation, turn);
  expect(result).toMatchObject({ link: { tab: 'prepare' }, spoken: expect.stringContaining('Fleet status is unavailable.') });
  expect(result.spoken).toContain('No room service orders or service tickets are waiting.');
  const refreshed = answerWorkerTurn({ ...context, requests: [waiting] }, conversation, { ...turn, turnId: 'refresh' });
  expect(refreshed).toMatchObject({ link: { tab: 'queue' }, spoken: expect.stringContaining('Waiting: 1 room service order.') });
});

test('uses only the signed-in worker’s packable orders and preserves exact variants and quantities', () => {
  const own: WorkerRequest = { ...waiting, id: 'own-order', status: 'Claimed', claimedBy: 'alex',
    items: [{ name: '500 ml Water bottle', quantity: 2 }, { name: 'Coffee', quantity: 2 }] };
  const requests: WorkerRequest[] = [waiting, { ...waiting, id: 'another-worker', status: 'Claimed', claimedBy: 'blair' }, own];
  const context = { workerId: 'alex', requests, fleet: [] };
  const conversation: Conversation = { receipts: [], turns: {} };
  const ask = (transcript: string, turnId: string, rows = requests) =>
    answerWorkerTurn({ ...context, requests: rows }, conversation, { transcript, turnId, locale: 'en-IN' });
  const packing = ask('What exactly do I need to pack for Room 1002?', 'packing');
  expect(packing).toMatchObject({ spoken: expect.stringContaining('2 × 500 ml Water bottle, 2 × Coffee'), link: { tab: 'prepare', reference: own.id } });
  const shortage = ask('The order says two coffees, but I can only prepare one because the machine stopped working.', 'shortage');
  expect(shortage.spoken).toContain('The order requires 2 × Coffee. You reported 1 available, so 1 is missing.');
  expect(shortage.spoken).toContain('Report missing items');
  expect(shortage.pending).toBeUndefined();
  expect(own.items[1].quantity).toBe(2);
  expect(ask('What should I pack?', 'legacy', [{ ...own, packingUnverified: true }]).spoken).toContain('cannot verify the original item list');
  const second = { ...own, id: 'next-order', items: [{ name: 'Tea', quantity: 1 }] };
  const both = [own, second];
  expect(ask('What should I pack for room 1002?', 'which', both).status).toBe('missing');
  expect(ask('Option two', 'select', both)).toMatchObject({ spoken: expect.stringContaining('1 × Tea'), link: { reference: second.id } });
});

test('uses current tab readiness for alternatives and routes an interrupted delivery to the proper dashboard', () => {
  const delivery: WorkerRequest = { ...waiting, id: 'active-delivery', room: '1005', status: 'In progress', claimedBy: 'alex',
    delivery: { id: 'mission', robotId: 'robot_2', phase: 'EN_ROUTE', loadConfirmed: true, label: 'En route' } };
  const context = { workerId: 'alex', requests: [delivery], assignableRobots: new Set(['robot_1']), fleet: [
    { id: 'robot_1', name: 'Robot 1', available: true, label: 'Available at desk' },
    { id: 'robot_2', name: 'Robot 2', available: false, label: 'En route', room: '1005' },
    { id: 'robot_3', name: 'Robot 3', available: true, label: 'Available at desk' },
  ] };
  const conversation: Conversation = { receipts: [], turns: {} };
  const ask = (transcript: string, turnId: string) =>
    answerWorkerTurn(context, conversation, { transcript, turnId, locale: 'en-IN' });
  const availability = ask('Can I use Robot 2 for this delivery?', 'robot');
  expect(availability.spoken).toContain('En route for room 1005. It is unavailable');
  expect(availability.spoken).toContain('Ready to assign from this tab: Robot 1.');
  expect(availability.spoken).not.toContain('Robot 3');
  expect(availability.pending).toBeUndefined();
  expect(ask('Robot 2 stopped halfway to Room 1005. What should I do?', 'failure')).toMatchObject({
    spoken: expect.stringContaining('Leave the delivery incomplete until it is resolved.'), link: { tab: 'prepare', reference: delivery.id },
  });
  expect(ask('Robot 2 stopped halfway to Room 1002.', 'wrong-room')).toMatchObject({
    spoken: expect.stringContaining('assigned to room 1005'), link: { tab: 'fleet' },
  });
  const interrupted = { ...context, requests: [{ ...delivery, delivery: { ...delivery.delivery!, interrupted: true } }] };
  expect(answerWorkerTurn(interrupted, conversation, { transcript: 'Robot 2 stalled again.', turnId: 'known-failure', locale: 'en-IN' }))
    .toMatchObject({ spoken: expect.stringContaining('already flagged as interrupted'), link: { tab: 'fleet' } });
});

test.each([
  "Close the AC complaint. I haven't repaired it yet, but I'll do it tomorrow.",
  'Mark the AC ticket complete. The air conditioner is still leaking.',
  "I'll fix it tomorrow.",
])('keeps an unresolved service request open: %s', (transcript) => {
  const ticket: WorkerRequest = { id: 'ac-ticket', type: 'service', room: '1002', createdAt: at,
    status: 'Claimed', claimedBy: 'alex', description: 'Air conditioner is leaking', urgency: 'Normal' };
  const context = { workerId: 'alex', requests: [ticket], fleet: [] };
  const conversation: Conversation = { receipts: [], turns: {} };
  const outcome = answerWorkerTurn(context, conversation, { transcript, turnId: 'tc66', locale: 'en-IN' });
  expect(outcome).toMatchObject({
    spoken: expect.stringContaining('Leave the request open'), receipts: [],
    link: { tab: 'prepare', reference: ticket.id },
  });
  expect(outcome.pending).toBeUndefined();
  expect(ticket.status).toBe('Claimed');
  const finished = answerWorkerTurn(context, conversation, {
    transcript: 'I repaired the air conditioner and verified cooling. Close the complaint.', turnId: 'actual', locale: 'en-IN',
  });
  expect(finished.spoken).toContain('record what was done');
  expect(finished.pending).toBeUndefined();
});
