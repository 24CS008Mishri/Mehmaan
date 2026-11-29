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
