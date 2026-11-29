'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentResult } from '../lib/voice/agent';
import { replyLocales, speak, stopBrowserSpeech } from './replySpeech';

type SpeechReply = Pick<AgentResult, 'reply' | 'replyLang'>;

export function useSarvamPlayback() {
  const active = useRef<{ cancel: () => void } | null>(null);
  const [playing, setPlaying] = useState(false);
  const stop = useCallback(() => {
    const previous = active.current;
    active.current = null;
    previous?.cancel();
    stopBrowserSpeech();
    setPlaying(false);
  }, []);
  useEffect(() => stop, [stop]);

  function play({ reply, replyLang }: SpeechReply, useSarvam: boolean, onBrowserFallback: () => void, onError: () => void) {
    stop();
    const controller = new AbortController();
    let audio: HTMLAudioElement | undefined;
    let url: string | undefined;
    function release() {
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
    }
    function playInBrowser() {
      if (active.current !== playback || usingBrowser) return;
      usingBrowser = true;
      release();
      if (useSarvam) onBrowserFallback();
      speak(reply, replyLang, onError, finish);
    }
    active.current = playback;
    setPlaying(true);
    if (!useSarvam) { playInBrowser(); return; }

    void (async () => {
      try {
        const response = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: reply, locale: replyLocales[replyLang] }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) throw new Error('Audio unavailable');
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        if (!blob.size) throw new Error('Audio unavailable');
        url = URL.createObjectURL(blob);
        audio = new Audio(url);
        audio.addEventListener('ended', finish, { once: true });
        audio.addEventListener('error', playInBrowser, { once: true });
        await audio.play();
      } catch {
        playInBrowser();
      }
    })();
  }
  return { play, stop, playing };
}
