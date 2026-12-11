export type RecognitionResult = ArrayLike<{ transcript: string }> & { isFinal: boolean };
export type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean;
  onstart?: (() => void) | null;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(track?: MediaStreamTrack): void; stop(): void; abort(): void;
};

export function browserRecognition() {
  const browser = window as Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Recognize = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  return Recognize ? new Recognize() : undefined;
}

export type CaptureView = {
  phase: 'idle' | 'starting' | 'listening' | 'paused' | 'finishing';
  final: string; interim: string; error?: string;
};
export const emptyCapture: CaptureView = { phase: 'idle', final: '', interim: '' };

export function manualRecognition({ create, locale, change, submit, track, preserveUnfinalized = true }: {
  create: () => Recognition | undefined; locale: string;
  change: (view: CaptureView) => void; submit: (text: string) => void;
  track?: MediaStreamTrack;
  preserveUnfinalized?: boolean;
}) {
  let view = emptyCapture;
  let session: Recognition | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let prefix = '';
  let heard = '';
  let interim = '';
  let fallback = '';
  let quietEnds = 0;
  let finishing = false;
  let finalOnly = false;
  const join = (...parts: string[]) => parts.filter(Boolean).join(' ');
  const publish = (phase: CaptureView['phase'], error?: string) => {
    view = { phase, final: join(prefix, heard), interim: interim || fallback, error };
    change(view);
  };

  function reset() {
    clearTimeout(timer);
    const active = session;
    session = undefined;
    finishing = false;
    prefix = heard = interim = fallback = '';
    quietEnds = 0;
    try { active?.abort(); } catch { /* Already stopped. */ }
    publish('idle');
  }

  function finish() {
    if (finalOnly && (interim || fallback || !join(prefix, heard))) {
      finishing = false;
      const active = session;
      session = undefined;
      clearTimeout(timer);
      try { active?.abort(); } catch { /* Already stopped. */ }
      publish('paused', 'The browser did not finalize those words. Continue speaking or use the captured text.');
      return;
    }
    const text = join(prefix, heard, finalOnly ? '' : interim || fallback).trim();
    reset();
    if (text) submit(text);
  }

  function start(resuming = false) {
    if (session || finishing) return;
    clearTimeout(timer);
    if (!resuming) quietEnds = 0;
    try {
      const active = create();
      if (!active) {
          publish('paused', 'Browser recognition is unavailable. Use Wispr Flow or type your instruction.');
        return;
      }
      session = active;
      active.lang = locale;
      active.continuous = true;
      active.interimResults = true;
      function ended(error?: string) {
        if (session !== active) return;
        session = undefined;
        if (finishing) { finish(); return; }
        const madeProgress = Boolean(heard);
        prefix = join(prefix, heard);
        fallback = interim || fallback;
        heard = interim = '';
        quietEnds = madeProgress ? 0 : quietEnds + 1;
        if ((!error || error === 'no-speech') && quietEnds < 3) {
          publish('starting');
          timer = setTimeout(() => start(true), 200);
        } else {
          publish('paused', error && error !== 'no-speech'
            ? error === 'not-allowed' || error === 'service-not-allowed'
              ? 'Microphone access was denied. Allow it in browser site settings, or use Wispr Flow or typed input.'
              : error === 'audio-capture' ? 'No microphone is available. Connect one, or use Wispr Flow or typed input.'
                : 'The microphone stopped. Your draft is still here.'
            : 'The browser stopped listening. Continue speaking or use the captured text.');
        }
      }
      active.onstart = () => { if (session === active && !finishing) publish('listening'); };
      active.onresult = ({ results }) => {
        if (session !== active) return;
        // Each event contains the current result list for this recognition session.
        // Replace its interim hypotheses instead of appending each revision.
        const finalParts: string[] = [], interimParts: string[] = [];
        for (const result of Array.from(results)) {
          const text = result[0]?.transcript.trim();
          if (text) (result.isFinal ? finalParts : interimParts).push(text);
        }
        const final = finalParts.join(' ');
        // A restarted recognizer can repeat the last unfinalized hypothesis.
        if (final && fallback) {
          if (preserveUnfinalized && !finalOnly && !final.toLowerCase().startsWith(fallback.toLowerCase())) prefix = join(prefix, fallback);
          fallback = '';
        }
        heard = final;
        interim = interimParts.join(' ');
        publish(finishing ? 'finishing' : 'listening');
      };
      active.onerror = ({ error }) => ended(error);
      active.onend = () => ended();
      publish('starting');
      if (track) active.start(track);
      else active.start();
    } catch {
      session = undefined;
      publish('paused', 'The microphone could not start. Continue speaking or type the instruction.');
    }
  }

  function done(requireFinal = false) {
    if (finishing || view.phase === 'idle') return;
    clearTimeout(timer);
    finalOnly = requireFinal;
    if (!session) { finish(); return; }
    finishing = true;
    publish('finishing');
    timer = setTimeout(finish, 1800);
    try { session.stop(); } catch { finish(); }
  }

  return { start: () => start(), done, cancel: reset };
}
