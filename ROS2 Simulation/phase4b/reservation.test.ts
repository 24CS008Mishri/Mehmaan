import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { withDatabase } from '../../lib/pal/database';
import { bridgeTick, deliveryAction, hotelScope, scopedPose } from '../phase2/server';

afterEach(() => vi.unstubAllEnvs());

test('a mission reporting another room cannot expose a pose, accept a handoff or release its reservation', async () => {
  const secret = randomBytes(32).toString('hex');
  vi.stubEnv('PAL_ACCESS_MODE', 'hotel');
  vi.stubEnv('PAL_DATABASE_URL', '');
  vi.stubEnv('VERCEL', '');
  vi.stubEnv('PAL_DB_PATH', join(mkdtempSync(join(tmpdir(), 'mehmaan-room-binding-')), 'test.sqlite'));
  vi.stubEnv('MEHMAAN_BRIDGE_TOKEN', secret);
  const worker = { role: 'worker', id: 'worker-session', workerId: 'fixture' } as const;
  const request = new Request('http://localhost/api/pal', {
    headers: { host: 'localhost', authorization: 'Bearer ' + secret },
  });
  const base = { boot: 'a'.repeat(32), routes: ['102', '108'], phase: 'DOCKED', step: 'idle',
    mission: '', ready: true, fresh: true, handoff: false, pose: [-.88, -.4, Math.PI], lid: 0, battery: 80, facts: {} };
  let sequence = 0;
  async function tick(updates: object) {
    sequence++;
    const response = await bridgeTick(request, { ...base, ...updates, sample: sequence, sim_s: sequence });
    expect(response.status).toBe(200);
    return (await response.json()).next;
  }
  await tick({});
  const id = 'example-order';
  const mission = await withDatabase(doc => {
    doc.state.billing = { stays: { '108': { room: '108', id: 'checked-in' } }, charges: {}, attempts: {} };
    doc.state.orders = [{ id, room: '108', stayId: 'checked-in', items: ['water-bottle'], total: 0,
      phase: 'QUEUED', eta: '', createdAt: new Date().toISOString(), claimedBy: worker.workerId }];
    doc.state = deliveryAction(doc.state, worker, { type: 'ASSIGN_ORDER', id, missionId: 'dispatch',
      robotId: 'robot_1' }, hotelScope)!;
    return doc.state.orders[0].ros!.mission;
  });
  expect(await tick({})).toMatchObject({ destination: '108', command: 'start_if/' + base.boot + '//108', mission });
  const waiting = { mission, phase: 'WAITING_FOR_LOAD', step: 'waiting', ready: false, handoff: true, lid: 1.25 };
  for (const destination of ['102', null]) {
    expect(await tick({ ...waiting, destination })).toBeNull();
    await withDatabase(({ state }) => {
      const order = state.orders[0];
      expect(order.ros).toMatchObject({ mission, destination: '108', stage: 'recovery' });
      expect(order.assignment?.id).toBe(mission);
      expect(scopedPose(hotelScope, order)).toBeNull();
      expect(deliveryAction(state, worker, { type: 'CONFIRM_LOAD', id, missionId: mission }, hotelScope)).toBe(state);
    }, false);
  }
  expect(await tick({ ...waiting, destination: '108' })).toBeNull();
  await withDatabase(({ state }) => {
    expect(state.orders[0].ros?.stage).toBe('load');
    expect(scopedPose(hotelScope, state.orders[0])).toBeTruthy();
  }, false);
  // A completed dock event from a different room must also leave this order reserved.
  await tick({ mission, destination: '102', facts: { collection_confirmed: true, mission_complete: true } });
  expect(await withDatabase(({ state }) => state.orders[0].assignment?.id, false)).toBe(mission);
});
