import { isVoiceLocale, keyNotSet, sarvamError, sarvamKey, sarvamRequest } from '../../../lib/voice/sarvam-server';

export async function POST(request: Request) {
  const key = sarvamKey();
  if (!key) return keyNotSet();
  const input = await request.formData().catch(() => null);
  const file = input?.get('file');
  const locale = input?.get('locale');
  if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024 ||
      (locale != null && !isVoiceLocale(locale))) return sarvamError('invalid_input');

  const form = new FormData();
  form.set('file', file);
  form.set('model', 'saaras:v4');
  form.set('mode', 'codemix');
  form.set('language_code', locale ?? 'unknown');
  try {
    const result = await sarvamRequest('/speech-to-text', key, form, request.signal);
    if (typeof result.transcript !== 'string' || !result.transcript.trim()) return sarvamError('sarvam_unavailable');
    return Response.json({ transcript: result.transcript.trim(), language: result.language_code ?? null });
  } catch {
    return sarvamError('sarvam_unavailable');
  }
}
