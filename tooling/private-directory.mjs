import { execFileSync } from 'node:child_process';
import { chmod, mkdir } from 'node:fs/promises';
import { DatabaseConfigError } from '../lib/database-config.ts';

export async function privateDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    await chmod(path, 0o700);
    return;
  }
  const sid = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }).match(/S-1-[\d-]+/)?.[0];
  if (!sid) throw new DatabaseConfigError('Could not identify the Windows directory owner.');
  execFileSync('icacls.exe', [path, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`], { stdio: 'ignore' });
}
