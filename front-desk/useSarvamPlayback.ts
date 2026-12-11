'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { AgentResult } from '../lib/voice/agent';
import { replyLocales, speak, stopBrowserSpeech } from './replySpeech';

type SpeechReply = Pick<AgentResult, 'reply' | 'replyLang'>;

export function useSarvamPlayback() {
  const active = useRef<{ cancel: () => void } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const stop = useCallback(() => {
    const previous = active.current;
    active.current = null;
    previous?.cancel();
    stopBrowserSpeech();
    setPlaying(false);
    setPreparing(false);
  }, []);
  useLayoutEffect(() => stop, [stop]);

  function play({ reply, replyLang, locale, role }: SpeechReply & { locale?: string; role?: 'guest' | 'staff' }, useSarvam: boolean,
    onBrowserFallback: () => void, onError: () => void, onFinish?: () => void, onAudible?: () => void) {
    stop();
    const controller = new AbortController();
    let audio: HTMLAudioElement | undefined;
    let url: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const maxPlayback = Math.max(10_000, Math.min(90_000, reply.length * 135));
    function release() {
      clearTimeout(timer);
      audio?.pause();
      if (url) URL.revokeObjectURL(url);
      url = undefined;
    }
    let usingBrowser = false;
    const playback = { cancel() { controller.abort(); release(); } };
    function finish() {
      if (active.current !== playback) return;
      active.current = null;
      playback.cancel();
      setPlaying(false);
      setPreparing(false);
      onFinish?.();
    }
    function playInBrowser() {
      if (active.current !== playback || usingBrowser) return;
      usingBrowser = true;
      release();
      if (useSarvam) onBrowserFallback();
      setPreparing(false);
      setPlaying(true);
      timer = setTimeout(() => {
        if (active.current !== playback) return;
        onError();
        finish();
        stopBrowserSpeech();
      }, maxPlayback);
      speak(reply, replyLang, () => { if (active.current === playback) onError(); }, finish, locale);
    }
    active.current = playback;
    if (!useSarvam) { playInBrowser(); return; }
    setPreparing(true);
    const requestedAt = performance.now();

    void (async () => {
      try {
        const response = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: reply, locale: locale ?? replyLocales[replyLang], mixed: replyLang === 'hinglish', role }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) throw new Error('Audio unavailable');
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        if (!blob.size) throw new Error('Audio unavailable');
        if (onAudible) performance.measure('mehmaan:tts-ready', { start: requestedAt });
        url = URL.createObjectURL(blob);
        audio = new Audio(url);
        audio.addEventListener('ended', () => { if (!usingBrowser) finish(); }, { once: true });
        audio.addEventListener('error', playInBrowser, { once: true });
        timer = setTimeout(playInBrowser, 5000);
        await audio.play();
        if (active.current === playback && !usingBrowser) {
          clearTimeout(timer);
          timer = setTimeout(playInBrowser, maxPlayback);
          setPreparing(false);
          setPlaying(true);
          onAudible?.();
        }
      } catch {
        playInBrowser();
      }
    })();
  }
  return { play, stop, playing, preparing };
}
