import { expect, test } from 'vitest';
import type { WorkerRequest } from '../worker-requests';
import type { Conversation } from './database';
import { answerWorkerTurn } from './worker-assistant';

test('asks for a reference when a room has multiple open orders and resolves short or full references', () => {
  const conversation: Conversation = { receipts: [], turns: {} };
  const first = '8cf977ab-cd2b-4a32-8dbe-05e87481acf5';
  const second = 'c62a751c-d798-4bfd-8c79-6fce693f70ae';
  const order = { type: 'order', room: '1002', status: 'Claimed', claimedBy: 'alex', hasRoute: true,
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
    spoken: 'Room 1002: 2 × Towel. Claimed.', link: { tab: 'prepare', reference: first },
  });
  expect(ask('full', `What should I load for order ${second}?`)).toMatchObject({
    spoken: 'Room 1002: 1 × Water bottle. Claimed.', link: { tab: 'prepare', reference: second },
  });
  expect(ask('repeat', 'Repeat that').repeated).toBe(true);
  expect(ask('queue', 'Can you show me the request queue?').spoken).toBe('2 open requests. Room 1002.');
  expect(ask('full', 'What is the guest bill?').spoken).toBe('Room 1002: 1 × Water bottle. Claimed.');
});
