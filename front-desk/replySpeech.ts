import type { AgentResult } from '../lib/voice/agent';

type ReplyLanguage = AgentResult['replyLang'];

export const replyLocales: Record<ReplyLanguage, string> = {
  english: 'en-IN',
  hindi: 'hi-IN',
  gujarati: 'gu-IN',
  hinglish: 'hi-IN',
};

export function matchingVoice(voices: readonly SpeechSynthesisVoice[], lang: ReplyLanguage) {
  const locale = replyLocales[lang].toLowerCase();
  const base = locale.split('-')[0];
  const exact = voices.find((voice) => voice.lang.replaceAll('_', '-').toLowerCase() === locale);
  return exact ?? voices.find((voice) => voice.lang.split(/[-_]/u)[0].toLowerCase() === base);
}

export function stopBrowserSpeech() {
  try {
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
  } catch {
    // The reply remains readable if the operating system's speech service is unavailable.
  }
}

export function speak(text: string, lang: ReplyLanguage, onError?: () => void, onEnd?: () => void) {
  if (typeof window === 'undefined' || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    onEnd?.();
    return;
  }
  const synthesis = window.speechSynthesis;
  try {
    stopBrowserSpeech();
    const voice = matchingVoice(synthesis.getVoices(), lang);
    if (!voice) { onEnd?.(); return; }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = replyLocales[lang];
    utterance.voice = voice;
    utterance.onend = () => onEnd?.();
    utterance.onerror = ({ error }) => {
      if (error !== 'canceled' && error !== 'interrupted') onError?.();
      onEnd?.();
    };
    synthesis.speak(utterance);
  } catch {
    onError?.();
    onEnd?.();
  }
}
