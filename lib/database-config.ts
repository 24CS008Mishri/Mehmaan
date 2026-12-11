import { resolve } from 'node:path';

type Environment = Record<string, string | undefined>;
type DatabaseVariable = 'PAL_DATABASE_URL' | 'PAL_DATABASE_DIRECT_URL';

export class DatabaseConfigError extends Error {}

export function postgresUrl(env: Environment, key: DatabaseVariable): URL | undefined {
  const value = env[key]?.trim();
  if (!value) return;
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname ||
        url.hash || [...url.searchParams.keys()].some(name => /^(host|hostaddr|port|database|dbname|connectionstring)$/i.test(name))) {
      throw new Error();
    }
    return url;
  } catch {
    throw new DatabaseConfigError(`${key} must be a PostgreSQL URL with a host and no connection target overrides.`);
  }
}

export function sqlitePath(env: Environment) {
  return resolve(env.PAL_DB_PATH || '.mehmaan/pal.sqlite');
}

export function applicationDatabase(env: Environment) {
  const postgres = postgresUrl(env, 'PAL_DATABASE_URL');
  if (postgres) return { kind: 'postgres' as const, connection: env.PAL_DATABASE_URL!.trim() };
  if (env.VERCEL) throw new DatabaseConfigError('PAL_DATABASE_URL is required for serverless deployment.');
  return { kind: 'sqlite' as const };
}

export function coreConfiguration(env: Environment) {
  const flag = env.MEHMAAN_CORE_ENABLED?.trim() || 'false';
  if (flag !== 'true' && flag !== 'false') {
    throw new DatabaseConfigError('MEHMAAN_CORE_ENABLED must be true or false.');
  }
  if (flag === 'true' && applicationDatabase(env).kind !== 'postgres') {
    throw new DatabaseConfigError('MEHMAAN_CORE_ENABLED requires PAL_DATABASE_URL.');
  }
  return {
    enabled: flag === 'true',
    artifactRoot: resolve(env.MEHMAAN_ARTIFACT_ROOT?.trim() || 'brain/artifacts'),
  };
}

export function verifyDevelopmentTarget(env: Environment, hostname: string | undefined) {
  const direct = postgresUrl(env, 'PAL_DATABASE_DIRECT_URL');
  const pooled = postgresUrl(env, 'PAL_DATABASE_URL');
  const expected = hostname?.trim().toLowerCase();
  if (!expected || !/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(expected) ||
      expected.split('.')[0].endsWith('-pooler')) {
    throw new DatabaseConfigError('Provide the direct development hostname from the Neon Console.');
  }
  const [endpoint, ...domain] = expected.split('.');
  const expectedPooler = [endpoint + '-pooler', ...domain].join('.');
  if (direct?.hostname !== expected || pooled?.hostname !== expectedPooler ||
      direct.pathname !== '/neondb' || pooled.pathname !== '/neondb' ||
      [direct.port, pooled.port].some(port => port && port !== '5432')) {
    throw new DatabaseConfigError('The configured PostgreSQL URLs do not match the verified development endpoint and neondb.');
  }
  return { direct, pooled, database: 'neondb' };
}
