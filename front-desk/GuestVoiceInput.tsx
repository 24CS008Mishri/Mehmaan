'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useVoice } from './useGuestVoice';
import SarvamVoiceInput from './SarvamVoiceInput';

export type VoiceInputMode = 'wispr' | 'browser' | 'sarvam';
export const voiceModeLabels: Record<VoiceInputMode, string> = { wispr: 'Wispr Flow', browser: 'Browser mic', sarvam: 'Sarvam' };
const MAX_LENGTH = 500;

function WisprInput({ disabled, onSubmit }: { disabled: boolean; onSubmit: (text: string) => void }) {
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
    if (disabled || composing || !draft.trim()) return;
    const timeout = window.setTimeout(() => {
      if (currentText.current === draft) submitOnIdle();
    }, 1000);
    return () => window.clearTimeout(timeout);
  }, [composing, disabled, draft]);

  return (
    <form className="field" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <label htmlFor="wispr-request">Speak with Wispr Flow: press your hotkey and talk</label>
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
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composingNow.current) return;
          event.preventDefault();
          submit();
        }}
      />
      <button type="submit" className="btn btn-secondary" disabled={disabled || !draft.trim()}>Send</button>
    </form>
  );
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

export default function GuestVoiceInput({ locale, mode, onModeChange, sarvamConfigured, sarvamStatusError, disabled, onSubmit, onListening }: {
  locale: string;
  mode: VoiceInputMode;
  onModeChange: (mode: VoiceInputMode) => void;
  sarvamConfigured: boolean;
  sarvamStatusError: boolean;
  disabled: boolean;
  onSubmit: (text: string) => void;
  onListening: (listening: boolean) => void;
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
    {mode === 'wispr' && <WisprInput disabled={disabled} onSubmit={onSubmit} />}
    {mode === 'browser' && <>
      {fallbackNotice && <p role="status">Sarvam couldn’t transcribe the recording. Try again with Browser mic or type your request.</p>}
      <BrowserInput key={locale} locale={locale} disabled={disabled} onSubmit={onSubmit} onListening={onListening} />
    </>}
    {mode === 'sarvam' && sarvamConfigured && <SarvamVoiceInput key={locale} locale={locale} disabled={disabled}
      onSubmit={onSubmit} onListening={onListening} onFallback={() => {
        setFallbackNotice(true);
        onModeChange('browser');
      }} />}
  </>;
}
