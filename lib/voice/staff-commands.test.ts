import { expect, test, vi } from 'vitest';
import { storeReducer, type Order, type StoreState } from '../store';
import { Engine, type Cmd, type Sim } from '../../workflows/robotics/delivery-controller';
import { handleUtterance, type AgentContext } from './agent';

function order(id: string, room: string, phase = 'Queued'): Order {
  return { id, room, phase, items: ['chai'], total: 25, eta: '10 s', createdAt: '' };
}

function setup(staffMode = true) {
  let state: StoreState = {
    orders: [order('old', '1002', 'Delivered'), order('pending', '1002'), order('other', '2013', 'En route')],
    escalations: [],
    stock: { chai: 7 },
  };
  const sent: { robotId: string; orderId: string; command: Cmd }[] = [];
  const context: AgentContext = {
    get state() { return state; },
    staffMode,
    dispatch: (action) => { state = storeReducer(state, action); },
    send: (robotId, orderId, command) => sent.push({ robotId, orderId, command }),
  };
  return { context, sent };
}

test('requires arrival and routes staff handover to the assigned robot and mission', () => {
  const { context, sent } = setup();
  expect(handleUtterance('1002 ka order pahunch gaya', context).actions).toEqual([]);
  context.dispatch({ type: 'ASSIGN_ORDER', id: 'pending', robotId: 'robot_1', missionId: 'mission-1' });
  context.dispatch({
    type: 'SYNC_MISSION', id: 'pending', robotId: 'robot_1', missionId: 'mission-1', phase: 'ARRIVED',
    progress: 100, atDesk: false, binOpen: false,
  });
  expect(handleUtterance('1002 ka order pahunch gaya', context).reply).toContain('delivered mark');
  expect(sent).toEqual([{ robotId: 'robot_1', orderId: 'pending', command: { cmd: 'complete', task_id: 'mission-1' } }]);
  expect(context.state.orders[2].phase).toBe('En route');
});

test('lists pending rooms, items and phases without including completed orders', () => {
  const { context } = setup();
  const result = handleUtterance('ab kya pending hai', context);
  expect(result.reply).toBe('Pending orders:\nRoom 1002: chai, staff assignment ka intezaar.\nRoom 2013: chai, Staff ko delivery check karni hai. Pichhla status: raaste mein.');
  expect(result.replyLang).toBe('hinglish');
  expect(result.actions).toEqual([]);
  handleUtterance('Cancel my order in room 1002', context);
  expect(handleUtterance('What is pending for room 1002?', context).reply).toBe('No pending orders.');
});

test('reads current stock and uses catalog stock for a supply with no override', () => {
  const { context } = setup();
  expect(handleUtterance('chai ka stock kitna hai', context).reply).toBe('chai ka stock 7 hai.');
  expect(handleUtterance('How much coffee stock is left?', context).reply).toBe('Coffee: 30 in stock.');
  expect(handleUtterance('What is the stock?', context).reply).toBe('Which menu item should I check?');
});

test.each(['1002 ka order pahunch gaya', 'ab kya pending hai', 'chai ka stock kitna hai'])(
  'keeps staff command %s unavailable in Guest mode',
  (text) => {
    const { context, sent } = setup(false);
    expect(handleUtterance(text, context)).toMatchObject({ reply: expect.stringContaining('Staff mode'), actions: [] });
    expect(sent).toEqual([]);
    expect(context.state.orders[1].phase).toBe('Queued');
    expect(context.state.escalations).toEqual([]);
  },
);

test('simulator completes a queued order and remembers an early handover confirmation', () => {
  const noop = () => {};
  const closeDoor = vi.fn();
  const sim: Sim = {
    pose: () => ({ x: 1, y: 0, yaw: 0 }),
    drive: noop, stopBase: noop, openDoor: noop, closeDoor, doorFraction: () => 0,
    hasRoomDoor: () => false, setRoomDoor: noop, roomDoorFraction: () => 0, setCamera: noop,
  };
  const engine = new Engine(sim, { '1002': [[0, 0], [1, 0]] });
  engine.handle({ cmd: 'dispatch', task_id: 'queued', room: '1002' }, 0);
  engine.handle({ cmd: 'complete', task_id: 'queued' }, 0);
  expect(engine.tasks.queued).toMatchObject({ phase: 'DONE', announced: true });

  engine.handle({ cmd: 'dispatch', task_id: 'at-room', room: '1002' }, 0);
  const task = engine.tasks['at-room'];
  task.phase = 'ARRIVED';
  engine.handle({ cmd: 'complete', task_id: 'at-room' }, 0);
  engine.advance(task, 0.2, false);
  engine.advance(task, 0.4, false);
  engine.advance(task, 0.6, false);
  expect(closeDoor).toHaveBeenCalledOnce();
  engine.advance(task, 0.8, false);
  engine.advance(task, 1, false);
  expect(task).toMatchObject({ phase: 'RETURNING', announced: true });
});
