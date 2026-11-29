import { isVoiceLocale, keyNotSet, sarvamError, sarvamKey, sarvamRequest } from '../../../lib/voice/sarvam-server';
import { speechVoice } from '../../../lib/voice/languages';
import { naturalAssistantSpeech } from '../../../lib/voice/spoken-names';

export async function POST(request: Request) {
  const key = sarvamKey();
  if (!key) return keyNotSet();
  const body = await request.json().catch(() => null);
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > 2500 || !isVoiceLocale(body?.locale) ||
      (body.mixed === true && body.locale !== 'hi-IN')) return sarvamError('invalid_input');
  const voice = speechVoice(body.mixed === true ? 'hi-IN-x-hinglish' : body.locale, body.role === 'staff' ? 'staff' : 'guest');
  if (!voice) return sarvamError('invalid_input');

  try {
    const result = await sarvamRequest('/text-to-speech', key, {
      text: naturalAssistantSpeech(text), language_code: voice.locale, model: voice.model,
      speaker: voice.speaker, output_audio_codec: 'mp3',
    }, request.signal);
    const audio = result.audios?.[0];
    if (typeof audio !== 'string' || !/^[A-Za-z0-9+/]+=*$/u.test(audio)) return sarvamError('sarvam_unavailable');
    const bytes = new Uint8Array(Buffer.from(audio, 'base64'));
    if (!bytes.length) return sarvamError('sarvam_unavailable');
    return new Response(bytes, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' } });
  } catch {
    return sarvamError('sarvam_unavailable');
  }
}
