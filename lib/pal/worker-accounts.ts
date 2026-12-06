import { z } from 'zod';

const workerId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,39}$/u);
const accounts = z.record(workerId, z.string().regex(/^[a-f0-9]{64}$/u));
export const workerUsername = z.string().trim().toLowerCase().pipe(workerId);

export function workerAccounts(): Map<string, string> {
  try {
    const configured = accounts.parse(JSON.parse(process.env.PAL_WORKER_ACCOUNTS || '{}'));
    return new Map(Object.entries(configured));
  } catch { return new Map(); }
}
