export function sarvamKey() {
  return process.env.SARVAM_API_KEY?.trim();
}

export function keyNotSet() {
  return Response.json({ error: 'key_not_set' }, { headers: { 'Cache-Control': 'no-store' } });
}

export function sarvamError(error: 'invalid_input' | 'sarvam_unavailable') {
  return Response.json({ error }, { status: error === 'invalid_input' ? 400 : 502 });
}

export function isVoiceLocale(value: unknown): value is 'en-IN' | 'hi-IN' | 'gu-IN' {
  return value === 'en-IN' || value === 'hi-IN' || value === 'gu-IN';
}

export async function sarvamRequest(path: string, key: string, body: FormData | object, signal: AbortSignal) {
  const multipart = body instanceof FormData;
  const response = await fetch(`https://api.sarvam.ai${path}`, {
    method: 'POST',
    headers: multipart
      ? { 'api-subscription-key': key }
      : { 'api-subscription-key': key, 'content-type': 'application/json' },
    body: multipart ? body : JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  });
  if (!response.ok) throw new Error('Sarvam request failed');
  return response.json();
}
