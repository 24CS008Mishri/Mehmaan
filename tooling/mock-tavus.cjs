/* eslint-disable @typescript-eslint/no-require-imports -- Test-only Node preload. */
const { appendFileSync } = require('node:fs');
const send = globalThis.fetch;
globalThis.fetch = function mockTavus(input, init) {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input.href);
  if (url.hostname !== 'tavusapi.com') return send(input, init);
  const key = new Headers(init?.headers).get('x-api-key');
  const role = key === 'mock-guest' ? 'guest' : key === 'mock-staff' ? 'staff' : '';
  if (!role) throw new Error('Live browser test requires sentinel keys');
  if (url.pathname === `/v2/pals/mock-${role}`) return Promise.resolve(Response.json({ pipeline_mode: 'echo' }));
  if (url.pathname === '/v2/conversations') return Promise.resolve(Response.json({
    conversation_id: `mock-${role}`, conversation_url: `https://mock.daily.co/${role}`, meeting_token: 'fixture',
  }));
  if (url.pathname === `/v2/conversations/mock-${role}/send-app-message`) {
    appendFileSync(process.env.MEHMAAN_MOCK_ECHO_LOG, JSON.stringify({ role, text: JSON.parse(init.body).properties.text }) + '\n');
    return Promise.resolve(Response.json({}));
  }
  if (url.pathname === `/v2/conversations/mock-${role}/end`) return Promise.resolve(Response.json({}));
  throw new Error('Unexpected mock video request');
};
