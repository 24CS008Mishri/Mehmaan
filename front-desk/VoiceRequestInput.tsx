'use client';

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import SarvamVoiceInput from './SarvamVoiceInput';
import { useVoice } from './useGuestVoice';

const subscribe = () => () => {};
const browserMicAvailable = () => 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window;

function VoiceMicButton({ active, disabled, onClick, stream, label }: {
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  stream?: MediaStream | null;
  label?: string;
}) {
  const rings = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = rings.current;
    if (!active || !element || !window.AudioContext ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let disposed = false;
    let frame = 0;
    let ownedStream: MediaStream | undefined;
    let context: AudioContext | undefined;
    const close = () => {
      ownedStream?.getTracks().forEach((track) => track.stop());
      if (context && context.state !== 'closed') void context.close().catch(() => {});
    };

    async function measure() {
      try {
        const audio = stream ?? (stream === undefined
          ? await navigator.mediaDevices?.getUserMedia({ audio: true }) : undefined);
        if (stream === undefined) ownedStream = audio;
        if (disposed) { close(); return; }
        if (!audio) return;
        context = new AudioContext();
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        context.createMediaStreamSource(audio).connect(analyser);
        if (context.state === 'suspended') void context.resume().catch(() => {});
        const samples = new Float32Array(analyser.fftSize);
        let level = 0;
        function update() {
          analyser.getFloatTimeDomainData(samples);
          const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
          const strength = Math.min(1, Math.max(0, (rms - .012) * 13));
          level += (strength - level) * (strength > level ? .35 : .14);
          element?.style.setProperty('--mic-level', level.toFixed(3));
          frame = requestAnimationFrame(update);
        }
        update();
      } catch {
        close();
      }
    }

    void measure();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      element.style.removeProperty('--mic-level');
      close();
    };
  }, [active, stream]);

  return <button type="button" className="voice-mic" aria-pressed={active} disabled={disabled} onClick={onClick}>
    <span className="voice-mic-ring" ref={rings} aria-hidden="true">
      <span className="voice-mic-wave" />
      <span className="voice-mic-wave" />
      <span className="voice-mic-wave" />
      <span className="voice-mic-center">
        <svg width="54" height="60" viewBox="0 0 54 60" aria-hidden="true">
          <rect x="18" y="5" width="18" height="34" rx="9" fill="currentColor" />
          <path d="M9 30v4a18 18 0 0 0 36 0v-4M27 52v6M16 58h22"
            fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      </span>
    </span>
    <strong>{label ?? (active ? 'Done speaking' : 'Tap to speak')}</strong>
  </button>;
}

export default function VoiceRequestInput({ locale, sarvamConfigured, disabled, playingReply, onInterrupt, onSubmit, onListening, children }: {
  locale: string;
  sarvamConfigured: boolean;
  disabled: boolean;
  playingReply: boolean;
  onInterrupt: () => void;
  onSubmit: (text: string) => void;
  onListening: (active: boolean) => void;
  children: ReactNode;
}) {
  const [draft, setDraft] = useState('');
  const [sarvamActive, setSarvamActive] = useState(false);
  const [sarvamFailed, setSarvamFailed] = useState(false);
  const [sarvamCapture, setSarvamCapture] = useState(0);
  const [sessionOpen, setSessionOpen] = useState(false);
  const browserAvailable = useSyncExternalStore(subscribe, browserMicAvailable, () => true);
  const voice = useVoice(locale, onSubmit);
  const useSarvam = sarvamConfigured && !sarvamFailed && (!browserAvailable || Boolean(voice.error));
  const active = voice.listening || sarvamActive;
  const live = sessionOpen && !voice.error && !useSarvam;
  const resumeListening = useEffectEvent(voice.start);
  useEffect(() => {
    if (live && !active && !disabled && !playingReply) resumeListening();
  }, [live, active, disabled, playingReply]);
  useEffect(() => { onListening(active); }, [active, onListening]);
  useEffect(() => () => onListening(false), [onListening]);

  return <div className="voice-request-layout">
    <div className="voice-speech">
      {useSarvam ? <SarvamVoiceInput key={locale + ':' + sarvamCapture} locale={locale} disabled={disabled}
        onSubmit={onSubmit} onListening={setSarvamActive} onFallback={() => setSarvamFailed(true)}
        MicButton={VoiceMicButton} /> :
        <VoiceMicButton active={voice.listening} disabled={disabled && !live && !playingReply}
          label={playingReply ? 'Interrupt reply' : live ? 'End voice session' : 'Tap to speak'}
          onClick={() => {
            if (playingReply) {
              onInterrupt();
            } else if (live) {
              setSessionOpen(false);
              voice.cancel();
              return;
            }
            setSessionOpen(true);
            voice.start();
          }} />}
      <p className="text-muted">Speak in your own language</p>
      <p role="status">{voice.listening
        ? [voice.final, voice.interim].filter(Boolean).join(' ') || 'Listening…'
        : voice.final}</p>
      {sarvamFailed ? <p role="status">Voice transcription didn’t work. Try the mic again or type your request.</p> :
        voice.error && <p role="status">{useSarvam ? 'Try tapping the mic again or type your request.' : voice.error}</p>}
    </div>
    <div className="voice-request-text">
      <form className="field voice-request-form" onSubmit={(event) => {
        event.preventDefault();
        const text = draft.trim();
        if (!text || disabled) return;
        if (voice.listening) voice.cancel();
        if (sarvamActive) {
          setSarvamCapture((capture) => capture + 1);
          setSarvamActive(false);
        }
        if (playingReply) onInterrupt();
        setDraft('');
        onSubmit(text);
      }}>
        <label htmlFor="voice-request">Type your request</label>
        <textarea id="voice-request" className="input" rows={4} maxLength={500} value={draft}
          onChange={(event) => setDraft(event.target.value)} />
        <button type="submit" className="btn btn-secondary" disabled={disabled || !draft.trim()}>Send</button>
      </form>
      {children}
    </div>
  </div>;
}
