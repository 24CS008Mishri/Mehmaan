/* eslint-disable @typescript-eslint/no-require-imports -- Node preloads this before the app starts. */
const http = require('node:http');
const https = require('node:https');
const { syncBuiltinESMExports } = require('node:module');

const attempted = (value, fallback = '') => {
  const source = typeof value === 'string' ? value : value?.url ?? value?.href ?? value?.hostname ?? value?.host ?? fallback;
  if (/(?:tavus(?:api)?\.com|tavus\.io|daily\.co|daily\.video)(?=[:/]|$)/iu.test(source)) {
    process.stderr.write('MEHMAAN_BLOCKED_VIDEO_NETWORK\n');
    throw new Error('Video network is blocked in this test');
  }
  if (process.env.MEHMAAN_BLOCK_SPEECH_NETWORK === '1' &&
      /(?:sarvam\.ai|groq\.com|openrouter\.ai)(?=[:/]|$)/iu.test(source)) {
    process.stderr.write('MEHMAAN_BLOCKED_SPEECH_NETWORK\n');
    throw new Error('Speech provider network is blocked in this test');
  }
};
const fetch = globalThis.fetch;
globalThis.fetch = function guardedFetch(input, ...args) {
  if (String(input) === 'https://api.resend.com/emails') {
    if (process.env.MEHMAAN_MOCK_GUEST_EMAIL !== '1') throw new Error('Email network is blocked in this test');
    const { to, subject, html, attachments } = JSON.parse(args[0].body);
    const attachment = attachments?.[0];
    const signature = Buffer.from(attachment?.content ?? '', 'base64').subarray(0, 8);
    const valid = subject.startsWith('Welcome to Mehmaan') ? attachments?.length === 1 && Boolean(attachment.content_id) &&
      html.includes(`src="cid:${attachment.content_id}"`) && signature.toString('hex') === '89504e470d0a1a0a' :
      subject.startsWith('Thank you for staying at Mehmaan') && !attachments && html.includes('<table') && html.includes('Final balance');
    if (!valid || !to?.every((email) => email.endsWith('@example.com'))) throw new Error('Unexpected test email payload');
    return Promise.resolve(Response.json({ id: 'test-email' }));
  }
  attempted(input);
  return fetch(input, ...args);
};
for (const protocol of [http, https]) {
  for (const name of ['request', 'get']) {
    const original = protocol[name];
    protocol[name] = function guardedRequest(input, ...args) {
      attempted(input);
      attempted(args[0]);
      return original.call(this, input, ...args);
    };
  }
}
syncBuiltinESMExports();
