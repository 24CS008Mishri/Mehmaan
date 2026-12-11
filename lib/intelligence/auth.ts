import { digest, sessionForRequest, SESSION_COOKIE } from '../pal/access';
import { inDemo, withDatabase } from '../pal/database';
import { hotelAccess } from '../pal/hotel-mode';
import { coreEnabled, verifiedCoreDatabase } from './config';

import { coreDemoScope } from './events';

export async function authorizeDashboard(request: Request) {
  if (!coreEnabled()) return { status: 404 as const };
  if (!verifiedCoreDatabase(process.env.PAL_DATABASE_URL || '')) return { status: 503 as const };
  const token = request.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`, 'u'))?.[1];
  if (!token) return { status: 401 as const };
  const key = digest(token);
  const hotel = hotelAccess();
  const lookup = () => withDatabase(doc => sessionForRequest(doc, key, request), false);
  const session = hotel ? await lookup() : await inDemo(key, lookup);
  if (!session) return { status: 401 as const };
  if (session.actor.role !== 'staff') return { status: 403 as const };
  return { status: 200 as const, scope: hotel ? { kind: 'hotel', id: 'hotel' } : { kind: 'demo', id: coreDemoScope(key) },
    actor: digest('core-actor:' + session.actor.id) };
}
