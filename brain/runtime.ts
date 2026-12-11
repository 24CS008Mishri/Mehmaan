import { Pool, type PoolClient } from 'pg';
import { coreConfiguration } from '../lib/database-config';
import { digest, sessionForRequest, SESSION_COOKIE } from '../lib/pal/access';
import { inDemo, withDatabase } from '../lib/pal/database';
import { hotelAccess } from '../lib/pal/hotel-mode';
import { withScopedCoreTransaction } from './scoped-transaction';

let runtime: Pool | undefined;

export async function withAuthorizedCoreRequest<T>(
  request: Request,
  work: (client: PoolClient) => Promise<T>,
) {
  if (!coreConfiguration(process.env).enabled) throw new Error('CORE is disabled.');
  const token = request.headers.get('cookie')?.match(
    new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`, 'u'),
  )?.[1];
  if (!token) throw new Error('An authorized PAL session is required.');
  const key = digest(token);
  const hotel = hotelAccess();
  const lookup = () => withDatabase(doc => sessionForRequest(doc, key, request), false);
  const session = hotel ? await lookup() : await inDemo(key, lookup);
  // Guest access requires stay/subject-specific policies beyond hotel-level RLS.
  if (!session || session.actor.role !== 'staff') throw new Error('CORE staff access is required.');
  const connectionString = process.env.MEHMAAN_CORE_DATABASE_URL?.trim();
  if (!connectionString || connectionString === process.env.PAL_DATABASE_URL?.trim() ||
      connectionString === process.env.PAL_DATABASE_DIRECT_URL?.trim()) {
    throw new Error('Separate CORE runtime credentials are required.');
  }
  let url: URL;
  try { url = new URL(connectionString); } catch { throw new Error('Invalid CORE runtime credentials.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.username !== 'mehmaan_core_runtime' || !url.hostname || !url.password ||
      (url.hostname.endsWith('.neon.tech') && url.searchParams.get('sslmode') !== 'verify-full') ||
      [...url.searchParams.keys()].some(name => /^(host|hostaddr|port|user|dbname|database|connectionstring)$/i.test(name))) {
    throw new Error('Invalid CORE runtime credentials.');
  }
  if (!runtime) {
    runtime = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5000 });
    runtime.on('error', () => console.error('CORE PostgreSQL lost an idle connection.'));
  }
  return withScopedCoreTransaction(runtime, hotel ? { kind: 'hotel', id: 'hotel' } : { kind: 'demo', id: key }, work);
}
