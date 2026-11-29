'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { AgentResult } from '../lib/voice/agent';
import { replyLocales, speak, stopBrowserSpeech } from './replySpeech';

type SpeechReply = Pick<AgentResult, 'reply' | 'replyLang'>;

export function useSarvamPlayback() {
  const active = useRef<{ cancel: () => void } | null>(null);
  const stop = useCallback(() => {
    active.current?.cancel();
    active.current = null;
    stopBrowserSpeech();
  }, []);
  useEffect(() => stop, [stop]);

  function play({ reply, replyLang }: SpeechReply, useSarvam: boolean, onBrowserFallback: () => void, onError: () => void) {
    stop();
    if (!useSarvam) {
      speak(reply, replyLang, onError);
      return;
    }
    const controller = new AbortController();
    let audio: HTMLAudioElement | undefined;
    let url: string | undefined;
    function release() {
      audio?.pause();
      if (url) URL.revokeObjectURL(url);
      url = undefined;
    }
    function fallback() {
      if (controller.signal.aborted) return;
      controller.abort();
      release();
      active.current = null;
      onBrowserFallback();
      speak(reply, replyLang, onError);
    }
    active.current = {
      cancel() {
        controller.abort();
        release();
      },
    };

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
        audio.addEventListener('ended', () => {
          if (controller.signal.aborted) return;
          active.current = null;
          release();
        }, { once: true });
        audio.addEventListener('error', fallback, { once: true });
        await audio.play();
      } catch {
        fallback();
      }
    })();
  }
  return { play, stop };
}
