'use client';

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import TalkMic from './TalkMic';
import { browserRecognition, manualRecognition } from './manual-recognition';
import { endOfTurnDelay, type TurnCaptureOptions, type VoiceEvidence } from './turn-end';

type Capture = {
  controller: AbortController; recorder?: MediaRecorder; stream?: MediaStream; timer?: number;
  finish: boolean; recovered: Blob[]; stopMeter?: () => void; stopCaptions?: () => void; finalizeCaptions?: () => void;
  lastVoice?: number; submittedAt?: number; finalCaption?: string; mode?: VoiceEvidence['mode'];
};

export default function ManualSarvamInput({ locale, recognitionLocale = locale, assistant = 'Mehmaan', disabled, onSubmit, onListening, centerpiece,
  speaking, onBeforeStart, onFallback, onCaption, onTranscriptionFailure, onDeviceFailure, handsFree, autoStart, awaitingConfirmation }: {
  locale: string; recognitionLocale?: string; disabled: boolean; onSubmit: (text: string, evidence?: VoiceEvidence) => void; onListening: (active: boolean) => void;
  assistant?: string; centerpiece?: boolean; speaking?: boolean; onBeforeStart?: (automatic?: boolean) => false | void; onFallback?: () => void;
  onCaption?: (text: string) => void;
  onTranscriptionFailure?: (diagnostic: string) => void;
  onDeviceFailure?: () => void;
} & TurnCaptureOptions) {
  const current = useRef<Capture | undefined>(undefined);
  const segments = useRef<Blob[]>([]);
  const submittedMode = useRef<VoiceEvidence['mode']>(undefined);
  const latest = useRef(onSubmit);
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'paused' | 'transcribing'>('idle');
  const [note, setNote] = useState('');
  const [text, setText] = useState('');
  const [hasAudio, setHasAudio] = useState(false);
  const draft = useRef('');
  const caption = useRef('');
  const meter = useRef<HTMLButtonElement>(null);
  useEffect(() => { latest.current = onSubmit; }, [onSubmit]);
  useEffect(() => { onListening(phase === 'recording' || phase === 'starting' || phase === 'transcribing'); }, [phase, onListening]);
  useEffect(() => () => onListening(false), [onListening]);
  useLayoutEffect(() => () => {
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
    caption.current = '';
    onCaption?.('');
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
      let language: unknown;
      let confidence: number | undefined;
      for (const audio of segments.current) {
        const form = new FormData();
        const type = audio.type;
        form.set('file', audio, `instruction.${type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'}`);
        form.set('locale', locale);
        const response = await fetch('/api/stt', {
          method: 'POST', body: form, signal: AbortSignal.any([capture.controller.signal, AbortSignal.timeout(10_000)]),
        });
        const value = await response.json();
        if (!response.ok || typeof value.transcript !== 'string' || !value.transcript.trim()) {
          const stages = ['recording upload', 'recording format', 'empty transcript', 'provider response', 'provider connection'];
          const stage = stages.includes(value.stage) ? value.stage : 'transcription';
          const status = Number.isInteger(value.upstream) && value.upstream >= 400 && value.upstream < 600
            ? ` · provider HTTP ${value.upstream}` : '';
          throw new Error(`${stage} · ${audio.size} bytes${status}`);
        }
        language = value.language ?? language;
        if (typeof value.confidence === 'number') confidence = value.confidence;
        parts.push(value.transcript.trim());
        // Retain available text if a later interrupted segment cannot be transcribed.
        if (current.current === capture) { draft.current = parts.join(' '); setText(draft.current); }
      }
      if (current.current !== capture) return;
      const transcript = parts.join(' ');
      cancel();
      latest.current(transcript, { mode: capture.mode, language, confidence, alternative: capture.finalCaption,
        speechEndedAt: capture.lastVoice, submittedAt: capture.submittedAt });
    } catch (error) {
      if (current.current !== capture) return;
      const fallback = capture.finalCaption?.trim();
      current.current = undefined;
      capture.stopCaptions?.();
      if (!draft.current.trim() && (fallback || caption.current)) {
        draft.current = fallback || caption.current;
        setText(caption.current);
      }
      const diagnostic = error instanceof Error && / bytes/u.test(error.message) ? ` (${error.message})` : '';
      const notice = `Sarvam could not finish transcription${diagnostic}.`;
      setNote(`${notice} Retry the recording or edit and send the available text.`);
      setPhase('paused');
      if (handsFree) onTranscriptionFailure?.(notice);
    }
  }

  async function start(automatic = false) {
    if (current.current) return;
    if (onBeforeStart?.(automatic) === false) return;
    const capture: Capture = { controller: new AbortController(), finish: false, recovered: [] };
    current.current = capture;
    setPhase('starting');
    setNote('');
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('unsupported');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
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
      const track = stream.getAudioTracks()[0];
      if (track && onCaption) {
        const previous = caption.current;
        let previewing = true;
        const captions = manualRecognition({
          create: browserRecognition, locale: recognitionLocale, track, submit: () => undefined,
          change: ({ phase: captionPhase, final, interim }) => {
            if (!previewing || current.current !== capture) return;
            if (captionPhase === 'idle' && capture.finish) return;
            const next = [previous, final, interim].filter(Boolean).join(' ').slice(0, 500);
            if (next && next !== caption.current) capture.lastVoice = performance.now();
            caption.current = next;
            capture.finalCaption = final;
            onCaption(caption.current);
          },
        });
        capture.stopCaptions = () => { previewing = false; captions.cancel(); };
        capture.finalizeCaptions = captions.done;
        captions.start();
      }
      if (centerpiece) {
        try { capture.stopMeter = micMeter(stream, meter.current, (volume, now) => {
          if (current.current !== capture || capture.finish) return;
          if (volume >= 0.024) capture.lastVoice = now;
          else if (handsFree && capture.lastVoice !== undefined &&
            now - capture.lastVoice >= endOfTurnDelay(caption.current, Boolean(capture.finalCaption && caption.current.endsWith(capture.finalCaption)), Boolean(awaitingConfirmation))) {
            finishRecording(capture, 'automatic');
          }
        }); }
        catch { /* Metering is optional when the browser's audio context is unavailable. */ }
      }
      capture.timer = window.setTimeout(() => {
        if (current.current === capture && recorder.state === 'recording') recorder.stop();
      }, 29_000);
      setPhase('recording');
    } catch (error) {
      if (current.current !== capture) return;
      release(capture, true);
      current.current = undefined;
      setPhase('paused');
      const name = error instanceof Error || error instanceof DOMException ? error.name : '';
      setNote(name === 'NotAllowedError' || name === 'SecurityError'
        ? 'Microphone access was denied. Allow it in the browser site settings, or use Wispr Flow or typed input.'
        : name === 'NotFoundError' ? 'No microphone was found. Connect a microphone, or use Wispr Flow or typed input.' :
          name === 'NotReadableError' ? 'The microphone is unavailable. Close other apps using it, or use Wispr Flow or typed input.' :
            'Recording could not start. Try browser recognition if available, Wispr Flow, or typed input.');
      onDeviceFailure?.();
    }
  }

  function done() {
    if (phase === 'recording') {
      const capture = current.current;
      if (!capture || capture.finish || capture.recorder?.state !== 'recording') return;
      finishRecording(capture, 'manual');
    } else if (phase === 'paused' && segments.current.length && !current.current) {
      const capture: Capture = { controller: new AbortController(), finish: true, recovered: [], mode: submittedMode.current };
      current.current = capture;
      void transcribe(capture);
    }
  }
  function finishRecording(capture: Capture, mode: VoiceEvidence['mode']) {
    if (capture.finish || capture.recorder?.state !== 'recording') return;
    capture.finish = true;
    capture.mode = mode;
    submittedMode.current = mode;
    capture.submittedAt = performance.now();
    capture.finalizeCaptions?.();
    setPhase('transcribing');
    capture.recorder.stop();
  }
  const resume = useEffectEvent(() => { if (!disabled && (phase === 'idle' || phase === 'paused')) void start(true); });
  useEffect(() => {
    if (!autoStart) return;
    const timer = window.setTimeout(() => resume(), 0);
    return () => window.clearTimeout(timer);
  }, [autoStart]);

  return <>
    {centerpiece ? <>
      <TalkMic meter={meter} phase={phase === 'recording' ? 'recording' :
        phase === 'transcribing' || phase === 'starting' || disabled ? 'processing' : speaking ? 'speaking' : 'ready'}
        label={phase === 'recording' ? 'Done speaking' : phase === 'paused' ? 'Continue speaking' :
          phase === 'transcribing' || disabled ? 'Processing…' : phase === 'starting' ? 'Connecting…' : 'Tap to speak'}
        status={phase === 'recording' ? 'Listening · pause whenever you need to' : phase === 'transcribing' || disabled ? `${assistant} is processing` :
          phase === 'starting' ? 'Waiting for microphone access' : speaking ? `${assistant} is speaking` : 'Speak in your own language'}
        disabled={phase === 'starting' || phase === 'transcribing' || disabled}
        onClick={() => phase === 'recording' ? done() : void start()} />
      {phase !== 'idle' && <div className="talk-alternatives">
        {phase === 'paused' && hasAudio && <button type="button" onClick={done}>Retry transcription</button>}
        <button type="button" onClick={cancel}>Cancel recording</button>
        {phase === 'paused' && onFallback && <button type="button" onClick={() => { cancel(); onFallback(); }}>Try browser microphone</button>}
      </div>}
      {note && <p className="talk-hint" role="status">{note}</p>}
    </> : <><div className="folio-choices">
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
    </>}
    {(!centerpiece || text) && <form className="field" onSubmit={(event) => {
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
    </form>}
  </>;
}

function release(capture: Capture, abort: boolean) {
  window.clearTimeout(capture.timer);
  capture.stopMeter?.();
  capture.stopMeter = undefined;
  if (abort || !capture.finish) {
    capture.stopCaptions?.();
    capture.stopCaptions = undefined;
  }
  if (abort) {
    capture.controller.abort();
    if (capture.recorder?.state === 'recording') capture.recorder.stop();
  }
  capture.stream?.getTracks().forEach((track) => track.stop());
}

function micMeter(stream: MediaStream, button: HTMLButtonElement | null, sample: (volume: number, now: number) => void) {
  if (!window.AudioContext) return;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const context = new AudioContext();
  const input = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 256;
  input.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let frame = 0;
  function draw() {
    analyser.getFloatTimeDomainData(samples);
    const rms = Math.sqrt(samples.reduce((total, sample) => total + sample * sample, 0) / samples.length);
    frame = requestAnimationFrame(draw);
    if (!reducedMotion) button?.style.setProperty('--mic-volume', String(Math.min(1, rms * 5)));
    sample(rms, performance.now());
  }
  void context.resume().catch(() => undefined);
  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    button?.style.removeProperty('--mic-volume');
    input.disconnect();
    void context.close().catch(() => undefined);
  };
}
