import { authorizeDashboard } from '../../../../lib/intelligence/auth';
import { coreService } from '../../../../lib/intelligence/client';
import { activityStream } from '../../../../lib/intelligence/stream';
import { memoryHttp } from '../../../../lib/intelligence/memory/http';

const routes = { health: 'ready', summary: 'summary', activity: 'activity', experiences: 'experiences', overview: 'overview',
  lab: 'lab', governance: 'governance', 'operations/models': 'operations/models', simulations: 'simulations' } as const;
const writes = new Set(['lab/jobs', 'lab/cancel', 'lab/models', 'lab/predict', 'governance', 'simulations']);
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request, { params }: { params: Promise<{ endpoint: string[] }> }) {
  const path = (await params).endpoint.join('/');
  if (path === 'memory') return memoryHttp(request, 'teaching');
  try {
    const auth = await authorizeDashboard(request);
    if (auth.status !== 200) return Response.json({ error: 'CORE unavailable for this session.' }, { status: auth.status, headers });
    if (path === 'operations/models' && auth.scope.kind !== 'hotel') return Response.json({ error: 'Hotel scope required.' }, { status: 403, headers });
    if (path === 'activity/stream') return activityStream(request, auth.scope);
    if (!Object.hasOwn(routes, path)) return Response.json({ error: 'Route unavailable.' }, { status: 404, headers });
    const query = new URL(request.url).searchParams;
    const selected = new URLSearchParams();
    if (path === 'activity' && /^\d{1,18}$/.test(query.get('after') || '')) selected.set('after', query.get('after')!);
    if (path === 'experiences' && /^[0-9a-f-]{36}$/i.test(query.get('id') || '')) selected.set('id', query.get('id')!);
    if (path === 'simulations' && query.has('id')) {
      const id = query.get('id')!;
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(id))
        return Response.json({ error: 'Invalid scenario run ID.' }, { status: 400, headers });
      selected.set('id', id);
    }
    const response = await coreService('/' + routes[path as keyof typeof routes] + '?' + selected, auth.scope, request.signal);
    if (!response.ok) return Response.json({ error: 'CORE query unavailable.' }, { status: response.status === 404 ? 404 : 503, headers });
    return Response.json(await response.json(), { headers });
  } catch {
    return Response.json({ error: 'CORE service unavailable.' }, { status: 503, headers });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ endpoint: string[] }> }) {
  const path = (await params).endpoint.join('/');
  if (path === 'memory') return memoryHttp(request, 'teaching');
  if (!writes.has(path)) return Response.json({ error: 'Route unavailable.' }, { status: 404, headers });
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  const scheme = new URL(request.url).protocol;
  if (!host || origin !== scheme + '//' + host || request.headers.get('sec-fetch-site') === 'cross-site' ||
      !request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: 'Invalid training request.' }, { status: 403, headers });
  }
  try {
    const auth = await authorizeDashboard(request);
    if (auth.status !== 200) return Response.json({ error: 'CORE unavailable for this session.' }, { status: auth.status, headers });
    const body = await request.text();
    if (body.length > 8192) return Response.json({ error: 'Training request is too large.' }, { status: 413, headers });
    const response = await coreService('/' + path, auth.scope, request.signal, { actor: auth.actor, body });
    const result = await response.json();
    return Response.json(response.ok ? result : {
      error: typeof result.detail === 'string' ? result.detail : 'Training request could not be processed.',
    }, { status: response.status, headers });
  } catch {
    return Response.json({ error: 'CORE training service unavailable.' }, { status: 503, headers });
  }
}
