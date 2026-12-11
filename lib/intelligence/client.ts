type Scope = { kind: string; id: string };

export async function coreService(path: string, scope: Scope, signal?: AbortSignal,
  mutation?: { actor: string; body: string; subject?: string; audience?: string }, timeout = 8000) {
  const token = process.env.MEHMAAN_CORE_SERVICE_TOKEN;
  const url = new URL(process.env.MEHMAAN_CORE_SERVICE_URL || 'http://127.0.0.1:8051');
  if (!token || token.length < 32 || url.hostname !== '127.0.0.1' || url.protocol !== 'http:' || url.username || url.password) {
    throw new Error('CORE service endpoint unavailable.');
  }
  return fetch(new URL(path, url), {
    headers: { authorization: 'Bearer ' + token, 'x-core-kind': scope.kind, 'x-core-scope': scope.id,
      ...(mutation && { 'content-type': 'application/json', 'x-core-actor': mutation.actor,
        'x-core-subject': mutation.subject ?? '', 'x-core-audience': mutation.audience ?? '' }) },
    ...(mutation && { method: 'POST', body: mutation.body }),
    cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
  });
}
