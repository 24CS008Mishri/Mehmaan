import { z } from 'zod';
import { digest, sessionForRequest, SESSION_COOKIE } from '../../pal/access';
import { inDemo, withDatabase, type Session } from '../../pal/database';
import { hotelAccess } from '../../pal/hotel-mode';
import { verifiedCoreDatabase } from '../config';
import { coreDemoScope } from '../events';
import { coreService } from '../client';
import { stayMemorySubject } from './lifecycle';

export type MemoryScope = {
  scope: { kind: 'demo' | 'hotel'; id: string };
  subject: string;
  audience: 'guest' | 'teaching';
  context?: string;
};

export function guestMemoryScope(session: Session, key: string, hotel: boolean): MemoryScope | undefined {
  if (!verifiedCoreDatabase(process.env.PAL_DATABASE_URL || '') || session.actor.role !== 'guest' || !session.actor.stayId) return;
  return {
    scope: hotel ? { kind: 'hotel', id: 'hotel' } : { kind: 'demo', id: coreDemoScope(key) },
    subject: stayMemorySubject(session.actor.stayId, hotel ? '' : session.actor.id),
    audience: 'guest',
    context: session.memoryContext ?? session.actor.id,
  };
}

export async function authorizeMemory(request: Request, audience: MemoryScope['audience']) {
  if (!verifiedCoreDatabase(process.env.PAL_DATABASE_URL || '')) return { status: 404 as const };
  const token = request.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`, 'u'))?.[1];
  if (!token) return { status: 401 as const };
  const key = digest(token);
  const hotel = hotelAccess();
  const lookup = () => withDatabase(doc => {
    const session = sessionForRequest(doc, key, request);
    if (!session) return { status: 401 as const };
    if (audience === 'guest') {
      const auth = guestMemoryScope(session, key, hotel);
      return auth ? { status: 200 as const, auth, state: doc.state, actor: session.actor.id } : { status: 403 as const };
    }
    if (session.actor.role !== 'staff') return { status: 403 as const };
    const auth: MemoryScope = { scope: { kind: 'demo', id: hotel ? coreDemoScope('sandbox:' + key) : coreDemoScope(key) },
      subject: digest('vaani-sandbox-v1:' + key), audience };
    return { status: 200 as const, auth, state: doc.state, actor: session.actor.id };
  }, false);
  return hotel ? lookup() : inDemo(key, lookup);
}

export async function memoryService(auth: MemoryScope, data: object, signal?: AbortSignal, timeout = 4500, path = 'memory') {
  return coreService('/vaani/' + path, auth.scope, signal, {
    actor: auth.subject, subject: auth.subject, audience: auth.audience, body: JSON.stringify({
      ...data, ...(path === 'memory' && auth.context && { context: auth.context }),
    }),
  }, timeout);
}

export async function optionalMemory<T>(auth: MemoryScope, data: object, schema: z.ZodType<T>, signal?: AbortSignal,
  timeout = 500, path = 'memory'): Promise<T | undefined> {
  try {
    const response = await memoryService(auth, data, signal, timeout, path);
    if (response.ok) return schema.parse(await response.json());
  } catch { /* VAANI can proceed without CORE. */ }
}
