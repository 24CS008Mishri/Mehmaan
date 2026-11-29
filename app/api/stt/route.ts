import { isVoiceLocale, keyNotSet, sarvamKey, sarvamRequest, SarvamHttpError } from '../../../lib/voice/sarvam-server';

function speechError(stage: string, status: number, details?: { bytes: number; format: string; upstream?: number }) {
  return Response.json({ error: status === 400 ? 'invalid_input' : 'sarvam_unavailable', stage, ...details }, { status });
}

async function audioFormat(file: File) {
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const ascii = new TextDecoder().decode(header);
  if (header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3) return 'webm';
  if (ascii.slice(4, 8) === 'ftyp') return 'mp4';
  if (ascii.startsWith('OggS')) return 'ogg';
  if (ascii.startsWith('RIFF') && ascii.slice(8) === 'WAVE') return 'wav';
  return /^(?:audio|video)\/(webm|mp4|ogg|wav|mpeg)(?:;|$)/iu.exec(file.type)?.[1]?.toLowerCase();
}

export async function POST(request: Request) {
  const key = sarvamKey();
  if (!key) return keyNotSet();
  const input = await request.formData().catch(() => null);
  const file = input?.get('file');
  const locale = input?.get('locale');
  if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024 ||
      (locale != null && locale !== 'unknown' && !isVoiceLocale(locale))) return speechError('recording upload', 400);

  const format = await audioFormat(file);
  if (!format) return speechError('recording format', 400, { bytes: file.size, format: 'unrecognized' });
  const form = new FormData();
  form.set('file', new File([file], `voice.${format === 'mp4' ? 'm4a' : format === 'mpeg' ? 'mp3' : format}`, {
    type: `audio/${format}`,
  }));
  form.set('model', 'saaras:v4');
  form.set('mode', 'codemix');
  form.set('language_code', locale ?? 'unknown');
  try {
    const result = await sarvamRequest('/speech-to-text', key, form, request.signal);
    if (typeof result.transcript !== 'string' || !result.transcript.trim()) {
      return speechError('empty transcript', 502, { bytes: file.size, format });
    }
    return Response.json({ transcript: result.transcript.trim(), language: result.language_code ?? null,
      ...(typeof result.language_probability === 'number' && { confidence: result.language_probability }) });
  } catch (error) {
    return speechError(error instanceof SarvamHttpError ? 'provider response' : 'provider connection', 502, {
      bytes: file.size, format, ...(error instanceof SarvamHttpError && { upstream: error.status }),
    });
  }
}
