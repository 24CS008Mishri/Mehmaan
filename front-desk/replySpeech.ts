import type { AgentResult } from '../lib/voice/agent';
import { naturalAssistantSpeech } from '../lib/voice/spoken-names';

type ReplyLanguage = AgentResult['replyLang'];

export const replyLocales: Record<ReplyLanguage, string> = {
  english: 'en-IN',
  hindi: 'hi-IN',
  gujarati: 'gu-IN',
  hinglish: 'hi-IN',
};

export function matchingVoice(voices: readonly SpeechSynthesisVoice[], lang: ReplyLanguage, localeOverride?: string) {
  const locale = (localeOverride ?? replyLocales[lang]).toLowerCase();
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

export function speak(text: string, lang: ReplyLanguage, onError?: () => void, onEnd?: () => void, localeOverride?: string) {
  if (typeof window === 'undefined' || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    onError?.();
    onEnd?.();
    return;
  }
  const synthesis = window.speechSynthesis;
  try {
    stopBrowserSpeech();
    const voice = matchingVoice(synthesis.getVoices(), lang, localeOverride);
    if (!voice) { onError?.(); onEnd?.(); return; }
    const utterance = new SpeechSynthesisUtterance(naturalAssistantSpeech(text));
    utterance.lang = localeOverride ?? replyLocales[lang];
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
