import { afterEach, expect, test, vi } from 'vitest';
import { GET as status } from '../../app/api/status/route';
import { POST as stt } from '../../app/api/stt/route';
import { POST as tts } from '../../app/api/tts/route';
import { POST as understand } from '../../app/api/understand/route';
import { POST as inventoryUnderstand } from '../../app/api/inventory-understand/route';
import { parseRequest } from './parse';

const json = (body: object) => new Request('http://localhost/', {
  method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
});
const speech = '1002 mein do chai bhej do';

function mockUpstream(body: object) {
  vi.stubEnv('SARVAM_API_KEY', 'mock-server-key');
  const fetcher = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async () => Response.json(body));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('all routes return the keyless response before any upstream call', async () => {
  vi.stubEnv('SARVAM_API_KEY', ' ');
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const replies = await Promise.all([status(), stt(json({})), tts(json({})), understand(json({}))]);
  for (const reply of replies) {
    expect(reply.status).toBe(200);
    expect(await reply.json()).toEqual({ error: 'key_not_set' });
  }
  expect(fetcher).not.toHaveBeenCalled();
});

test('status exposes only availability and STT forwards multipart audio in codemix mode', async () => {
  const fetcher = mockUpstream({ transcript: speech, language_code: 'hi-IN' });
  expect(await status().json()).toEqual({ sarvam: true });
  const form = new FormData();
  form.set('file', new File(['audio'], 'request.webm', { type: 'audio/webm' }));
  form.set('locale', 'hi-IN');
  const response = await stt(new Request('http://localhost/', { method: 'POST', body: form }));
  expect(await response.json()).toEqual({ transcript: speech, language: 'hi-IN' });
  const [[url, options]] = fetcher.mock.calls;
  expect(url).toBe('https://api.sarvam.ai/speech-to-text');
  expect(new Headers(options.headers).get('api-subscription-key')).toBe('mock-server-key');
  expect(Object.fromEntries(options.body as FormData)).toMatchObject({
    model: 'saaras:v4', mode: 'codemix', language_code: 'hi-IN', file: expect.any(File),
  });
});

test('STT forwards actual WebM format and exposes only a sanitized provider failure', async () => {
  const fetcher = mockUpstream({});
  fetcher.mockResolvedValueOnce(Response.json({ error: 'private provider diagnostics' }, { status: 422 }));
  const form = new FormData();
  form.set('file', new File([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], 'mislabeled.m4a', { type: 'audio/mp4' }));
  form.set('locale', 'unknown');
  const response = await stt(new Request('http://localhost/', { method: 'POST', body: form }));
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: 'sarvam_unavailable', stage: 'provider response', bytes: 4, format: 'webm', upstream: 422 });
  const file = (fetcher.mock.calls[0][1].body as FormData).get('file') as File;
  expect(file.name).toBe('voice.webm');
  expect(file.type).toBe('audio/webm');
});

test('TTS requests the current Bulbul model and returns decoded audio', async () => {
  const fetcher = mockUpstream({ audios: [Buffer.from([1, 2, 3]).toString('base64')] });
  const response = await tts(json({ text: 'Hello', locale: 'en-IN' }));
  expect(response.headers.get('content-type')).toBe('audio/mpeg');
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
  const [[url, options]] = fetcher.mock.calls;
  expect(url).toBe('https://api.sarvam.ai/text-to-speech');
  expect(JSON.parse(String(options.body))).toMatchObject({
    text: 'Hello', language_code: 'en-IN', model: 'bulbul:v4-flash', output_audio_codec: 'mp3',
  });
});

test.each([
  ['Hey, I’m VAANI. How can I help you?', 'Hey, I’m Vaani. How can I help you?'],
  ['Hi, I’m MAYA. What can I help you with?', 'Hi, I’m Maya. What can I help you with?'],
  ['Choose UPI for MAYA tea.', 'Choose UPI for MAYA tea.'],
])('TTS applies name pronunciation at the provider boundary', async (caption, text) => {
  const fetcher = mockUpstream({ audios: [Buffer.from([1, 2, 3]).toString('base64')] });
  expect((await tts(json({ text: caption, locale: 'en-IN' }))).status).toBe(200);
  expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({ text });
});

test.each([
  ['બે પાણીની બોટલ', 'gu-IN', false, 'pooja_gu_customer'],
  ['दो पानी की बोतलें', 'hi-IN', false, 'aparna_hi_customer'],
  ['आपका order तैयार है', 'hi-IN', true, 'simran_enhi_customer'],
])('Bulbul selects the matching persona for %s', async (text, locale, mixed, speaker) => {
  const fetcher = mockUpstream({ audios: [Buffer.from([1, 2, 3]).toString('base64')] });
  const response = await tts(json({ text, locale, mixed }));
  expect(response.headers.get('content-type')).toBe('audio/mpeg');
  expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({ text, language_code: locale, speaker });
});

test.each([['en-IN', 'ishita'], ['hi-IN', 'priya'], ['gu-IN', 'priya']])('MAYA’s audio uses a female Bulbul voice for %s', async (locale, speaker) => {
  const fetcher = mockUpstream({ audios: [Buffer.from([1, 2, 3]).toString('base64')] });
  expect((await tts(json({ text: 'MAYA', locale, role: 'staff' }))).status).toBe(200);
  expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({ language_code: locale, model: 'bulbul:v3', speaker });
});

test('understanding sends the transcript and catalog and accepts strict JSON', async () => {
  const parsed = { ...parseRequest(speech), confidence: 0.9 };
  const fetcher = mockUpstream({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(parsed) } }] });
  const response = await understand(json({ text: speech }));
  expect(response.headers.get('x-mehmaan-understanding')).toBe('sarvam');
  expect(await response.json()).toEqual(parsed);
  const [[url, options]] = fetcher.mock.calls;
  expect(url).toBe('https://api.sarvam.ai/v1/chat/completions');
  const body = JSON.parse(String(options.body));
  expect(body).toMatchObject({ model: 'sarvam-105b', response_format: { type: 'json_schema', json_schema: { strict: true } } });
  expect(body.messages[1].role).toBe('user');
  expect(JSON.parse(body.messages[1].content)).toMatchObject({
    transcript: speech, catalog: expect.arrayContaining([expect.objectContaining({ id: 'water-bottle' })]),
  });
});

test('cloud understanding accepts a catalog item created in the browser', async () => {
  const catalog = [{ id: 'masala-chaas', englishName: 'Masala chaas', unit: 'bottle', aliases: ['masala buttermilk'] }];
  const text = 'Send 3 bottles of masala buttermilk to room 1002';
  const parsed = parseRequest(text, catalog);
  const fetcher = mockUpstream({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(parsed) } }] });
  const response = await understand(json({ text, catalog }));
  expect(response.headers.get('x-mehmaan-understanding')).toBe('sarvam');
  expect(await response.json()).toMatchObject({ items: [{ id: 'masala-chaas', qty: 3 }] });
  const body = JSON.parse(String(fetcher.mock.calls[0][1].body));
  expect(body.response_format.json_schema.schema.properties.items.items.properties.id.enum).toEqual(['masala-chaas']);
});

test('inventory understanding returns a strict proposal and rejects malformed numeric fields', async () => {
  const catalog = [{ id: 'coffee', englishName: 'Coffee', unit: 'cup', aliases: [] }];
  const text = 'Could you put another half dozen coffee on the shelf?';
  const meaning = { action: 'receive', itemId: 'coffee', name: 'Coffee', quantity: 6, pricePaise: null, reason: null };
  const fetcher = mockUpstream({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(meaning) } }] });
  const response = await inventoryUnderstand(json({ text, catalog }));
  expect(await response.json()).toEqual(meaning);
  const forwarded = JSON.parse(String(fetcher.mock.calls[0][1].body));
  expect(forwarded.response_format.json_schema).toMatchObject({ name: 'stock_instruction', strict: true });
  mockUpstream({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...meaning, quantity: -1 }) } }] });
  const invalid = await inventoryUnderstand(json({ text, catalog }));
  expect(invalid.status).toBe(502);
});

test.each([
  { items: [] },
  { items: [{ id: 'pizza', qty: 1 }] },
  { items: [{ id: 'chai', qty: '-1' }] },
  { room: '1204' },
  { room: '2013' },
  { confidence: 2 },
  { extra: true },
])('falls back to the local parse for invalid model fields %j', async (changes) => {
  const parsed = { ...parseRequest(speech), ...changes };
  mockUpstream({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(parsed) } }] });
  const response = await understand(json({ text: speech }));
  expect(response.headers.get('x-mehmaan-understanding')).toBe('local');
  expect(await response.json()).toEqual(parseRequest(speech));
});

test('falls back on an upstream timeout', async () => {
  vi.stubEnv('SARVAM_API_KEY', 'mock-server-key');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Timed out', 'TimeoutError')));
  const response = await understand(json({ text: speech }));
  expect(await response.json()).toEqual(parseRequest(speech));
  expect(response.headers.get('x-mehmaan-understanding')).toBe('local');
});
