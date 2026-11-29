'use client';

import { useEffect, useRef, useState } from 'react';

const RECORDING_LIMIT_MS = 25_000;
type RecordingSession = { cancel: () => void; stop?: () => void };

export default function SarvamVoiceInput({ locale, disabled, onSubmit, onListening, onFallback }: {
  locale: string;
  disabled: boolean;
  onSubmit: (text: string) => void;
  onListening: (listening: boolean) => void;
  onFallback: () => void;
}) {
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [transcript, setTranscript] = useState('');
  const session = useRef<RecordingSession | null>(null);
  const callbacks = useRef({ onSubmit, onFallback });
  useEffect(() => { callbacks.current = { onSubmit, onFallback }; }, [onSubmit, onFallback]);
  useEffect(() => () => session.current?.cancel(), []);
  useEffect(() => { onListening(recording); }, [onListening, recording]);
  useEffect(() => () => onListening(false), [onListening]);

  async function start() {
    if (session.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      callbacks.current.onFallback();
      return;
    }
    const controller = new AbortController();
    let stream: MediaStream | undefined;
    let recorder: MediaRecorder | undefined;
    let timer: number | undefined;
    function release() {
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    }
    function fail() {
      if (controller.signal.aborted) return;
      release();
      controller.abort();
      session.current = null;
      setBusy(false);
      setRecording(false);
      callbacks.current.onFallback();
    }
    const capture: RecordingSession = {
      cancel() {
        controller.abort();
        if (recorder?.state === 'recording') recorder.stop();
        release();
      },
    };
    session.current = capture;
    setTranscript('');
    setBusy(true);

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (controller.signal.aborted) { release(); return; }
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
        .find((type) => MediaRecorder.isTypeSupported(type));
      const activeRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorder = activeRecorder;
      const chunks: Blob[] = [];
      capture.stop = () => { if (activeRecorder.state === 'recording') activeRecorder.stop(); };
      activeRecorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      activeRecorder.onerror = fail;
      activeRecorder.onstop = async () => {
        release();
        if (controller.signal.aborted) return;
        setRecording(false);
        setBusy(true);
        try {
          const type = activeRecorder.mimeType || chunks[0]?.type || 'audio/webm';
          const format = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
          const audio = new Blob(chunks, { type });
          if (!audio.size) throw new Error('No audio recorded');
          const form = new FormData();
          form.set('file', audio, `request.${format}`);
          form.set('locale', locale);
          const response = await fetch('/api/stt', {
            method: 'POST', body: form,
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          });
          const result = await response.json();
          if (controller.signal.aborted) return;
          if (!response.ok || typeof result.transcript !== 'string' || !result.transcript.trim()) throw new Error('No transcript');
          setTranscript(result.transcript);
          session.current = null;
          setBusy(false);
          callbacks.current.onSubmit(result.transcript);
        } catch {
          fail();
        }
      };
      activeRecorder.start();
      timer = window.setTimeout(capture.stop, RECORDING_LIMIT_MS);
      setRecording(true);
      setBusy(false);
    } catch {
      fail();
    }
  }

  return <>
    <button type="button" className="btn btn-primary" disabled={busy || (disabled && !recording)} aria-pressed={recording}
      onClick={recording ? () => session.current?.stop?.() : () => void start()}>
      {recording ? 'Stop recording' : 'Speak with Sarvam'}
    </button>
    {busy && <p role="status">Preparing Sarvam transcript…</p>}
    {transcript && <p aria-live="polite">{transcript}</p>}
  </>;
}
