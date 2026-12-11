import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import nextEnv from '@next/env';
import { DatabaseConfigError, verifyDevelopmentTarget } from '../lib/database-config.ts';

const host = process.argv[2];
const built = process.argv.includes('--built');
nextEnv.loadEnvConfig(process.cwd(), !built, { info() {}, error() {} });
const python = process.env.CORE_PYTHON || (process.platform === 'win32'
  ? '.mehmaan/core-python/Scripts/python.exe' : '.mehmaan/core-python/bin/python');
const children = [];
let stopping = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
}

try {
  verifyDevelopmentTarget(process.env, host);
  if (process.env.VERCEL_ENV === 'production') throw new DatabaseConfigError('Use a local development shell.');
  if (!existsSync(python) && !process.env.CORE_PYTHON) throw new DatabaseConfigError('Create the CORE Python environment first.');
  const env = { ...process.env, MEHMAAN_CORE_ENABLED: 'true', MEHMAAN_CORE_DEV_HOST: host,
    MEHMAAN_CORE_SERVICE_TOKEN: randomBytes(32).toString('hex'), MEHMAAN_CORE_SERVICE_URL: 'http://127.0.0.1:8051',
    MEHMAAN_SIMULATION: '', NEXT_TELEMETRY_DISABLED: '1', OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' };
  for (const [command, args] of [
    [python, ['-m', 'uvicorn', 'brain.main:app', '--host', '127.0.0.1', '--port', '8051', '--no-access-log']],
    [python, ['-m', 'brain.worker']],
    [python, ['-m', 'brain.learning.worker']],
    [process.execPath, ['node_modules/next/dist/bin/next', ...(built ? ['start'] : ['dev', '--webpack']),
      '-H', '127.0.0.1', '-p', '3000']],
  ]) {
    const child = spawn(command, args, { env, stdio: 'inherit', windowsHide: true });
    children.push(child);
    child.once('error', () => stop(1));
    child.once('exit', code => stop(code ?? 1));
  }
  process.on('SIGINT', () => stop());
  process.on('SIGTERM', () => stop());
} catch (error) {
  console.error(error instanceof DatabaseConfigError ? error.message : 'CORE launcher could not start.');
  stop(1);
}
