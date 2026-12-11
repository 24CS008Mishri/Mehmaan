import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import nextEnv from '@next/env';
import pg from 'pg';
import { verifyDevelopmentTarget } from '../lib/database-config.ts';

const { Client } = pg;
const { values } = parseArgs({ options: { 'development-host': { type: 'string' }, 'dev-server': { type: 'boolean' } } });
const developmentHost = values['development-host'];

async function availablePort() {
  const socket = createServer();
  socket.listen(Number(process.env.CORE_TEST_PORT || 0), '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  socket.close();
  await once(socket, 'close');
  return port;
}

async function withServer(connection, access, work) {
  const port = await availablePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [
    '--require', './tooling/block-pal-network.cjs', 'node_modules/next/dist/bin/next',
    ...(values['dev-server'] ? ['dev', '--webpack'] : ['start']), '-H', '127.0.0.1', '-p', String(port),
  ], {
    env: {
      ...process.env, PAL_MODE: 'demo', PAL_ACCESS_MODE: access, PAL_DATABASE_URL: connection,
      PAL_DB_PATH: join(process.cwd(), 'package.json', 'disabled.sqlite'),
      MEHMAAN_SIMULATION: '', MEHMAAN_BLOCK_SPEECH_NETWORK: '1',
      RESEND_API_KEY: '', SARVAM_API_KEY: '', GROQ_API_KEY: '', NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  const stopped = once(server, 'close');
  try {
    for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt++) {
      const response = await fetch(base + '/api/status', { signal: AbortSignal.timeout(15000) }).catch(() => undefined);
      if (response && server.exitCode === null) return await work(base + '/api/pal');
      await pause(200);
    }
    throw new Error('Test app could not start. Check the memory, port, and Next.js build.');
  } finally {
    if (server.exitCode === null && server.signalCode === null) server.kill();
    await stopped;
  }
}

async function verifyDevelopment() {
  nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
  verifyDevelopmentTarget(process.env, developmentHost);
  await withServer(process.env.PAL_DATABASE_URL.trim(), 'hotel', async endpoint => {
    const invalidSession = randomBytes(32).toString('base64url');
    const response = await fetch(endpoint, { headers: { cookie: `mehmaan_pal=${invalidSession}` } });
    assert.equal(response.status, 401, 'Expected a successful database lookup for an invalid hotel session.');
    assert.equal((await response.json()).error, 'Sign in to continue.');
    console.log('Verified the application reached Neon PostgreSQL. Hotel session lookup returned 401 with SQLite disabled.');
  });
}

async function verifyRestart() {
  const target = new URL(process.env.CORE_TEST_POSTGRES_URL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || target.search) {
    throw new Error('CORE_TEST_POSTGRES_URL must point to disposable loopback PostgreSQL without URL options.');
  }
  target.pathname = '/postgres';
  const admin = new Client({ connectionString: target.href, connectionTimeoutMillis: 4000 });
  const database = 'mehmaan_restart_' + randomBytes(12).toString('hex');
  let created = false;
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${database}`);
    created = true;
    target.pathname = '/' + database;
    const first = await withServer(target.href, 'demo', async endpoint => {
      const response = await fetch(endpoint);
      assert.equal(response.status, 200);
      const token = response.headers.get('set-cookie')?.split(';')[0];
      assert.match(token ?? '', /^mehmaan_pal=/);
      return { token, actor: (await response.json()).actor };
    });
    await withServer(target.href, 'demo', async endpoint => {
      const resumed = await fetch(endpoint, { headers: { cookie: first.token } });
      assert.equal(resumed.status, 200);
      assert.equal(resumed.headers.get('set-cookie'), null);
      assert.deepEqual((await resumed.json()).actor, first.actor);
      const other = await fetch(endpoint);
      assert.equal(other.status, 200);
      assert.notEqual(other.headers.get('set-cookie')?.split(';')[0], first.token);
      assert.notDeepEqual((await other.json()).actor, first.actor);
    });
    const client = new Client({ connectionString: target.href });
    try {
      await client.connect();
      assert.equal((await client.query('SELECT count(*)::integer AS total FROM mehmaan_demo')).rows[0].total, 2);
    } finally {
      await client.end();
    }
    console.log('Verified PostgreSQL session persistence across two Next.js processes and isolation of a new session.');
  } finally {
    if (created) await admin.query(`DROP DATABASE ${database} WITH (FORCE)`);
    await admin.end().catch(() => {});
  }
}

try {
  if (developmentHost) await verifyDevelopment();
  else await verifyRestart();
} catch (error) {
  const code = /^[A-Z0-9_]{2,40}$/.test(error?.code ?? '') ? error.code : 'UNKNOWN';
  console.error(`PostgreSQL application verification failed (${code}).`);
  if (code === 'ERR_ASSERTION' || /^Test app could not start/.test(error?.message ?? '')) {
    console.error(error.message.split('\n')[0]);
  }
  process.exitCode = 1;
}
