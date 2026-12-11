import { inventoryFor } from '../inventory';
import { expect, test } from 'vitest';
import { storeReducer, type StoreState } from '../store';
import { hotel } from '../../workflows/guest-data/property-guide';
import type { Cmd } from '../../workflows/robotics/delivery-controller';
import { answerHotelQuestion, handleUtterance, quoteOrder, type AgentContext } from './agent';

function harness(stock: StoreState['stock'] = {}) {
  let state: StoreState = { orders: [], escalations: [], stock };
  const sent: Cmd[] = [];
  const ctx: AgentContext = {
    get state() { return state; },
    dispatch: (action) => { state = storeReducer(state, action); },
    send: (_robot, _order, command) => { sent.push(command); },
    room: '102',
    makeId: () => 'order-1',
    now: () => new Date('2026-11-29T06:30:00.000Z'),
  };
  return { ctx, sent };
}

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

test('answers availability and sends polite item requests to order review', () => {
  const { ctx } = harness({ towel: 1 });
  ctx.reviewOrder = true;
  const available = handleUtterance('Do you have a towel available?', ctx);
  expect(available.reply).toContain('Available');
  expect(available.actions).toEqual([]);
  expect(handleUtterance('Do you have two towels available?', ctx).reply).toContain('Unavailable');
  const request = handleUtterance('Could we get another towel up here?', ctx);
  expect(request.draft?.items).toEqual(['towel']);
  expect(request.actions).toEqual([]);
  expect(ctx.state.orders).toEqual([]);
});

test('looks up the named item in the guest room without changing orders', () => {
  const { ctx } = harness({ chai: 3, towel: 3 });
  handleUtterance('Send chai to room 102', ctx);
  ctx.makeId = () => 'order-2';
  handleUtterance('Send a towel to room 102', ctx);
  const latest = handleUtterance('Where is my order?', ctx);
  const named = handleUtterance('Where’s my chai?', ctx);
  expect(latest.reply).not.toContain('payment choice');
  expect(named.reply).toContain('payment ka tareeka');
  expect(named.actions).toEqual([]);
});

test('acknowledges a queued order with quantities and deducts stock once', () => {
  const { ctx, sent } = harness({ chai: 4 });
  const result = handleUtterance('102 mein do chai bhej do', ctx);
  handleUtterance('102 mein do chai bhej do', ctx);
  expect(sent).toEqual([]);
  expect(inventoryFor(ctx.state).items.chai.quantity).toBe(2);
  expect(ctx.state.orders).toHaveLength(1);
  expect(ctx.state.orders[0]).toMatchObject({ id: 'order-1', total: 50, eta: '—', phase: 'QUEUED' });
  expect(result).toMatchObject({ replyLang: 'hinglish', reply: expect.stringContaining('₹50') });
  expect(result.reply).toContain('order mil gaya');
  expect(result.actions.map(({ type }) => type)).toEqual(['store']);
});

test('rejects invalid explicit rooms and out-of-stock orders without effects', () => {
  const { ctx, sent } = harness({ chai: 0 });
  for (const room of ['1204', '42', '10002']) {
    const result = handleUtterance(`Send chai to room ${room}`, ctx);
    expect(result.reply).toMatch(/valid room number|valid hotel room number/i);
    expect(result.actions).toEqual([]);
  }
  expect(handleUtterance('Send chai', ctx).actions).toEqual([]);
  expect(ctx.state.orders).toEqual([]);
  expect(sent).toEqual([]);
});

test('looks up, amends, and cancels an unassigned order by room or ID', () => {
  const { ctx } = harness({ chai: 4 });
  ctx.send = () => { throw new Error('worker closed'); };
  handleUtterance('Send chai', ctx);
  expect(handleUtterance('Where is my order?', ctx).reply).toContain('waiting for your payment choice');
  handleUtterance('Change order order-1 to room 203', ctx);
  expect(ctx.state.orders[0]).toMatchObject({ room: '203', phase: 'QUEUED' });
  expect(handleUtterance('Cancel my order in room 203', ctx).reply).toContain('cancelled');
  expect(handleUtterance('Status of order-1', ctx).reply).toContain('cancelled');
  handleUtterance('Cancel order-1', ctx);
  expect(inventoryFor(ctx.state).items.chai.quantity).toBe(4);
});

test('escalates complaints and unanswered hotel questions', () => {
  const { ctx, sent } = harness();
  const complaint = handleUtterance('AC खराब है', ctx);
  expect(complaint.replyLang).toBe('hindi');
  expect(complaint.reply).toContain('मैनेजर');
  expect(handleUtterance('What time does breakfast start?', ctx).reply).toContain('manager will respond');
  expect(ctx.state.escalations.map(({ originalText, room, status }) => ({ originalText, room, status }))).toEqual([
    { originalText: 'AC खराब है', room: '102', status: 'Open' },
    { originalText: 'What time does breakfast start?', room: '102', status: 'Open' },
  ]);
  expect(sent).toEqual([]);
});

test.each([
  ['AC खराब है', 'The air conditioner is not working.', 'मैं मैनेजर को बता देता हूँ।'],
  ['Geyser kharab hai', 'The water heater is not working.', 'Main manager ko bata deta hoon.'],
  ['રૂમ 203 માં પાણી આવતું નથી', 'There is no running water.', 'હું મેનેજરને જણાવી દઉં છું.'],
  ['No running water in room 304', 'No running water in room 304', 'I’ll let the manager know. The manager will respond.'],
])('prioritizes critical complaints and translates %s offline', (text, translation, reply) => {
  const { ctx } = harness();
  expect(handleUtterance(text, ctx).reply).toBe(reply);
  expect(ctx.state.escalations[0]).toMatchObject({
    originalText: text, englishTranslation: translation, urgency: 'high',
    room: text.includes('203') ? '203' : text.includes('304') ? '304' : '102', status: 'Open',
  });
});

test('retains the original when the offline phrase map has no equivalent', () => {
  const { ctx } = harness();
  handleUtterance('क्या यहाँ से समुद्र दिखाई देता है?', ctx);
  expect(ctx.state.escalations[0]).toMatchObject({
    originalText: 'क्या यहाँ से समुद्र दिखाई देता है?', englishTranslation: '', urgency: 'normal',
  });
});
