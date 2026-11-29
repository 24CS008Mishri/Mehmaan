'use client';

import { useEffect, useRef, useState } from 'react';

type Capture = {
  controller: AbortController; recorder?: MediaRecorder; stream?: MediaStream; timer?: number;
  finish: boolean; recovered: Blob[];
};

export default function ManualSarvamInput({ locale, disabled, onSubmit, onListening }: {
  locale: string; disabled: boolean; onSubmit: (text: string) => void; onListening: (active: boolean) => void;
}) {
  const current = useRef<Capture | undefined>(undefined);
  const segments = useRef<Blob[]>([]);
  const latest = useRef(onSubmit);
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'paused' | 'transcribing'>('idle');
  const [note, setNote] = useState('');
  const [text, setText] = useState('');
  const [hasAudio, setHasAudio] = useState(false);
  const draft = useRef('');
  useEffect(() => { latest.current = onSubmit; }, [onSubmit]);
  useEffect(() => { onListening(phase === 'recording'); }, [phase, onListening]);
  useEffect(() => () => onListening(false), [onListening]);
  useEffect(() => () => {
    const capture = current.current;
    current.current = undefined;
    if (capture) release(capture, true);
  }, []);

  function cancel() {
    const capture = current.current;
    current.current = undefined;
    if (capture) release(capture, true);
    segments.current = [];
    setHasAudio(false);
    draft.current = '';
    setText('');
    setNote('');
    setPhase('idle');
  }

  async function transcribe(capture: Capture) {
    if (!segments.current.length) {
      current.current = undefined;
      setPhase('paused');
      setNote('No audio was captured. Continue speaking or type your instruction.');
      return;
    }
    setPhase('transcribing');
    setNote('');
    try {
      const parts: string[] = [];
      for (const audio of segments.current) {
        const form = new FormData();
        const type = audio.type;
        form.set('file', audio, `instruction.${type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'}`);
        form.set('locale', locale);
        const response = await fetch('/api/stt', {
          method: 'POST', body: form, signal: AbortSignal.any([capture.controller.signal, AbortSignal.timeout(10_000)]),
        });
        const value = await response.json();
        if (!response.ok || typeof value.transcript !== 'string' || !value.transcript.trim()) throw new Error('No transcript');
        parts.push(value.transcript.trim());
        // Retain available text if a later interrupted segment cannot be transcribed.
        if (current.current === capture) { draft.current = parts.join(' '); setText(draft.current); }
      }
      if (current.current !== capture) return;
      const transcript = parts.join(' ');
      cancel();
      latest.current(transcript);
    } catch {
      if (current.current !== capture) return;
      current.current = undefined;
      setNote('Sarvam could not finish transcription. Retry the recording or edit and send the available text.');
      setPhase('paused');
    }
  }

  async function start() {
    if (current.current) return;
    const capture: Capture = { controller: new AbortController(), finish: false, recovered: [] };
    current.current = capture;
    setPhase('starting');
    setNote('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      capture.stream = stream;
      if (current.current !== capture) { release(capture, true); return; }
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
        .find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 32_000 });
      capture.recorder = recorder;
      recorder.ondataavailable = ({ data }) => { if (data.size) capture.recovered.push(data); };
      recorder.onstop = () => {
        release(capture, false);
        if (current.current !== capture) return;
        const audio = new Blob(capture.recovered, { type: recorder.mimeType || capture.recovered[0]?.type || 'audio/webm' });
        if (audio.size) { segments.current.push(audio); setHasAudio(true); }
        if (capture.finish) { void transcribe(capture); return; }
        current.current = undefined;
        setPhase('paused');
        setNote('The microphone stopped. The recording is saved in this draft.');
      };
      recorder.onerror = () => {
        if (current.current === capture && !capture.finish && recorder.state === 'recording') recorder.stop();
      };
      recorder.start(1000);
      capture.timer = window.setTimeout(() => {
        if (current.current === capture && recorder.state === 'recording') recorder.stop();
      }, 90_000);
      setPhase('recording');
    } catch {
      if (current.current !== capture) return;
      release(capture, true);
      current.current = undefined;
      setPhase('paused');
      setNote('The microphone could not start. Continue speaking or type your instruction.');
    }
  }

  function done() {
    if (phase === 'recording') {
      const capture = current.current;
      if (!capture || capture.finish || capture.recorder?.state !== 'recording') return;
      capture.finish = true;
      setPhase('transcribing');
      capture.recorder.stop();
    } else if (phase === 'paused' && segments.current.length && !current.current) {
      const capture: Capture = { controller: new AbortController(), finish: true, recovered: [] };
      current.current = capture;
      void transcribe(capture);
    }
  }

  return <>
    <div className="folio-choices">
      {phase === 'idle' && <button type="button" className="btn folio-primary" disabled={disabled} onClick={() => void start()}>Speak</button>}
      {phase === 'recording' && <button type="button" className="btn folio-primary" onClick={done}>Done speaking</button>}
      {phase === 'paused' && <>
        <button type="button" className="btn folio-primary" disabled={disabled} onClick={() => void start()}>Continue speaking</button>
        {hasAudio && <button type="button" className="btn folio-secondary" onClick={done}>Use this recording</button>}
      </>}
      {phase !== 'idle' && <button type="button" className="btn folio-secondary" onClick={cancel}>Cancel recording</button>}
    </div>
    <p role="status">{phase === 'recording' ? 'Microphone active. Sarvam shows the transcript after you finish.' :
      phase === 'starting' ? 'Connecting microphone…' : phase === 'transcribing' ? 'Microphone inactive. Transcribing recording…' : note}</p>
    <form className="field" onSubmit={(event) => {
      event.preventDefault();
      if (!draft.current.trim() || disabled || phase === 'starting' || phase === 'recording' || phase === 'transcribing') return;
      const value = draft.current.trim();
      cancel();
      onSubmit(value);
    }}>
      <label htmlFor="stock-sarvam-text">Type or edit your instruction</label>
      <textarea className="input" id="stock-sarvam-text" value={text} maxLength={500}
        disabled={phase === 'transcribing' || phase === 'recording' || phase === 'starting'}
        onChange={(event) => { draft.current = event.target.value; setText(event.target.value); }} />
      <button className="btn folio-secondary" type="submit" disabled={!text.trim() || disabled || phase === 'recording' ||
        phase === 'starting' || phase === 'transcribing'}>Send</button>
    </form>
  </>;
}

function release(capture: Capture, abort: boolean) {
  window.clearTimeout(capture.timer);
  if (abort) {
    capture.controller.abort();
    if (capture.recorder?.state === 'recording') capture.recorder.stop();
  }
  capture.stream?.getTracks().forEach((track) => track.stop());
}
