export function coreEnabled(env = process.env) {
  return env.MEHMAAN_CORE_ENABLED === 'true' && env.VERCEL_ENV !== 'production' && !env.MEHMAAN_SIMULATION;
}

export function verifiedCoreDatabase(connection: string, env = process.env) {
  if (!coreEnabled(env) || !env.MEHMAAN_CORE_DEV_HOST) return false;
  let url: URL;
  try { url = new URL(connection); } catch { return false; }
  const host = env.MEHMAAN_CORE_DEV_HOST;
  if (host === '127.0.0.1') return url.hostname === host && /^\/mehmaan_core_(test|phase1)_/.test(url.pathname);
  return /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(host)
    && url.hostname === host.replace('.', '-pooler.') && url.pathname === '/neondb'
    && (!url.port || url.port === '5432');
}
