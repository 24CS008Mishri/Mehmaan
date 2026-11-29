import { afterEach, expect, test, vi } from 'vitest';
import { POST } from '../../app/api/escalation-translation/route';

const request = () => new Request('http://localhost/api/escalation-translation', {
  method: 'POST',
  body: JSON.stringify({ text: 'એસી ખરાબ છે', language: 'gujarati' }),
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('does not contact Sarvam without a key', async () => {
  vi.stubEnv('SARVAM_API_KEY', '');
  const upstream = vi.fn();
  vi.stubGlobal('fetch', upstream);
  expect((await POST(request())).status).toBe(503);
  expect(upstream).not.toHaveBeenCalled();
});

test('uses the configured server key and returns the English translation', async () => {
  vi.stubEnv('SARVAM_API_KEY', 'test-key');
  const upstream = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async () =>
    Response.json({ translated_text: 'The AC is broken.' }),
  );
  vi.stubGlobal('fetch', upstream);
  const response = await POST(request());
  expect(await response.json()).toEqual({ translation: 'The AC is broken.' });
  const [[url, options]] = upstream.mock.calls;
  expect(url).toBe('https://api.sarvam.ai/translate');
  expect(new Headers(options.headers).get('api-subscription-key')).toBe('test-key');
  expect(JSON.parse(String(options.body))).toMatchObject({
    input: 'એસી ખરાબ છે', source_language_code: 'gu-IN', target_language_code: 'en-IN',
  });
});
