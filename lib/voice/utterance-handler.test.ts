import { expect, test } from 'vitest';
import { storeReducer, type StoreState } from '../store';
import { hotel } from '../../workflows/guest-data/property-guide';
import { type Cmd, type Task } from '../../workflows/robotics/delivery-controller';
import { answerHotelQuestion, handleUtterance, quoteOrder, type AgentContext } from './agent';

function harness(tasks: Record<string, Task> = {}, stock: StoreState['stock'] = {}) {
  let state: StoreState = { orders: [], escalations: [], stock };
  const sent: Cmd[] = [];
  const ctx: AgentContext = {
    get state() { return state; },
    dispatch: (action) => { state = storeReducer(state, action); },
    send: (command) => { sent.push(command); },
    snapshot: { tasks },
    room: '1002',
    makeId: () => 'order-1',
    now: () => new Date('2026-11-29T06:30:00.000Z'),
  };
  return { ctx, sent };
}

const queued: Task = {
  task_id: 'existing', room: '1002', items: ['chai'], priority: 'normal', phase: 'QUEUED',
  dispatched_at: null, arrived_at: null, progress_m: 0, eta_seconds: 10,
  announced: false, reason: null, _leg: false,
};

test('quotes catalog prices and combines quantities without mutating stock', () => {
  const stock = { chai: 5 };
  expect(quoteOrder([{ id: 'chai', qty: 1 }, { id: 'chai', qty: 2 }], stock)).toEqual({
    units: ['chai', 'chai', 'chai'], total: 75, remainingStock: { chai: 2 },
  });
  expect(stock).toEqual({ chai: 5 });
  expect(quoteOrder([{ id: 'pizza', qty: 1 }], stock)).toEqual({ error: 'item' });
  expect(quoteOrder([{ id: 'chai', qty: 1 }], { chai: 0 })).toEqual({ error: 'stock' });
});

test('uses hotel facts for answers and declines unknown details', () => {
  expect(answerHotelQuestion('What is checkout time?', 'english')).toContain(hotel.checkOut);
  expect(answerHotelQuestion('चेक-इन कब है?', 'hindi')).toContain(hotel.checkIn);
  expect(answerHotelQuestion('વાઈ-ફાઈ શું છે?', 'gujarati')).toContain(hotel.wifi.network);
  expect(answerHotelQuestion('मंदिर कहाँ है?', 'hindi')).toContain('श्री गणेश मंदिर');
  expect(answerHotelQuestion('What is the late checkout fee?', 'english')).toContain(hotel.lateCheckout[1]);
  expect(answerHotelQuestion('What time does breakfast start?', 'english')).toBeUndefined();
  expect(answerHotelQuestion('What is the temple opening fee?', 'english')).toBeUndefined();
});

test('dispatches an order with quantities, deducts stock, and quotes engine travel time', () => {
  const { ctx, sent } = harness({}, { chai: 4 });
  const result = handleUtterance('1002 mein do chai bhej do', ctx);
  expect(sent).toEqual([{ cmd: 'dispatch', task_id: 'order-1', room: '1002', items: ['chai', 'chai'] }]);
  expect(ctx.state.stock.chai).toBe(2);
  expect(ctx.state.orders[0]).toMatchObject({ id: 'order-1', total: 50, eta: '10 s', phase: 'QUEUED' });
  expect(result).toMatchObject({ replyLang: 'hinglish', reply: expect.stringContaining('₹50') });
  expect(result.actions.map(({ type }) => type)).toEqual(['sim', 'store']);
});

test('rejects invalid explicit rooms and out-of-stock orders without effects', () => {
  const { ctx, sent } = harness({}, { chai: 0 });
  for (const room of ['1204', '42', '10002']) {
    const result = handleUtterance(`Send chai to room ${room}`, ctx);
    expect(result.reply).toContain('3005');
    expect(result.actions).toEqual([]);
  }
  expect(handleUtterance('Send chai', ctx).actions).toEqual([]);
  expect(ctx.state.orders).toEqual([]);
  expect(sent).toEqual([]);
});

test('keeps stock and orders intact when the robot send fails', () => {
  const { ctx } = harness({}, { chai: 4 });
  ctx.send = () => { throw new Error('worker closed'); };
  expect(handleUtterance('Send chai', ctx).actions).toEqual([]);
  expect(ctx.state).toEqual({ orders: [], escalations: [], stock: { chai: 4 } });
});

test('uses snapshot task IDs for recall and amend and reads status from the snapshot', () => {
  const { ctx, sent } = harness({ existing: queued });
  expect(handleUtterance('Where is my order?', ctx).reply).toContain('queued');
  handleUtterance('Change my order to room 2013', ctx);
  handleUtterance('Cancel my order', ctx);
  expect(sent).toEqual([
    { cmd: 'amend', task_id: 'existing', new_room: '2013' },
    { cmd: 'recall', task_id: 'existing' },
  ]);
});

test('escalates complaints and unanswered hotel questions', () => {
  const { ctx, sent } = harness();
  const complaint = handleUtterance('AC खराब है', ctx);
  expect(complaint.replyLang).toBe('hindi');
  expect(complaint.reply).toContain('मैनेजर');
  expect(handleUtterance('What time does breakfast start?', ctx).reply).toContain('manager will respond');
  expect(ctx.state.escalations.map(({ originalText, room, status }) => ({ originalText, room, status }))).toEqual([
    { originalText: 'AC खराब है', room: '1002', status: 'Open' },
    { originalText: 'What time does breakfast start?', room: '1002', status: 'Open' },
  ]);
  expect(sent).toEqual([]);
});

test.each([
  ['AC खराब है', 'The air conditioner is not working.', 'मैं मैनेजर को बता देता हूँ।'],
  ['Geyser kharab hai', 'The water heater is not working.', 'Main manager ko bata deta hoon.'],
  ['રૂમ 2013 માં પાણી આવતું નથી', 'There is no running water.', 'હું મેનેજરને જણાવી દઉં છું.'],
  ['No running water in room 3014', 'No running water in room 3014', 'I’ll let the manager know. The manager will respond.'],
])('prioritizes critical complaints and translates %s offline', (text, translation, reply) => {
  const { ctx } = harness();
  expect(handleUtterance(text, ctx).reply).toBe(reply);
  expect(ctx.state.escalations[0]).toMatchObject({
    originalText: text, englishTranslation: translation, urgency: 'high',
    room: text.includes('2013') ? '2013' : text.includes('3014') ? '3014' : '1002', status: 'Open',
  });
});

test('retains the original when the offline phrase map has no equivalent', () => {
  const { ctx } = harness();
  handleUtterance('क्या यहाँ से समुद्र दिखाई देता है?', ctx);
  expect(ctx.state.escalations[0]).toMatchObject({
    originalText: 'क्या यहाँ से समुद्र दिखाई देता है?', englishTranslation: '', urgency: 'normal',
  });
});
