'use client';

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useVoice } from './useGuestVoice';
import SarvamVoiceInput from './SarvamVoiceInput';
import ManualSarvamInput from './ManualSarvamInput';
import { browserRecognition, emptyCapture, manualRecognition } from './manual-recognition';
import TalkMic from './TalkMic';
import { endOfTurnDelay, type TurnCaptureOptions, type VoiceEvidence } from './turn-end';

export type VoiceInputMode = 'wispr' | 'browser' | 'sarvam';
export const voiceModeLabels: Record<VoiceInputMode, string> = { wispr: 'Wispr Flow', browser: 'Browser mic', sarvam: 'Sarvam' };
const MAX_LENGTH = 500;

function WisprInput({ disabled, onSubmit, manual = false, label = 'Speak with Wispr Flow: press your hotkey and talk' }: {
  disabled: boolean; onSubmit: (text: string) => void; manual?: boolean; label?: string;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const currentText = useRef('');
  const [draft, setDraft] = useState('');
  const [composing, setComposing] = useState(false);
  const composingNow = useRef(false);
  useEffect(() => { textarea.current?.focus({ preventScroll: true }); }, []);

  function submit() {
    const text = currentText.current.trim();
    if (disabled || composingNow.current || !text) return;
    currentText.current = '';
    setDraft('');
    onSubmit(text);
    textarea.current?.focus({ preventScroll: true });
  }

  const submitOnIdle = useEffectEvent(submit);
  useEffect(() => {
    if (manual || disabled || composing || !draft.trim()) return;
    const timeout = window.setTimeout(() => {
      if (currentText.current === draft) submitOnIdle();
    }, 1000);
    return () => window.clearTimeout(timeout);
  }, [composing, disabled, draft, manual]);

  return (
    <form className="field" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <label htmlFor="wispr-request">{label}</label>
      <textarea
        id="wispr-request"
        ref={textarea}
        className="input"
        rows={4}
        maxLength={MAX_LENGTH}
        value={draft}
        onChange={(event) => {
          currentText.current = event.target.value;
          setDraft(event.target.value);
        }}
        onCompositionStart={() => { composingNow.current = true; setComposing(true); }}
        onCompositionEnd={() => { composingNow.current = false; setComposing(false); }}
        onKeyDown={(event) => {
          if (manual || event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composingNow.current) return;
          event.preventDefault();
          submit();
        }}
      />
      <button type="submit" className="btn btn-secondary" disabled={disabled || !draft.trim()}>Send</button>
      {manual && draft && <button type="button" className="btn btn-secondary" onClick={() => {
        currentText.current = '';
        setDraft('');
      }}>Cancel draft</button>}
    </form>
  );
}

export function ManualBrowserInput({ locale, assistant = 'Mehmaan', disabled, onSubmit, onListening, centerpiece, speaking, onBeforeStart, onCaption,
  handsFree, autoStart, awaitingConfirmation }: {
  locale: string; disabled: boolean; onSubmit: (text: string, evidence?: VoiceEvidence) => void; onListening: (value: boolean) => void;
  assistant?: string; centerpiece?: boolean; speaking?: boolean; onBeforeStart?: (automatic?: boolean) => false | void;
  onCaption?: (text: string) => void;
} & TurnCaptureOptions) {
  const [capture, setCapture] = useState(emptyCapture);
  const controller = useRef<ReturnType<typeof manualRecognition> | undefined>(undefined);
  const latest = useRef(onSubmit);
  const submissionMode = useRef<VoiceEvidence['mode']>('manual');
  useEffect(() => { latest.current = onSubmit; }, [onSubmit]);
  useLayoutEffect(() => {
    const controls = manualRecognition({
      locale, change: setCapture, submit: (text) => latest.current(text, { mode: submissionMode.current }),
      create: browserRecognition, preserveUnfinalized: !handsFree,
    });
    controller.current = controls;
    return () => { controller.current = undefined; controls.cancel(); };
  }, [locale, handsFree]);
  useEffect(() => { onListening(capture.phase === 'listening' || capture.phase === 'starting' || capture.phase === 'finishing'); }, [capture.phase, onListening]);
  useEffect(() => () => onListening(false), [onListening]);
  useEffect(() => {
    onCaption?.([capture.final, capture.interim].filter(Boolean).join(' ').slice(0, MAX_LENGTH));
  }, [capture.final, capture.interim, onCaption]);
  const resume = useEffectEvent(() => {
    if (disabled) return;
    if (onBeforeStart?.(true) === false) return;
    controller.current?.start();
  });
  useEffect(() => { if (autoStart) resume(); }, [autoStart]);
  useEffect(() => {
    const words = [capture.final, capture.interim].filter(Boolean).join(' ');
    if (!handsFree || disabled || !words || !['starting', 'listening'].includes(capture.phase)) return;
    const timer = window.setTimeout(() => { submissionMode.current = 'automatic'; controller.current?.done(true); },
      endOfTurnDelay(words, Boolean(capture.final && !capture.interim), Boolean(awaitingConfirmation)));
    return () => window.clearTimeout(timer);
  }, [handsFree, disabled, capture.phase, capture.final, capture.interim, awaitingConfirmation]);

  const active = capture.phase === 'listening' || capture.phase === 'starting';
  return <>
    {centerpiece ? <>
      <TalkMic phase={active ? 'recording' : disabled || capture.phase === 'finishing' ? 'processing' : speaking ? 'speaking' : 'ready'}
        label={active ? 'Done speaking' : disabled || capture.phase === 'finishing' ? 'Processing…' :
          capture.phase === 'paused' ? 'Continue speaking' : 'Tap to speak'}
        status={active ? 'Listening · pause whenever you need to' : disabled || capture.phase === 'finishing' ? `${assistant} is processing` :
          speaking ? `${assistant} is speaking` : 'Speak in your own language'}
        disabled={disabled || capture.phase === 'finishing'} onClick={() => {
          if (active) { submissionMode.current = 'manual'; controller.current?.done(); }
          else if (onBeforeStart?.() !== false) controller.current?.start();
        }} />
      {capture.phase !== 'idle' && <div className="talk-alternatives">
        {capture.phase === 'paused' && (capture.final || capture.interim) &&
          <button type="button" onClick={() => { submissionMode.current = 'manual'; controller.current?.done(); }}>Use this text</button>}
        <button type="button" onClick={() => controller.current?.cancel()}>Cancel recording</button>
      </div>}
    </> : <div className="folio-choices">
      {capture.phase === 'idle' ? <button type="button" className="btn folio-primary" disabled={disabled}
        onClick={() => controller.current?.start()}>Speak</button> : <>
        {capture.phase === 'paused' ? <>
          <button type="button" className="btn folio-primary" disabled={disabled} onClick={() => controller.current?.start()}>Continue speaking</button>
          {(capture.final || capture.interim) && <button type="button" className="btn folio-secondary"
            disabled={disabled} onClick={() => controller.current?.done()}>Use this text</button>}
        </> : <button type="button" className="btn folio-primary" disabled={capture.phase === 'finishing'}
          onClick={() => controller.current?.done()}>Done speaking</button>}
        <button type="button" className="btn folio-secondary" onClick={() => controller.current?.cancel()}>Cancel recording</button>
      </>}
    </div>}
    {capture.phase !== 'idle' && <div className="inventory-preview" aria-label="Live transcript">
      <small role="status">{capture.phase === 'listening' ? 'Microphone active' :
        capture.phase === 'starting' ? 'Connecting microphone…' :
          capture.phase === 'finishing' ? 'Finishing capture…' : 'Microphone inactive'}</small>
      {!onCaption && <p>{capture.final}{capture.interim && <em> {capture.interim}</em>}</p>}
      {capture.error && <p role="status">{capture.error}</p>}
    </div>}
    {!centerpiece && <WisprInput manual label="Type an inventory instruction" disabled={disabled || capture.phase !== 'idle'} onSubmit={onSubmit} />}
  </>;
}

function BrowserInput({ locale, disabled, onSubmit, onListening }: {
  locale: string;
  disabled: boolean;
  onSubmit: (text: string) => void;
  onListening: (listening: boolean) => void;
}) {
  const [draft, setDraft] = useState('');
  const voice = useVoice(locale, onSubmit);
  useEffect(() => { onListening(voice.listening); }, [onListening, voice.listening]);
  useEffect(() => () => onListening(false), [onListening]);

  return <>
    <button type="button" className="btn btn-primary" disabled={disabled}
      aria-pressed={voice.listening} onClick={voice.listening ? voice.stop : voice.start}>
      {voice.listening ? 'Stop listening' : 'Speak your request'}
    </button>
    {(voice.final || voice.interim) && (
      <p aria-live="polite">{voice.final}{voice.interim && <em> {voice.interim}</em>}</p>
    )}
    {voice.error && <div role="status">{voice.error}</div>}
    <form className="field" onSubmit={(event) => {
      event.preventDefault();
      if (!draft.trim() || voice.listening || disabled) return;
      onSubmit(draft);
      setDraft('');
    }}>
      <label htmlFor="browser-request">Type a request</label>
      <div className="ops-toolbar" style={{ marginBottom: 0 }}>
        <input className="input" id="browser-request" value={draft} maxLength={MAX_LENGTH}
          onChange={(event) => setDraft(event.target.value)} style={{ flex: '1 1 240px' }} />
        <button type="submit" className="btn btn-secondary" disabled={disabled || voice.listening || !draft.trim()}>Send</button>
      </div>
    </form>
  </>;
}

export default function GuestVoiceInput({ locale, mode, onModeChange, sarvamConfigured, sarvamStatusError, disabled, onSubmit, onListening, manual = false }: {
  locale: string;
  mode: VoiceInputMode;
  onModeChange: (mode: VoiceInputMode) => void;
  sarvamConfigured: boolean;
  sarvamStatusError: boolean;
  disabled: boolean;
  onSubmit: (text: string) => void;
  onListening: (listening: boolean) => void;
  manual?: boolean;
}) {
  const [fallbackNotice, setFallbackNotice] = useState(false);
  return <>
    <div className="field">
      <label id="input-mode-label">Voice input mode</label>
      <div className="seg" role="radiogroup" aria-labelledby="input-mode-label" style={{ maxWidth: '100%', flexWrap: 'wrap' }}>
        {(['wispr', 'browser'] as const).map((value) => <label className="seg-opt" key={value}>
          <input type="radio" name="voice-mode" checked={mode === value} onChange={() => onModeChange(value)} />
          {voiceModeLabels[value]}
        </label>)}
        <label className={sarvamConfigured ? 'seg-opt' : 'seg-opt text-muted'}
          style={sarvamConfigured ? undefined : { cursor: 'not-allowed' }}>
          <input type="radio" name="voice-mode" disabled={!sarvamConfigured} checked={mode === 'sarvam'}
            onChange={() => { setFallbackNotice(false); onModeChange('sarvam'); }} />
          {sarvamConfigured ? 'Sarvam' : sarvamStatusError ? 'Sarvam (unavailable)' : 'Sarvam (key not set)'}
        </label>
      </div>
    </div>
    {mode === 'wispr' && <WisprInput manual={manual} disabled={disabled} onSubmit={onSubmit} />}
    {mode === 'browser' && <>
      {fallbackNotice && <p role="status">Sarvam couldn’t transcribe the recording. Try again with Browser mic or type your request.</p>}
      {manual ? <ManualBrowserInput key={locale} locale={locale} disabled={disabled} onSubmit={onSubmit} onListening={onListening} /> :
        <BrowserInput key={locale} locale={locale} disabled={disabled} onSubmit={onSubmit} onListening={onListening} />}
    </>}
    {mode === 'sarvam' && sarvamConfigured && (manual
      ? <ManualSarvamInput key={locale} locale={locale} disabled={disabled} onSubmit={onSubmit} onListening={onListening} />
      : <SarvamVoiceInput key={locale} locale={locale} disabled={disabled}
      onSubmit={onSubmit} onListening={onListening} onFallback={() => {
        setFallbackNotice(true);
        onModeChange('browser');
      }} />)}
  </>;
}
