'use client';

import GuestMemory from './intelligence/memory/GuestMemory';

import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { assistantName, liveDiagnosticText, type LiveDiagnostic, type LiveRoom, type Turn, type TurnResult } from '../lib/pal/contracts';
import { useStore } from '../lib/store';
import { ManualBrowserInput } from './GuestVoiceInput';
import ManualSarvamInput from './ManualSarvamInput';
import { useSarvamPlayback } from './useSarvamPlayback';
import { replyLocales } from './replySpeech';
import { chargeForOrder, formatINR } from '../lib/billing';
import TavusVideo from './TavusVideo';
import LiveCall from './LiveCall';
import { isVoiceLocale, languageNames, speechVoice, tavusLanguage, voiceLocales } from '../lib/voice/languages';
import { isPlaybackEcho, type VoiceEvidence } from './turn-end';
import { emergencyGuidance, guestEmergency } from '../lib/pal/guest-emergency';

export default function Pal({ onNavigate, onPayment, onLiveChange, onAssistantAudio, paymentCard, stock = false }: {
  stock?: boolean;
  onNavigate: (tab: string, options?: { reference?: string; room?: string; itemId?: string }) => void;
  onPayment?: (payment: NonNullable<TurnResult['onlinePayment']>) => void;
  onLiveChange?: (active: boolean) => void;
  onAssistantAudio?: (active: boolean) => void;
  paymentCard?: ReactNode;
}) {
  const { actor, live, last, request, startupAuthIssue, state, localDemo, guestMemory } = useStore();
  const worker = actor?.role === 'worker';
  const speechRole = worker ? 'staff' : actor?.role;
  const [output, setOutput] = useState<TurnResult>();
  const [transcript, setTranscript] = useState('');
  const [preview, setPreview] = useState('');
  const [captions, setCaptions] = useState<{ id: string; input?: string; reply: TurnResult }[]>([]);
  const [locale, setLocale] = useState<Turn['locale']>(() => last?.speechLocale ?? 'en-IN');
  const [autoDetect, setAutoDetect] = useState(true);
  const detected = useRef<Turn['locale']>(last?.speechLocale);
  const [handsFree, setHandsFree] = useState(true);
  const [voiceActive, setVoiceActive] = useState(false);
  const [autoStart, setAutoStart] = useState(0);
  const [captureVersion, setCaptureVersion] = useState(0);
  const [englishAudio, setEnglishAudio] = useState(false);
  const activeVoice = useRef(false);
  const welcomeStarted = useRef(false);
  const closingVoice = useRef(false);
  const announcedPayment = useRef<string>(undefined);
  const newConversation = useRef(false);
  const welcomeCapture = useRef(false);
  const interruptedWelcome = useRef(false);
  const welcomeSpeech = useRef('');
  const interruptedPlayback = useRef('');
  const captureConfirmationTarget = useRef<string | null>(null);
  const earlyTurn = useRef<{ input: Omit<Turn, 'turnId' | 'locale'>; evidence?: VoiceEvidence }>(undefined);
  const resumeTimer = useRef<number>(undefined);
  const inflight = useRef<AbortController>(undefined);
  const [draftMode, setDraftMode] = useState<'wispr' | 'typed'>();
  const [draft, setDraft] = useState('');
  const [speechReady, setSpeechReady] = useState<boolean>();
  const [browserMic, setBrowserMic] = useState(false);
  const [listening, setListening] = useState(false);
  const [audioIssue, setAudioIssue] = useState('');
  const [voiceFallback, setVoiceFallback] = useState(false);
  const { play, stop, playing, preparing } = useSarvamPlayback();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [video, setVideo] = useState<LiveRoom>();
  const [connected, setConnected] = useState(false);
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);
  const echoTiming = useRef<VoiceEvidence>(undefined);
  const suppressResume = useRef(false);
  const [cleanup, setCleanup] = useState<'ending' | 'retry'>();
  const [cleanupNotice, setCleanupNotice] = useState('');
  const lock = useRef(false);
  const hasVideo = useRef(false);
  const ending = useRef(false);
  const mounted = useRef(false);
  const [retry, setRetry] = useState<Turn>();
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const microphone = useRef<HTMLElement>(null);
  const draftId = useId();
  const captionChanged = useCallback((text: string) => {
    setPreview(text);
    if (!welcomeCapture.current || !text.trim()) return;
    const heard = text.toLowerCase().trim();
    if (welcomeSpeech.current && (welcomeSpeech.current.startsWith(heard) || isPlaybackEcho(heard, welcomeSpeech.current))) return;
    interruptedWelcome.current = true;
    stop();
  }, [stop]);
  const captureChanged = useCallback((active: boolean) => {
    setListening(active);
  }, []);
  useLayoutEffect(() => {
    onAssistantAudio?.(listening || busy || playing || preparing || remoteSpeaking);
    return () => onAssistantAudio?.(false);
  }, [onAssistantAudio, listening, busy, playing, preparing, remoteSpeaking]);
  const replyLanguage = locale === 'gu-IN' ? 'gujarati' : locale === 'hi-IN' ? 'hindi' :
    locale === 'hi-IN-x-hinglish' ? 'hinglish' : 'english';

  useEffect(() => {
    const checked = new AbortController();
    window.speechSynthesis?.getVoices();
    void fetch('/api/status', { signal: AbortSignal.any([checked.signal, AbortSignal.timeout(5000)]), cache: 'no-store' })
      .then((response) => response.json()).then((status) => {
        if (!checked.signal.aborted) setSpeechReady(status.sarvam === true);
      }).catch(() => { if (!checked.signal.aborted) setSpeechReady(false); });
    return () => checked.abort();
  }, []);
  useEffect(() => { if (draftMode) draftRef.current?.focus({ preventScroll: true }); }, [draftMode]);
  const liveCallActive = Boolean(video);
  useLayoutEffect(() => {
    if (liveCallActive) onLiveChange?.(true);
    return () => { if (liveCallActive) onLiveChange?.(false); };
  }, [liveCallActive, onLiveChange]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeVoice.current = false;
      window.clearTimeout(resumeTimer.current);
      inflight.current?.abort();
      if (hasVideo.current && actor?.id) void request({ op: 'live-end' }, actor.id);
    };
  }, [actor?.id, request]);

  async function endVideo(failure?: LiveDiagnostic) {
    if (ending.current) return;
    ending.current = true;
    if (failure) { setNotice(liveDiagnosticText(failure)); setVoiceFallback(true); }
    setCleanup('ending');
    setCleanupNotice('');
    setVideo(undefined);
    setConnected(false);
    setRemoteSpeaking(false);
    try {
      const reply = await request({ op: 'live-end' }, actor?.id);
      hasVideo.current = !reply.ended;
      setCleanup(reply.ended ? undefined : 'retry');
      if (!reply.ended) setCleanupNotice(reply.diagnostic ? liveDiagnosticText(reply.diagnostic) :
        'Room cleanup could not be confirmed. Retry cleanup before starting another call.');
    } finally { ending.current = false; }
  }

  async function startVideo() {
    if (!live || !tavusLanguage(locale) || lock.current || ending.current || cleanup || listening) return;
    stop();
    window.clearTimeout(resumeTimer.current);
    lock.current = true;
    hasVideo.current = true;
    setBusy(true);
    setNotice('');
    setVoiceFallback(false);
    try {
      const reply = await request({ op: 'live-start', explicit: true, locale });
      if (!mounted.current) return;
      if (reply.room) setVideo(reply.room);
      else if (reply.diagnostic) {
        hasVideo.current = Boolean(reply.cleanupRequired);
        setNotice(liveDiagnosticText(reply.diagnostic));
        setVoiceFallback(true);
        if (reply.cleanupRequired) setCleanup('retry');
      } else {
        await endVideo({ stage: 'app-authorization', message: 'The server did not confirm startup. Reload if it remains unavailable.' });
      }
    } finally { lock.current = false; setBusy(false); }
  }

  useEffect(() => {
    if (!video) return;
    const timeout = window.setTimeout(() => {
      hasVideo.current = false;
      setVideo(undefined);
      setConnected(false);
      setRemoteSpeaking(false);
      setNotice('The live session ended. Continue by text.');
    }, Math.max(0, video.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [video]);

  function resumeListening() {
    if (!activeVoice.current || !mounted.current) return;
    window.clearTimeout(resumeTimer.current);
    resumeTimer.current = window.setTimeout(() => {
      if (activeVoice.current && mounted.current) setAutoStart((previous) => previous + 1);
    }, 220);
  }

  function pauseAutomaticListening() {
    activeVoice.current = false;
    window.clearTimeout(resumeTimer.current);
    setVoiceActive(false);
    setAutoStart(0);
  }

  function endConversation() {
    activeVoice.current = false;
    welcomeCapture.current = false;
    earlyTurn.current = undefined;
    window.clearTimeout(resumeTimer.current);
    inflight.current?.abort();
    inflight.current = undefined;
    lock.current = false;
    stop();
    setVoiceActive(false);
    setListening(false);
    setBusy(false);
    setAutoStart(0);
    setCaptureVersion((previous) => previous + 1);
    setPreview('');
  }

  function finishFarewell() {
    closingVoice.current = false;
    endConversation();
    welcomeStarted.current = false;
    if (hasVideo.current) void endVideo();
  }

  function playReply(reply: TurnResult, evidence?: VoiceEvidence, readyAt?: number, finished = resumeListening, forceAudio = false) {
    if (!forceAudio && (video || ending.current)) return;
    window.clearTimeout(resumeTimer.current);
    const selected = reply.speechLocale ?? locale;
    const fallback = !speechVoice(selected) && englishAudio && reply.englishSpeech;
    const language = fallback ? 'en-IN' : selected;
    const replyLang = language === 'gu-IN' ? 'gujarati' : language === 'hi-IN' ? 'hindi' :
      language === 'hi-IN-x-hinglish' ? 'hinglish' : 'english';
    setAudioIssue('');
    play({ reply: fallback || reply.spoken, replyLang, locale: speechVoice(language)?.locale ?? language, role: speechRole },
      speechReady === true && Boolean(speechVoice(language)), () => undefined, () =>
      setAudioIssue(language === 'gu-IN' ? 'Gujarati audio is unavailable here. You can still read the reply or replay it.' :
        'Audio playback is unavailable. You can still read the reply or replay it.'), finished, () => {
      const speechEnd = evidence?.speechEndedAt;
      if (speechEnd !== undefined) {
        performance.measure('mehmaan:end-of-speech-to-playback', { start: speechEnd });
        if (readyAt !== undefined) performance.measure('mehmaan:synthesis-to-playback', { start: readyAt });
      }
    });
  }

  async function send(input: Omit<Turn, 'turnId' | 'locale'>, original?: Turn, evidence?: VoiceEvidence) {
    if (lock.current) return;
    onAssistantAudio?.(true);
    lock.current = true;
    stop();
    if (video) {
      echoTiming.current = evidence;
    }
    suppressResume.current = false;
    setBusy(true);
    const text = original?.transcript ?? input.transcript;
    const emergency = actor?.role === 'guest' && text && guestEmergency(text);
    const safetyGuidance = emergency ? emergencyGuidance[emergency] : '';
    setNotice(safetyGuidance);
    setAudioIssue('');
    const requestStarted = performance.now();
    if (evidence?.speechEndedAt !== undefined && evidence.submittedAt !== undefined) {
      performance.measure('mehmaan:end-detection', { start: evidence.speechEndedAt, end: evidence.submittedAt });
      performance.measure('mehmaan:final-transcription', { start: evidence.submittedAt, end: requestStarted });
    }
    if (autoDetect && (input.transcript?.length ?? 0) >= 8 && isVoiceLocale(evidence?.language) &&
        (evidence.confidence ?? (detected.current ? 0 : 1)) >= .72) {
      detected.current = evidence.language;
      setLocale(evidence.language);
    }
    const confirmationTarget = actor?.role === 'guest' && input.transcript
      ? input.confirmationTarget === undefined ? (output ?? last)?.pending?.id ?? null : input.confirmationTarget
      : undefined;
    const command = original ?? { ...input, confirmationTarget, locale: autoDetect ?
      detected.current ?? (input.welcome ? last?.speechLocale : undefined) ?? locale : locale,
      ...(isVoiceLocale(evidence?.language) && { inputLocale: evidence.language }), turnId: crypto.randomUUID() };
    const controller = new AbortController();
    inflight.current = controller;
    setRetry(command);
    setPreview('');
    setTranscript(command.transcript ?? '');
    try {
      const reply = await request({ op: 'turn', turn: command, ...(video && { video: true }) }, actor?.id, controller.signal);
      if (!mounted.current || controller.signal.aborted) return;
      if (!reply.result) {
        setNotice(safetyGuidance ? `${safetyGuidance} The app could not verify that an urgent report was saved.` :
          reply.error ?? 'The reply could not be loaded. Retry to check the original instruction.');
        if (!emergency && !welcomeCapture.current) resumeListening();
        return;
      }
      if (emergency) setNotice('');
      setRetry(undefined);
      const result = reply.replayedOrder && (reply.result.speechLocale ?? locale) === 'en-IN'
        ? { ...reply.result, spoken: 'Your order has already been placed successfully.' } : reply.result;
      const readyAt = performance.now();
      if (evidence) performance.measure('mehmaan:pal-response', { start: requestStarted, end: readyAt });
      suppressResume.current = Boolean(result.onlinePayment);
      if (!result.spoken) {
        if (!welcomeCapture.current) resumeListening();
        return;
      }
      if (command.welcome && welcomeCapture.current) welcomeSpeech.current = result.spoken.toLowerCase();
      if (result.endConversation) {
        closingVoice.current = true;
        activeVoice.current = false;
        window.clearTimeout(resumeTimer.current);
      }
      const finished = result.endConversation ? finishFarewell : result.onlinePayment ? () => undefined : resumeListening;
      setOutput(result);
      setCaptions((previous) => previous.some(({ id }) => id === command.turnId) ? previous :
        [...previous, { id: command.turnId, input: command.transcript, reply: result }]);
      if (reply.videoFailed) {
        setNotice('Video disconnected. Your conversation is saved.');
        setVoiceFallback(true);
        await endVideo();
        if (mounted.current && !controller.signal.aborted) playReply(result, evidence, undefined, finished, true);
      } else if (!video) {
        if (command.welcome && welcomeCapture.current) {
          if (!interruptedWelcome.current) playReply(result, undefined, undefined, () => { welcomeCapture.current = false; });
        } else playReply(result, evidence, readyAt, finished);
      }
      if (result.onlinePayment && !result.repeated) onPayment?.(result.onlinePayment);
    } finally {
      if (inflight.current === controller) {
        inflight.current = undefined; lock.current = false; setBusy(false);
        const early = earlyTurn.current;
        earlyTurn.current = undefined;
        if (early) void send(early.input, undefined, early.evidence);
      }
    }
  }

  const answer = output ?? last;
  const onlineAttempt = answer?.onlinePayment?.attemptId;
  const paidAttempt = onlineAttempt && state.billing?.attempts[onlineAttempt]?.status === 'paid' ? onlineAttempt : undefined;
  const acknowledgePayment = useEffectEvent((attemptId: string) => {
    if (lock.current || announcedPayment.current === attemptId) return;
    announcedPayment.current = attemptId;
    void send({ paymentComplete: attemptId });
  });
  useEffect(() => {
    if (paidAttempt && !busy) acknowledgePayment(paidAttempt);
  }, [paidAttempt, busy]);
  const status = answer && ({ reply: '', missing: 'Needs details', pending: 'Awaiting confirmation',
    completed: 'Completed', cancelled: 'Cancelled', failed: 'Action unavailable' })[answer.status];
  const liveNotice = notice || (startupAuthIssue && liveDiagnosticText(startupAuthIssue));
  const isStaff = actor?.role === 'staff';
  const reception = isStaff && !localDemo;
  const assistant = assistantName(actor?.role);
  const title = worker ? assistant : reception ? `${assistant} · Reception` : isStaff ? `${assistant} · Staff Operations` : `${assistant} · Guest Front Desk`;
  const payment = actor?.role === 'guest' && answer?.paymentChoice &&
    chargeForOrder(state.billing, answer.paymentChoice.orderId)?.status === 'choice' ? answer.paymentChoice : undefined;
  const greeting = locale === 'gu-IN' ? (isStaff ? 'નમસ્તે, સ્ટાફ' : 'નમસ્તે!') :
    locale.startsWith('hi-IN') ? (isStaff ? 'नमस्ते, स्टाफ' : 'नमस्ते!') : (isStaff ? 'Hello, team.' : 'Welcome.');
  const inputLocale = speechVoice(locale)?.locale ?? locale;
  const micProps = {
    locale: inputLocale, assistant, centerpiece: true, disabled: busy || speechReady === undefined || (Boolean(video) && (!connected || remoteSpeaking)),
    handsFree, autoStart: voiceActive ? autoStart : undefined, awaitingConfirmation: Boolean(answer?.pending),
    speaking: playing || remoteSpeaking, onListening: captureChanged, onCaption: captionChanged, onBeforeStart: (automatic?: boolean) => {
      if (automatic && (lock.current || playing || preparing || remoteSpeaking)) return false as const;
      window.clearTimeout(resumeTimer.current);
      interruptedPlayback.current = playing || preparing || remoteSpeaking ? answer?.spoken ?? '' : '';
      captureConfirmationTarget.current = answer?.pending?.id ?? null;
      stop();
      setDraftMode(undefined);
      if (handsFree) { activeVoice.current = true; setVoiceActive(true); }
      if (!video && handsFree && !welcomeStarted.current) {
        welcomeStarted.current = true;
        welcomeCapture.current = !answer?.pending && !payment;
        interruptedWelcome.current = false;
        welcomeSpeech.current = '';
        const restart = newConversation.current;
        newConversation.current = false;
        void send({ welcome: true, ...(restart && { newConversation: true }) });
        if (!welcomeCapture.current) return false as const;
      }
      onAssistantAudio?.(true);
    },
    onSubmit: (value: string, evidence?: VoiceEvidence) => {
      const text = value.trim().slice(0, 500);
      if (isPlaybackEcho(text, interruptedPlayback.current)) {
        interruptedPlayback.current = '';
        setPreview('');
        resumeListening();
        return;
      }
      const confidence = evidence?.confidence;
      const input = { transcript: text, alternativeTranscript: evidence?.alternative?.trim().slice(0, 500) || undefined,
        confirmationTarget: captureConfirmationTarget.current,
        voiceMode: evidence?.mode,
        voiceConfidence: confidence !== undefined && confidence >= 0 && confidence <= 1 ? confidence : undefined };
      if (welcomeCapture.current) {
        welcomeCapture.current = false;
        if (text && (welcomeSpeech.current.startsWith(text.toLowerCase()) || isPlaybackEcho(text, welcomeSpeech.current))) { resumeListening(); return; }
        if (lock.current && text) { earlyTurn.current = { input, evidence }; return; }
      }
      if (text) void send(input, undefined, evidence);
    },
  };
  const voiceInput = speechReady && !browserMic ? <ManualSarvamInput key={captureVersion} {...micProps}
    locale={autoDetect ? 'unknown' : inputLocale} recognitionLocale={inputLocale} onFallback={() => setBrowserMic(true)}
    onDeviceFailure={pauseAutomaticListening}
    onTranscriptionFailure={(diagnostic) => {
      pauseAutomaticListening();
      setNotice(`${diagnostic} Retry transcription, review the draft, or use Wispr Flow or typed input.`);
    }} /> : <ManualBrowserInput key={captureVersion} {...micProps} />;
  function callAction(input: Omit<Turn, 'turnId' | 'locale'>) {
    if (lock.current || remoteSpeaking) return;
    setCaptureVersion((previous) => previous + 1);
    setPreview('');
    void send(input);
  }

  if (video && !stock) {
    const summary = answer?.actionSummary;
    const receipt = answer?.receipts[0];
    let card: ReactNode;
    if (paymentCard) card = paymentCard;
    else if (answer?.pending) card = <>
      <h2>{summary?.title ?? 'Review action'}</h2>
      {summary?.fields.length ? <dl>{summary.fields.map(({ label, value }, index) => <div key={label + index}>
        <dt>{label}</dt><dd>{value}</dd>
      </div>)}</dl> : <p>{answer.detail ?? answer.pending.description}</p>}
      <div className="folio-choices">
        <button disabled={busy || remoteSpeaking} onClick={() => callAction({ confirm: answer.pending!.id })}>Confirm</button>
        <button disabled={busy || remoteSpeaking} onClick={() => callAction({ cancel: true })}>Cancel</button>
      </div>
    </>;
    else if (payment) card = <>
      <h2>Choose how to pay</h2>
      {receipt && <p>{receipt.detail}</p>}
      <div className="folio-choices">
        <button disabled={busy || remoteSpeaking} onClick={() => callAction({ payment: { orderId: payment.orderId, method: 'online' } })}>
          Pay {formatINR(payment.amountPaise)} online
        </button>
        <button disabled={busy || remoteSpeaking} onClick={() => callAction({ payment: { orderId: payment.orderId, method: 'room' } })}>Add to room bill</button>
        {payment.cash && <button disabled={busy || remoteSpeaking} onClick={() => callAction({ payment: { orderId: payment.orderId, method: 'cash' } })}>Cash at reception</button>}
      </div>
    </>;
    else if (answer && (summary || receipt || answer.status === 'missing' || answer.status === 'failed' || answer.status === 'cancelled')) card = <>
      <h2>{summary?.title ?? receipt?.title ?? (answer.status === 'missing' ? 'One more detail' : status)}</h2>
      {summary?.fields.length ? <dl>{summary.fields.map(({ label, value }, index) => <div key={label + index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        : <p>{receipt?.detail ?? answer.detail ?? answer.spoken}</p>}
      {answer.link && <button onClick={() => onNavigate(answer.link!.tab, answer.link)}>{answer.link.label}</button>}
    </>;
    if (liveNotice) card = <>{card}<p role="status">{liveNotice}</p>{retry &&
      <button onClick={() => void send({}, retry)}>Retry previous turn</button>}</>;
    return <LiveCall assistant={isStaff ? 'MAYA' : 'VAANI'} stageRef={microphone} connected={connected} busy={busy} listening={listening}
      speaking={remoteSpeaking} transcript={transcript} interim={preview} speech={!busy ? answer : undefined}
      language={inputLocale} history={captions} card={card} mic={voiceInput} onEnd={() => {
        endConversation(); void endVideo();
      }} media={<TavusVideo room={video} label={assistant + ' live video'} muted={listening} stage
        onReady={() => { setConnected(true); setHandsFree(true); activeVoice.current = true; setVoiceActive(true); void send({ welcome: true }); }}
        onSpeaking={(active) => {
          setRemoteSpeaking(active);
          if (active) {
            const started = echoTiming.current?.speechEndedAt;
            if (started !== undefined) performance.measure('mehmaan:end-of-speech-to-echo-start', { start: started });
            echoTiming.current = undefined;
          }
        }}
        onSpoken={() => {
          if (closingVoice.current) finishFarewell();
          else if (!suppressResume.current) resumeListening();
        }}
        onDisconnect={(failure) => void endVideo(failure)} />} />;
  }
  return <div className={`talk-shell${stock ? ' pal-in-stock' : ''}`}>
    <section className="talk-stage" aria-label={title} ref={microphone}>
      <div className="talk-top">
        <div><strong className="talk-wordmark">{assistant}</strong>{!worker && <div>{reception ? 'Reception' : isStaff ? 'Staff operations' :
          `Room ${actor?.role === 'guest' ? actor.room ?? '' : ''}`}</div>}</div>
        <label className="talk-language">Language<select aria-label="Language" value={autoDetect ? 'auto' : locale} disabled={listening || busy || Boolean(video)} onChange={(event) => {
          endConversation();
          const next = event.target.value;
          setAutoDetect(next === 'auto');
          detected.current = undefined;
          setLocale(next === 'auto' ? 'en-IN' : next as Turn['locale']);
        }}>
          <option value="auto">Auto-detect speech</option>
          {voiceLocales.map((code) => <option key={code} value={code} lang={code}>{languageNames[code]}</option>)}
          <option value="hi-IN-x-hinglish">Hinglish</option>
        </select></label>
      </div>
      <div className="talk-greeting">
        <h2 className="talk-sr">{title}</h2>
        <p className="talk-welcome" lang={replyLocales[replyLanguage]}>{greeting}</p>
        <p lang={replyLocales[replyLanguage]}>{locale === 'gu-IN' ? 'હું તમને કેવી રીતે મદદ કરી શકું?' :
          locale.startsWith('hi-IN') ? 'मैं आपकी कैसे मदद कर सकती हूँ?' :
            isStaff ? 'What needs your attention?' : 'How can I help you?'}</p>
      </div>
      {live && !stock && <section className="folio-flow pal-video-panel" aria-label={assistant + ' video panel'}>
        {!cleanup &&
          <button className="btn folio-secondary" disabled={busy || listening || !tavusLanguage(locale)} type="button"
            onClick={() => void startVideo()}>Start video call</button>}
        {!tavusLanguage(locale) && <p role="status">Use audio for this language or select a language supported by video.</p>}
        {cleanup === 'ending' && <p role="status">Closing the previous room…</p>}
        {cleanup === 'retry' && <button className="talk-quiet" type="button" onClick={() => void endVideo()}>Retry room cleanup</button>}
      </section>}
      {voiceInput}
      {preparing && <p className="talk-hint" role="status">Preparing audio…</p>}
      {(playing || preparing) && <button className="talk-quiet" type="button" onClick={() => {
        if (closingVoice.current) finishFarewell();
        else { stop(); resumeListening(); }
      }}>Stop speaking</button>}
      <div className="talk-alternatives">
        <button type="button" onClick={() => { endConversation(); setHandsFree(!handsFree); }}>{handsFree ? 'Use manual mode' : 'Use hands-free mode'}</button>
        {voiceActive && <button type="button" onClick={() => {
          endConversation(); welcomeStarted.current = false; newConversation.current = true;
        }}>End conversation</button>}
        <button type="button" disabled={listening || busy} onClick={() => { endConversation(); setDraftMode('wispr'); draftRef.current?.focus(); }}>Use Wispr Flow</button>
        <button type="button" disabled={listening || busy} onClick={() => { endConversation(); setDraftMode('typed'); draftRef.current?.focus(); }}>Type instead</button>
        {busy && retry?.transcript && !(actor?.role === 'guest' && guestEmergency(retry.transcript)) && <button type="button" onClick={() => {
          const previous = retry.transcript ?? '';
          endConversation();
          setRetry(undefined);
          setDraft(previous);
          setDraftMode('typed');
          draftRef.current?.focus();
        }}>Edit request</button>}
        {!worker && !live && <button disabled type="button" title="Video calls are disabled in demo mode">Start video call</button>}
      </div>
      {draftMode && <form className="talk-draft" onSubmit={(event) => {
        event.preventDefault();
        if (busy || listening || lock.current || !draft.trim()) return;
        const text = draft.trim(); setDraft(''); void send({ transcript: text });
      }}>
        <label htmlFor={draftId}>{draftMode === 'wispr' ? 'Use your Wispr Flow shortcut, then check the draft.' : 'Type your request'}</label>
        <textarea ref={draftRef} id={draftId} className="input" rows={2} maxLength={500} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button className="talk-quiet" disabled={busy || listening || !draft.trim()} type="submit">Send</button>
      </form>}
    </section>
    <section className="talk-conversation" aria-label="PAL actions">
      <h2>{answer || transcript || listening ? 'Conversation' : 'How can we help?'}</h2>
      {actor?.role === 'guest' && guestMemory && <GuestMemory key={actor.id} memory={answer?.memory} />}
      {(listening || preview || transcript) && <div className="talk-transcript" aria-label="Your captions">
        <small>{listening || preview ? 'You · live preview' : 'You said'}</small>
        <p lang={replyLocales[replyLanguage]} aria-live="polite" aria-atomic="true">
          {preview || (listening ? (handsFree ? 'Listening… You can pause to think.' :
            'Listening… The final transcript appears after Done speaking.') : transcript)}
        </p>
        {!busy && !listening && !preview && transcript && <button className="talk-quiet" type="button" onClick={() => {
          endConversation();
          setDraft(transcript);
          setDraftMode('typed');
          draftRef.current?.focus();
        }}>Edit transcript</button>}
      </div>}
      {status && !busy && <span className={`folio-status folio-status-${answer.status === 'completed' ? 'paid' : 'choice'}`}>{status}</span>}
      {liveNotice && <p role="alert">{liveNotice}</p>}
      {cleanupNotice && <p role="alert">{cleanupNotice}</p>}
      {audioIssue && <p role="status">{audioIssue}</p>}
      {notice && !busy && <button type="button" className="btn folio-secondary" onClick={() => {
        if (retry) void send({}, retry);
        else { setNotice(''); setVoiceFallback(false); microphone.current?.querySelector<HTMLButtonElement>('button.talk-mic')?.focus(); }
      }}>{retry ? 'Check the previous instruction' : voiceFallback ? 'Continue by voice' : 'Dismiss message'}</button>}
      {busy || answer ? <div className="talk-reply-caption" aria-label={`${assistant} captions`}>
        <small>{assistant}</small>
        <p className="talk-reply" aria-live="polite" lang={answer?.speechLocale?.split('-x-')[0]}>{busy ? 'Processing your request…' : answer?.spoken}</p>
      </div> :
        <div className="talk-shortcuts">
          <button type="button" onClick={() => worker ? void send({ transcript: 'What requests are waiting?' }) :
            isStaff ? void send({ transcript: 'What is low in stock?' }) : onNavigate('menu')}>
            {worker ? 'What requests are waiting?' : isStaff ? 'Check low stock' : 'Order room service'}
          </button>
          <button type="button" onClick={() => worker ? void send({ transcript: 'Which robots are available?' }) :
            isStaff ? onNavigate(reception ? 'fleet' : 'queue') : void send({ transcript: 'Report a problem' })}>
            {worker ? 'Which robots are available?' : reception ? 'View fleet' : isStaff ? 'View order queue' : 'Report a problem'}
          </button>
        </div>}
      {answer?.englishSpeech && answer.speechLocale && !speechVoice(answer.speechLocale) && <label>
        <input type="checkbox" checked={englishAudio} onChange={(event) => setEnglishAudio(event.target.checked)} /> Use English audio
      </label>}
      {answer && !busy && !video && cleanup !== 'ending' && <button className="talk-quiet" type="button"
          disabled={listening} onClick={() => playReply(answer)}>Replay reply</button>}
      {answer?.detail && <p className="talk-transcript">{answer.detail}</p>}
      {!isStaff && !worker && !video && !busy && transcript && answer?.missing === 'transcript' &&
        <button type="button" className="talk-quiet" onClick={() => {
          endConversation();
          setDraftMode('typed');
          setDraft(transcript);
        }}>Edit transcript</button>}
      {!isStaff && !worker && !busy && answer?.pending && answer.actionPreviews?.map(({ title, fields }) =>
        <section key={title} className="folio-receipt" aria-label={title}>
          <h3>{title}</h3>
          <dl>{fields.map(({ label, value }, index) => <div key={label + index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          <small>Awaiting confirmation</small>
        </section>)}
      {!busy && answer?.pending && !answer.actionPreviews?.length && answer.actionSummary && <section className="folio-receipt" aria-label={worker ? 'Task preview' : isStaff ? 'Action preview' : 'Order preview'}>
        <h3>{answer.actionSummary.title}</h3>
        <dl>{answer.actionSummary.fields.map(({ label, value }, index) => <div key={label + index}>
          <dt>{label}</dt><dd>{value}</dd>
        </div>)}</dl>
      </section>}
      {!isStaff && !worker && !busy && answer?.status === 'completed' && answer.actionSummary?.title === 'Room bill updated' &&
        <section className="folio-receipt" aria-label="Room bill updated">
          <small>Mehmaan · Room {actor?.room}</small>
          <h3>{answer.actionSummary.title}</h3>
          <dl>{answer.actionSummary.fields.map(({ label, value }) => <div key={label}>
            <dt>{label}</dt><dd>{value}</dd>
          </div>)}</dl>
        </section>}
      {answer?.pending && <div className="folio-choices">
        <button type="button" className="btn folio-primary" disabled={busy}
          onClick={() => void send({ confirm: answer.pending!.id })}>Confirm</button>
        <button type="button" className="btn folio-secondary" disabled={busy} onClick={() => void send({ cancel: true })}>Cancel action</button>
      </div>}
      {payment && <div className="folio-choices" aria-label="Payment choices">
        <button type="button" className="btn folio-primary" disabled={busy}
          onClick={() => { endConversation(); void send({ payment: { orderId: payment.orderId, method: 'online' } }); }}>
          Pay {formatINR(payment.amountPaise)} online
        </button>
        <button type="button" className="btn folio-secondary" disabled={busy}
          onClick={() => { endConversation(); void send({ payment: { orderId: payment.orderId, method: 'room' } }); }}>
          Add to room bill
        </button>
        {payment.cash && <button type="button" className="btn folio-secondary" disabled={busy}
          onClick={() => { endConversation(); void send({ payment: { orderId: payment.orderId, method: 'cash' } }); }}>
          Cash at reception
        </button>}
      </div>}
      {answer?.link && <button className="folio-link" type="button"
        onClick={() => onNavigate(answer.link!.tab, answer.link)}>{answer.link.label}</button>}
      {answer?.receipts.map((receipt, index) => <article key={`${receipt.reference}:${index}`} className="folio-receipt">
        <strong>{receipt.title} ✓</strong><span>{receipt.detail}</span>
        <small className="folio-reference">{receipt.reference}</small>
        <button type="button" className="folio-link" onClick={() => onNavigate(receipt.tab === 'orders' && !isStaff ? 'fleet' : receipt.tab, receipt)}>
          {receipt.tab === 'stock' ? 'View in Stock' : receipt.tab === 'orders' ? 'Track order' :
            receipt.tab === 'escalations' ? 'View request' : receipt.tab === 'accounting' ? 'Open room ledger' : 'View details'}
        </button>
        {!isStaff && receipt.tab === 'orders' && chargeForOrder(state.billing, receipt.reference)?.status === 'choice' &&
          <button type="button" className="folio-link" onClick={() => onNavigate('orders', receipt)}>Payment options</button>}
      </article>)}
      {captions.length > 1 && <details className="talk-caption-history">
        <summary>Earlier captions</summary>
        <ol>{captions.slice(0, -1).map(({ id, input, reply }) => <li key={id}>
          {input && <p><strong>You</strong> <span lang={reply.speechLocale?.split('-x-')[0]}>{input}</span></p>}
          <p><strong>{assistant}</strong> <span lang={reply.speechLocale?.split('-x-')[0]}>{reply.spoken}</span></p>
        </li>)}</ol>
      </details>}
      {answer && <button className="talk-quiet" disabled={busy || listening} type="button"
        onClick={() => void send({ recap: true })}>End conversation · View recap</button>}
    </section>
  </div>;
}
