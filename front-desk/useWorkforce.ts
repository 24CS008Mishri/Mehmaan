'use client';

import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { receptionSnapshot, workerSnapshot } from '../lib/pal/workforce';
import type { workforceCalendar } from '../lib/pal/workforce-calendar';
import type { WorkforceCommand } from '../lib/pal/workforce-validation';
import { defaultNotificationLocale, notificationSample, type NotificationLocale } from '../lib/voice/notification-languages';
import { defaultPreferences, priorityRank, type Notice } from '../lib/workforce';

export type WorkerView = ReturnType<typeof workerSnapshot> & { calendar?: ReturnType<typeof workforceCalendar> };
export type ReceptionView = ReturnType<typeof receptionSnapshot>;
export type SendWorkforce = (action: WorkforceCommand) => Promise<{ message?: string; error?: string }>;

export function useWorkforce<T>(actor?: string, query = '') {
  const [view, setView] = useState<T>();
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!actor) return;
    const request = ++sequence.current;
    try {
      const response = await fetch('/api/workforce' + query, { headers: { 'x-mehmaan-actor': actor }, cache: 'no-store', signal });
      const data = await response.json();
      if (signal?.aborted || request !== sequence.current) return;
      if (!response.ok) { setError(data.error); return; }
      setView(data);
      setError('');
    } catch { if (!signal?.aborted && request === sequence.current) setError('Workforce data is unavailable.'); }
  }, [actor, query]);
  useEffect(() => {
    if (!actor) return;
    const controller = new AbortController();
    let pending = false;
    const tick = async () => {
      if (pending) return;
      pending = true;
      await refresh(controller.signal);
      pending = false;
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 1500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [actor, refresh]);
  const send: SendWorkforce = useCallback(async (action) => {
    const body = JSON.stringify({ requestId: crypto.randomUUID(), action });
    const post = () => fetch('/api/workforce', { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mehmaan-actor': actor ?? '' }, body,
      keepalive: action.kind === 'notice' && action.action === 'release' });
    try {
      const response = await post().catch(post);
      const result = await response.json();
      if (!(action.kind === 'notice' && ['lease', 'release', 'delivered'].includes(action.action))) await refresh();
      return result;
    } catch { return { error: 'The workforce action could not be saved.' }; }
  }, [actor, refresh]);
  return { view, error, send };
}

export function useWorkerNotificationText(view: WorkerView | undefined, actor?: string) {
  const language = view && (view.preferences.translatedText ? view.preferences.language : defaultNotificationLocale);
  const key = actor && language ? actor + ':' + language : undefined;
  const [state, setState] = useState<{ key: string; entries: Record<string, NonNullable<Notice['presentation']>> }>();
  const known = state?.key === key ? state?.entries : undefined;
  const load = useEffectEvent(async (activeKey: string, signal: AbortSignal) => {
    if (!view || key !== activeKey) return;
    const pending = [...view.notices].reverse().filter(row => !known?.[row.id]).slice(0, 8);
    if (!pending.length) return;
    const params = new URLSearchParams(pending.map(row => ['localize', row.id]));
    try {
      const response = await fetch('/api/workforce?' + params, { cache: 'no-store', signal,
        headers: { 'x-mehmaan-actor': actor ?? '' } });
      if (!response.ok) return;
      const data = await response.json() as { language: NotificationLocale; entries: { id: string; presentation: NonNullable<Notice['presentation']> }[] };
      if (signal.aborted || data.language !== language || data.entries.length === 0) return;
      setState(previous => ({ key: activeKey, entries: {
        ...(previous?.key === activeKey ? previous.entries : {}),
        ...Object.fromEntries(data.entries.map(row => [row.id, row.presentation])),
      } }));
    } catch { /* Source notices stay visible during reconnect. */ }
  });
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try { await load(key, controller.signal); } finally { busy = false; }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 1500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [key, language]);
  return view && known && language ? { ...view, notices: view.notices.map(row => ({ ...row, presentation: known[row.id] })) } : view;
}

export function nextAnnouncement(notices: Notice[], routine: boolean, retry: ReadonlySet<string>) {
  return notices.filter(row => !row.resolvedAt && !row.archivedAt && !row.announcedAt && !retry.has(row.id) &&
    (routine || row.category !== 'Routine' || row.priority === 'Critical'))
    .sort((a, b) => priorityRank(b.priority) - priorityRank(a.priority) || a.createdAt.localeCompare(b.createdAt))[0];
}

export function useWorkforceSpeech(view: WorkerView | undefined, send: SendWorkforce, actor?: string) {
  const [unlocked, setUnlocked] = useState(false);
  const [issue, setIssue] = useState('');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const prefs = view?.preferences ?? defaultPreferences;
  const client = useRef('');
  const assistantSuspended = useRef(false);
  const channel = useRef<BroadcastChannel>(undefined);
  const recordingTabs = useRef(new Map<string, number>());
  const blockedByBrowser = useRef(false);
  const running = useRef(false);
  const mounted = useRef(false);
  const attempted = useRef(new Set<string>());
  const delivered = useRef(new Set<string>());
  const current = useRef<{ notice?: Notice; stop: () => void }>(undefined);
  const activeLease = useRef<{ ids: string[]; client: string; send: SendWorkforce }>(undefined);
  const release = () => {
    const lease = activeLease.current;
    if (!lease) return;
    activeLease.current = undefined;
    void lease.send({ kind: 'notice', action: 'release', ids: lease.ids, client: lease.client });
  };
  const replayPending = useRef<{ input: Notice | string; preview?: NotificationLocale }[]>([]);
  const unlock = () => {
    setUnlocked(true);
    blockedByBrowser.current = false;
    attempted.current.clear();
    setIssue('');
  };
  const paused = () => !mounted.current || assistantSuspended.current ||
    [...recordingTabs.current.values()].some(until => until > Date.now());
  const speak = async (input: Notice | string, entry?: Notice, preview?: NotificationLocale) => {
    let language = preview ?? prefs.language;
    let preferred = language;
    let text = typeof input === 'string' ? notificationSample[language] ?? input : input.text;
    let { volume, rate, voice } = prefs;
    const signal = AbortSignal.timeout(18_000);
    if (typeof input !== 'string') {
      const params = new URLSearchParams({ speech: input.id, ...(entry && { client: client.current }) });
      try {
        const response = await fetch('/api/workforce?' + params,
          { headers: { 'x-mehmaan-actor': actor ?? '' }, signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        ({ text, locale: language, preferredLocale: preferred, volume, rate, voice } = await response.json());
      } catch {
        setIssue('Voice notification is unavailable. The notification remains visible.');
        return false;
      }
    }
    if (paused()) return false;
    const engine = window.speechSynthesis;
    const available = engine?.getVoices() ?? [];
    const matches = (candidate: SpeechSynthesisVoice) => candidate.lang.split('-')[0] === language.split('-')[0];
    const custom = available.find(candidate => candidate.voiceURI === voice && matches(candidate));
    const selected = custom ?? available.find(candidate => candidate.lang === language) ?? available.find(matches);
    let audio: HTMLAudioElement | undefined;
    let url: string | undefined;
    if (!custom) {
      try {
        const response = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text, locale: language, role: 'staff' }), signal });
        if (response.ok && response.headers.get('content-type')?.startsWith('audio/')) {
          const blob = await response.blob();
          if (paused()) return false;
          url = URL.createObjectURL(blob);
          audio = new Audio(url);
          audio.volume = volume;
          audio.playbackRate = rate;
        }
      } catch { /* Try an installed voice for the same locale. */ }
    }
    if (paused()) return false;
    if (!audio && (!engine || !selected)) {
      setIssue('Audio for this language is unavailable. The notification remains visible.');
      return false;
    }
    setIssue(language === preferred ? '' : 'Preferred-language translation is unavailable. Playing in English.');
    return new Promise<boolean>(resolve => {
      const finish = (success: boolean) => {
        window.clearTimeout(timeout);
        if (url) URL.revokeObjectURL(url);
        if (current.current?.stop === stop) current.current = undefined;
        resolve(success);
      };
      const fail = (autoplay = false) => {
        if (current.current?.stop !== stop) return;
        blockedByBrowser.current = autoplay;
        setIssue(autoplay ? 'Select Preview voice notification or Replay to enable audio playback.' :
          'Voice playback is unavailable. Notifications remain visible.');
        finish(false);
      };
      const stop = () => {
        finish(false);
        if (audio) audio.pause();
        else engine?.cancel();
      };
      const timeout = window.setTimeout(stop, 60_000);
      current.current = { notice: entry, stop };
      if (audio) {
        audio.onended = () => finish(true);
        audio.onerror = () => fail();
        void audio.play().catch(error => fail(error instanceof DOMException && error.name === 'NotAllowedError'));
      } else {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.voice = selected!;
        utterance.lang = selected!.lang;
        utterance.volume = volume;
        utterance.rate = rate;
        utterance.onend = () => finish(true);
        utterance.onerror = event => fail(event.error === 'not-allowed');
        try { engine!.speak(utterance); } catch { fail(); }
      }
    });
  };
  const tick = useEffectEvent(async () => {
    if (!view || !mounted.current) return;
    const fresh = view.notices.filter(row => !row.deliveredAt && !delivered.current.has(row.id)).slice(0, 100);
    if (fresh.length) {
      fresh.forEach(row => delivered.current.add(row.id));
      void send({ kind: 'notice', action: 'delivered', ids: fresh.map(row => row.id) }).then(result => {
        if (result.error) fresh.forEach(row => delivered.current.delete(row.id));
      });
    }
    const next = nextAnnouncement(view.notices, prefs.routine, attempted.current);
    const active = current.current?.notice;
    if (active && (!prefs.enabled || prefs.muted || view.notices.find(row => row.id === active.id)?.resolvedAt ||
      next?.priority === 'Critical' && active.priority !== 'Critical')) current.current?.stop();
    if (running.current || !unlocked || assistantSuspended.current || blockedByBrowser.current ||
      [...recordingTabs.current.values()].some(until => until > Date.now()) || document.hidden) return;
    if (replayPending.current.length) {
      const replay = replayPending.current.shift()!;
      running.current = true;
      try { await speak(replay.input, undefined, replay.preview); } finally { running.current = false; }
      return;
    }
    if (!prefs.enabled || prefs.muted || !next) return;
    const ids = [next.id];
    running.current = true;
    client.current ||= crypto.randomUUID();
    const id = client.current;
    try {
      activeLease.current = { ids, client: id, send };
      const lease = await send({ kind: 'notice', action: 'lease', ids, client: id });
      if (lease.error) return;
      const done = !paused() && !document.hidden && await speak(next, next);
      if (done || !paused() && !document.hidden) attempted.current.add(next.id);
      await send({ kind: 'notice', action: done ? 'announced' : 'release', ids, client: id });
    } finally { activeLease.current = undefined; running.current = false; }
  });

  useEffect(() => {
    mounted.current = true;
    const engine = window.speechSynthesis;
    const update = () => setVoices(engine?.getVoices() ?? []);
    update();
    engine?.addEventListener('voiceschanged', update);
    const timer = window.setInterval(() => void tick(), 350);
    const leave = () => { mounted.current = false; current.current?.stop(); release(); };
    const restore = () => { mounted.current = true; };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      leave();
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
      engine?.removeEventListener('voiceschanged', update);
      window.clearInterval(timer);
    };
  }, []);

  const worker = view?.worker;
  useEffect(() => {
    if (!worker || !('BroadcastChannel' in window)) return;
    client.current ||= crypto.randomUUID();
    const transport = new BroadcastChannel('mehmaan-worker-audio:' + worker);
    channel.current = transport;
    const remote = recordingTabs.current;
    transport.onmessage = ({ data }) => {
      if (typeof data?.tab !== 'string' || typeof data?.busy !== 'boolean') return;
      if (data.busy) {
        remote.set(data.tab, Date.now() + 5000);
        current.current?.stop();
      } else remote.delete(data.tab);
    };
    const pulse = window.setInterval(() => {
      if (assistantSuspended.current) transport.postMessage({ tab: client.current, busy: true });
      for (const [tab, until] of remote) if (until <= Date.now()) remote.delete(tab);
    }, 1500);
    return () => {
      transport.postMessage({ tab: client.current, busy: false });
      transport.close();
      channel.current = undefined;
      remote.clear();
      window.clearInterval(pulse);
    };
  }, [worker]);

  function replay(input: string | Notice, preview?: NotificationLocale) {
    unlock();
    if (running.current || paused()) { replayPending.current.push({ input, preview }); return; }
    running.current = true;
    void speak(input, undefined, preview).finally(() => { running.current = false; });
  }
  const suspendAssistant = useCallback((active: boolean) => {
    if (active === assistantSuspended.current) return;
    assistantSuspended.current = active;
    channel.current?.postMessage({ tab: client.current, busy: active });
    if (active) current.current?.stop();
  }, []);
  return { unlocked, issue, voices, unlock, replay, suspendAssistant };
}
