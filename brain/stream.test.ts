import { expect, it, vi } from 'vitest';
import { activityStream } from '../lib/intelligence/stream';
import { coreService } from '../lib/intelligence/client';

vi.mock('../lib/intelligence/client', () => ({ coreService: vi.fn() }));
vi.mock('../lib/intelligence/auth', () => ({ authorizeDashboard: vi.fn() }));

const scope = { kind: 'demo', id: 'a'.repeat(64) };

it('sends the retry interval even when the service is offline', async () => {
  vi.mocked(coreService).mockRejectedValueOnce(new Error('offline'));
  const reply = activityStream(new Request('http://localhost/api/core/activity/stream'), scope);
  expect(await reply.text()).toBe('retry: 1800\n\n');
});

it('prioritizes the acknowledged reconnect cursor over the query cursor', async () => {
  vi.mocked(coreService).mockResolvedValueOnce(Response.json([{ cursor: '11', id: 'event' }]));
  const reply = activityStream(new Request('http://localhost/api/core/activity/stream?after=4', {
    headers: { 'Last-Event-ID': '10' },
  }), scope);
  const reader = reply.body!.getReader();
  await reader.read();
  const row = await reader.read();
  expect(new TextDecoder().decode(row.value)).toContain('id: 11\ndata:');
  expect(coreService).toHaveBeenLastCalledWith('/activity?after=10', scope, expect.any(AbortSignal));
  await reader.cancel();
});
