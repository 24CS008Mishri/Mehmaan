'use client';

import { useEffect, useRef, useState } from 'react';

type RecognitionResult = ArrayLike<{ transcript: string }> & { isFinal: boolean };
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

const errors: Record<string, string> = {
  'not-allowed': 'Microphone permission was denied. Allow access in your browser settings or type your request.',
  'service-not-allowed': 'The browser blocked speech recognition. You can type your request.',
  'audio-capture': 'No microphone was detected. Check your microphone or type your request.',
  'no-speech': 'No speech was detected. Try again or type your request.',
};

export function useVoice(locale: string, onFinal: (transcript: string) => void) {
  const current = useRef<Recognition | null>(null);
  const callback = useRef(onFinal);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [final, setFinal] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { callback.current = onFinal; }, [onFinal]);

  useEffect(() => () => {
    const session = current.current;
    current.current = null;
    session?.abort();
  }, []);

  function start() {
    if (current.current) return;
    setError('');
    setFinal('');
    setInterim('');
    const browser = window as Window & {
      SpeechRecognition?: new () => Recognition;
      webkitSpeechRecognition?: new () => Recognition;
    };
    const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError('Speech recognition is unsupported in this browser. You can type your request.');
      return;
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    const session = new SpeechRecognition();
    session.lang = locale;
    session.interimResults = true;
    session.continuous = false;
    current.current = session;
    let finalTranscript = '';
    session.onresult = ({ results }) => {
      if (current.current !== session) return;
      let partial = '';
      finalTranscript = '';
      for (const result of Array.from(results)) {
        const transcript = result[0]?.transcript.trim();
        if (!transcript) continue;
        if (result.isFinal) finalTranscript += ` ${transcript}`;
        else partial += ` ${transcript}`;
      }
      setFinal(finalTranscript.trim());
      setInterim(partial.trim());
    };
    session.onerror = ({ error: reason }) => {
      if (current.current !== session || reason === 'aborted') return;
      setError(errors[reason] ?? 'Speech recognition failed. Try again or type your request.');
    };
    session.onend = () => {
      if (current.current !== session) return;
      current.current = null;
      setListening(false);
      setInterim('');
      if (finalTranscript.trim()) callback.current(finalTranscript.trim());
    };
    try {
      session.start();
      setListening(true);
    } catch (cause) {
      current.current = null;
      setError(cause instanceof DOMException && cause.name === 'NotAllowedError'
        ? errors['not-allowed'] : 'The microphone could not start. You can type your request.');
    }
  }

  return { listening, interim, final, error, start, stop: () => current.current?.stop() };
}
