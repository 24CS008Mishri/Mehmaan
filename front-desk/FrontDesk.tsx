'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { storeReducer, useStore, type StoreAction } from '../lib/store';
import { handleUtterance, type AgentResult } from '../lib/voice/agent';
import { interpretUtterance, type ParsedRequest } from '../lib/voice/parse';
import { isParsedRequest } from '../lib/voice/request-schema';
import { menu } from '../workflows/guest-data/room-service-menu';
import { rooms, type Room } from '../workflows/guest-data/property-guide';
import { languages, speechLocale, type Language } from '../workflows/requests';
import type { Cmd, Phase } from '../workflows/robotics/delivery-controller';
import GuestVoiceInput, { voiceModeLabels, type VoiceInputMode } from './GuestVoiceInput';
import { matchingVoice, replyLocales } from './replySpeech';
import { useSarvamPlayback } from './useSarvamPlayback';
import RobotViewport, { type EngineState, type SimHandle } from './RobotViewport';

type View = 'Guest' | 'Staff';
type HistoryEntry = Pick<ParsedRequest, 'intent' | 'language'> & { id: number; text: string };
type Reply = Pick<AgentResult, 'reply' | 'replyLang'>;

const languageLabels: Record<ParsedRequest['language'], string> = {
  english: 'English', hindi: 'Hindi', gujarati: 'Gujarati', hinglish: 'Hinglish', unknown: 'Unknown',
};
const itemNames = new Map(menu.map(({ id, englishName }) => [id, englishName]));
const resumable = new Set(['QUEUED', 'COLLECTING', 'EN_ROUTE', 'ARRIVED']);

function displayItems(items: readonly string[]) {
  return items.map((id) => itemNames.get(id) ?? id).join(', ');
}

const phaseLabels: Record<Phase | 'IDLE', string> = {
  IDLE: 'At desk', QUEUED: 'Queued', COLLECTING: 'Waiting for staff to load', EN_ROUTE: 'En route',
  ARRIVED: 'At room', RETURNING: 'Returning to desk', RECALLED: 'Recalled', PARKING: 'Parking',
  DONE: 'Delivered', AT_DESK: 'At desk',
};
const navigationItems = [
  { id: 'voice', label: 'Front desk', icon: 'M12 18v4m-4 0h8M5 11v1a7 7 0 0 0 14 0v-1M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z' },
  { id: 'fleet', label: 'Fleet', icon: 'M4 8h16v11H4zM12 8V4M8 13h.01M16 13h.01M8 16h8' },
  { id: 'orders', label: 'Orders', icon: 'M4 7l8-4 8 4v10l-8 4-8-4zm0 0l8 4 8-4m-8 4v10' },
  { id: 'escalations', label: 'Escalations', icon: 'M12 9v4m0 4h.01M3 19l9-15 9 15z' },
  { id: 'stock', label: 'Stock', icon: 'M3 6h18v4H3zm2 4v10h14V10M10 14h4' },
] as const;
type Tab = (typeof navigationItems)[number]['id'];

export default function FrontDesk({ offlineDemo }: { offlineDemo: boolean }) {
  const { state, dispatch, hydrated } = useStore();
  const currentState = useRef(state);
  const search = useSearchParams();
  const view: View = search.get('view') === 'guest' ? 'Guest' : 'Staff';
  const [navigationOpen, setNavigationOpen] = useState(true);
  const [voiceMode, setVoiceMode] = useState<VoiceInputMode>('wispr');
  const [sarvamConfigured, setSarvamConfigured] = useState(false);
  const [understanding, setUnderstanding] = useState(false);
  const [sarvamReply, setSarvamReply] = useState(false);
  const [language, setLanguage] = useState<Language>('en-IN');
  const [room, setRoom] = useState<Room | ''>('');
  const [reply, setReply] = useState<Reply>();
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [pending, setPending] = useState('');
  const [listening, setListening] = useState(false);
  const [sim, setSim] = useState<SimHandle>();
  const [active, setActive] = useState<{ id: string | null; phase: Phase | 'IDLE' }>({ id: null, phase: 'IDLE' });
  const snapshot = useRef<EngineState | undefined>(undefined);
  const sent = useRef(new Set<string>());
  const nextHistoryId = useRef(0);
  const understandingRequest = useRef<AbortController | null>(null);
  const { play, stop: stopPlayback } = useSarvamPlayback();
  const handleListening = useCallback((active: boolean) => {
    if (active) stopPlayback();
    setListening(active);
  }, [stopPlayback]);

  useEffect(() => { currentState.current = state; }, [state]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/status', { cache: 'no-store', signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((status) => { if (!controller.signal.aborted) setSarvamConfigured(status?.sarvam === true); })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setUnderstanding(false);
    return () => understandingRequest.current?.abort();
  }, [view, voiceMode]);

  useEffect(() => {
    const synthesis = window.speechSynthesis;
    if (!synthesis || !window.SpeechSynthesisUtterance) return;
    const refreshVoices = () => setVoices(synthesis.getVoices());
    synthesis.addEventListener('voiceschanged', refreshVoices);
    refreshVoices();
    return () => {
      synthesis.removeEventListener('voiceschanged', refreshVoices);
      synthesis.cancel();
    };
  }, []);

  useEffect(() => {
    if (!hydrated || !sim) return;
    for (const order of state.orders) {
      if (order.id.startsWith('demo-order-') || !resumable.has(order.phase) || sent.current.has(order.id)) continue;
      if (!rooms.some((available) => available === order.room)) continue;
      sim.send({ cmd: 'dispatch', task_id: order.id, room: order.room, items: order.items });
      sent.current.add(order.id);
    }
  }, [hydrated, sim, state.orders]);

  function apply(action: StoreAction) {
    currentState.current = storeReducer(currentState.current, action);
    dispatch(action);
  }

  async function submit(text: string) {
    const clean = text.trim().slice(0, 500);
    if (!hydrated || !clean) return;
    const input = interpretUtterance(clean);
    const spokenRoom = rooms.find((available) => available === input.request.room);
    const resume = input.isRoomOnly && spokenRoom && pending;
    const effectiveText = resume ? pending : clean;
    let parsed = resume ? interpretUtterance(effectiveText).request : input.request;
    let useSarvam = voiceMode === 'sarvam' && sarvamConfigured;
    if (useSarvam && !input.isRoomOnly) {
      understandingRequest.current?.abort();
      const controller = new AbortController();
      understandingRequest.current = controller;
      setUnderstanding(true);
      try {
        const response = await fetch('/api/understand', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: effectiveText }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        const result: unknown = await response.json();
        if (response.ok && response.headers.get('x-mehmaan-understanding') === 'sarvam' && isParsedRequest(result)) {
          parsed = result;
        } else {
          useSarvam = false;
        }
      } catch {
        useSarvam = false;
      } finally {
        if (understandingRequest.current === controller) {
          understandingRequest.current = null;
          setUnderstanding(false);
        }
      }
      if (controller.signal.aborted) return;
    }
    const escalationIndex = currentState.current.escalations.length;
    const outcome = handleUtterance(effectiveText, {
      state: currentState.current,
      dispatch: apply,
      parsedRequest: parsed,
      staffMode: view === 'Staff',
      snapshot: snapshot.current,
      room: resume ? spokenRoom : room,
      send: sim ? (command: Cmd) => {
        sim.send(command);
        if (command.cmd === 'dispatch') sent.current.add(command.task_id);
      } : undefined,
    });
    const escalation = currentState.current.escalations[escalationIndex];
    if (escalation && sarvamConfigured && parsed.language !== 'english' && parsed.language !== 'unknown') {
      void fetch('/api/escalation-translation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: escalation.originalText, language: parsed.language }),
      }).then(async (response) => {
        if (!response.ok) return;
        const { translation } = await response.json();
        const current = currentState.current.escalations[escalationIndex];
        if (typeof translation !== 'string' || !translation.trim() ||
            current?.createdAt !== escalation.createdAt || current.originalText !== escalation.originalText) return;
        apply({ type: 'UPDATE_ESCALATION', index: escalationIndex, changes: { englishTranslation: translation } });
      }).catch(() => { /* Keep the offline translation. */ });
    }
    const amended = outcome.actions.some((action) => action.type === 'sim' && action.command.cmd === 'amend');
    const resolvedRoom = rooms.find((available) => available === parsed.room) ?? spokenRoom;
    if (resolvedRoom && (parsed.intent !== 'change_room' || amended)) setRoom(resolvedRoom);
    if (parsed.intent === 'order' && !room && !resolvedRoom && !input.mentionedRooms.length) {
      setPending(effectiveText);
    } else if (!input.isRoomOnly || resume) {
      setPending('');
    }

    const entry = { id: nextHistoryId.current++, text: clean, language: parsed.language, intent: parsed.intent };
    setHistory((previous) => [entry, ...previous].slice(0, 5));
    const answer = { reply: outcome.reply, replyLang: outcome.replyLang };
    setReply(answer);
    setSarvamReply(useSarvam);
    if (!mutedRef.current) play(answer, useSarvam, () => setSarvamReply(false));
  }

  function updateRobot(engine: EngineState) {
    snapshot.current = engine;
    const { current_task: id, phase } = engine.robot;
    setActive((current) => current.id === id && current.phase === phase ? current : { id, phase });
    if (!hydrated) return;
    for (const order of currentState.current.orders) {
      const task = engine.tasks[order.id];
      if (!task || order.phase === task.phase || order.phase === 'RECALLED' || order.phase === 'DONE') continue;
      apply({ type: 'UPDATE_ORDER', id: order.id, changes: { phase: task.phase } });
    }
  }

  const activeDelivery = state.orders.find((row) => row.id === active.id);
  const staff = view === 'Staff';
  const navItems = staff ? navigationItems : navigationItems.filter(({ id }) => id !== 'escalations' && id !== 'stock');
  const tab = navItems.find(({ id }) => id === search.get('tab'))?.id ?? 'voice';
  function tabHref(destination: Tab, dashboardView: View) {
    const params = new URLSearchParams(search.toString());
    params.set('tab', destination);
    params.set('view', dashboardView.toLowerCase());
    return `?${params.toString()}`;
  }
  const openEscalations = state.escalations.filter(({ status }) => status !== 'Resolved').length;
  const navCounts: Partial<Record<Tab, number>> = { fleet: 1, orders: state.orders.length, escalations: openEscalations, stock: menu.length };
  const title = tab === 'voice' ? (staff ? 'Staff voice' : 'Guest requests')
    : !staff && tab === 'orders' ? 'My orders'
    : navigationItems.find(({ id }) => id === tab)?.label;
  const visibleOrders = state.orders.filter((order) => staff || order.room === room);
  const showActiveOrder = activeDelivery && (staff || activeDelivery.room === room);
  const replyVoice = reply && matchingVoice(voices, reply.replyLang);
  const replayWithSarvam = sarvamReply && voiceMode === 'sarvam';

  return (
    <div className="ops-container">
      <div className={navigationOpen ? 'ops-shell ops-shell-sidebar' : 'ops-shell'}>
        {navigationOpen && <aside className="ops-sidebar" id="ops-navigation">
          <div className="ops-brand"><span className="ops-brand-mark" aria-hidden="true">M</span>Mehmaan</div>
          <nav className="ops-nav" aria-label={staff ? 'Staff operations' : 'Guest services'}>
            {navItems.map(({ id, label, icon }) => {
              const href = tabHref(id, view);
              return <Link key={id} href={href} prefetch={false} onNavigate={(event) => {
                event.preventDefault();
                if (id !== tab) window.history.pushState(null, '', href);
              }} aria-current={tab === id ? 'page' : undefined}>
              <svg className="ops-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
              {staff && id === 'voice' ? 'Staff voice' : !staff && id === 'orders' ? 'My orders' : label}
              {staff && navCounts[id] !== undefined && <span className="ops-nav-count">{navCounts[id]}</span>}
              </Link>;
            })}
          </nav>
        </aside>}

        <main className="ops-main">
          <header className="ops-toolbar">
            <button type="button" className="btn btn-secondary btn-icon" onClick={() => setNavigationOpen(!navigationOpen)}
              aria-label={navigationOpen ? 'Hide menu' : 'Show menu'} aria-expanded={navigationOpen}
              aria-controls={navigationOpen ? 'ops-navigation' : undefined}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
            {!navigationOpen && <strong>Mehmaan</strong>}
            <div className="seg" role="radiogroup" aria-label="Dashboard view">
              {(['Guest', 'Staff'] as const).map((option) => <label className="seg-opt" key={option}>
                <input type="radio" name="dashboard-view" checked={view === option} onChange={() => {
                  window.history.pushState(null, '', tabHref('voice', option));
                }} />
                {option}
              </label>)}
            </div>
            <span className="tag tag-neutral">{voiceMode === 'sarvam' ? 'Sarvam: on' : 'Offline mode'}</span>
            <span className="tag tag-accent">Voice: {voiceModeLabels[voiceMode]}</span>
            {offlineDemo && <span className="tag tag-outline">Offline demo mode</span>}
          </header>
          <div className="ops-section-head"><h1>{title}</h1></div>
          {staff && <div className="ops-panel ops-notice">
            <span className="tag tag-accent">Staff voice mode</span>
            <span>Confirm a delivery, list pending orders, or check item stock by voice.</span>
          </div>}

          {tab === 'voice' && <section className="ops-panel ops-robot" aria-labelledby="voice-title">
            <div className="ops-robot-heading">
              <h2 className="card-title" id="voice-title" style={{ margin: 0 }}>{staff ? 'Staff commands' : 'Guest request'}</h2>
            </div>
            <div className="ops-stats">
              <div className="field">
                <label htmlFor="language">Language</label>
                <select className="input" id="language" value={language} onChange={(event) => setLanguage(event.target.value as Language)}>
                  {Object.entries(languages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="room">Room</label>
                <select className="input" id="room" value={room} onChange={(event) => setRoom(event.target.value as Room | '')}>
                  <option value="">Choose a room or say its number</option>
                  {rooms.map((value) => <option key={value}>{value}</option>)}
                </select>
              </div>
            </div>
            <GuestVoiceInput locale={speechLocale(language)} mode={voiceMode} onModeChange={setVoiceMode}
              sarvamConfigured={sarvamConfigured} disabled={!hydrated || understanding} onSubmit={submit} onListening={handleListening} />
            {understanding && <p role="status">Understanding the request…</p>}
            {pending && room && <button type="button" className="btn btn-secondary" disabled={listening}
              onClick={() => submit(room)}>Use room {room}</button>}
            <section className="ops-panel ops-robot" aria-labelledby="reply-title">
              <div className="ops-toolbar" style={{ marginBottom: 0 }}>
                <strong id="reply-title">Reply</strong>
                <button type="button" className="btn btn-secondary" aria-pressed={muted} aria-label="Mute voice output"
                  onClick={() => {
                    mutedRef.current = !muted;
                    if (mutedRef.current) stopPlayback();
                    setMuted(mutedRef.current);
                  }}>
                  {muted ? 'Muted' : 'Mute'}
                </button>
                {reply && (replyVoice || replayWithSarvam) && <button type="button" className="btn btn-secondary" disabled={muted}
                  onClick={() => play(reply, replayWithSarvam, () => setSarvamReply(false))}>Replay reply</button>}
              </div>
              <div aria-live="polite" lang={reply ? replyLocales[reply.replyLang] : undefined}
                style={{ fontSize: '1.25rem', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                {reply?.reply}
              </div>
              {reply && !replyVoice && !replayWithSarvam && <small className="text-muted">
                No {languageLabels[reply.replyLang]} voice is available in this browser.
              </small>}
            </section>
            {staff && history.length > 0 && <div className="ops-panel ops-table">
              <table className="table">
                <caption>Last 5 utterances</caption>
                <thead><tr><th>Utterance</th><th>Detected language</th><th>Parsed intent</th></tr></thead>
                <tbody>{history.map((entry) => <tr key={entry.id}>
                  <td style={{ overflowWrap: 'anywhere' }}>{entry.text}</td><td>{languageLabels[entry.language]}</td><td>{entry.intent}</td>
                </tr>)}</tbody>
              </table>
            </div>}
          </section>}

          <section hidden={tab !== 'fleet'} style={tab !== 'fleet' ? { display: 'none' } : undefined}
            className="ops-panel ops-robot" aria-labelledby="robot-title">
            <div className="ops-robot-heading">
              <h2 className="card-title" id="robot-title" style={{ margin: 0 }}>Robot simulation</h2>
              <span>{sim ? phaseLabels[active.phase] : 'Connecting'}</span>
            </div>
            <RobotViewport onReady={setSim} onState={updateRobot} style={{ height: 'min(65vh, 680px)' }} />
            {showActiveOrder && <div>Room {activeDelivery.room} · {displayItems(activeDelivery.items)}</div>}
            {activeDelivery?.phase !== 'DONE' &&
              ((staff && active.phase === 'COLLECTING') || (showActiveOrder && active.phase === 'ARRIVED')) &&
              <button type="button" className="btn btn-secondary" onClick={() => sim?.confirm()}>
              {active.phase === 'COLLECTING' ? 'Confirm bin loaded' : 'Confirm items collected'}
            </button>}
          </section>

          {tab === 'orders' && <section className="ops-panel ops-table" aria-label="Orders" tabIndex={0}>
            {visibleOrders.length ? <table className="table">
              <thead><tr><th>Room</th><th>Items</th><th>Phase</th><th>ETA</th></tr></thead>
              <tbody>{[...visibleOrders].reverse().map((row) => <tr key={row.id}>
                <td>{row.room}</td><td>{displayItems(row.items)}</td><td>
                  <span className="tag tag-accent">{phaseLabels[row.phase as keyof typeof phaseLabels] ?? row.phase}</span>
                </td><td>{row.eta}</td>
              </tr>)}</tbody>
            </table> : <div className="ops-empty">{!staff && !room ? 'Choose a room to see its orders.' : 'No orders yet.'}</div>}
          </section>}

          {staff && tab === 'escalations' && <section className="ops-panel ops-table" aria-label="Escalations" tabIndex={0}>
            {state.escalations.length ? <table className="table">
              <thead><tr><th>Room</th><th>Guest request</th><th>Urgency</th><th>Status</th></tr></thead>
              <tbody>{[...state.escalations.entries()].reverse().map(([index, row]) => <tr key={index}>
                <td>{row.room || 'Unknown'}</td>
                <td style={{ overflowWrap: 'anywhere' }}>
                  <div>{row.originalText}</div>
                  {row.englishTranslation !== row.originalText && <small className="text-muted" lang="en">
                    {row.englishTranslation || 'English translation unavailable'}
                  </small>}
                </td>
                <td><span className={row.urgency.toLowerCase() === 'high' ? 'tag tag-accent-2' : 'tag tag-neutral'}>
                  {row.urgency.toLowerCase() === 'high' ? 'High' : 'Normal'}
                </span></td><td>
                  {row.status === 'Resolved' ? <span className="tag tag-neutral">Resolved</span> :
                    <button className="btn btn-secondary" onClick={() => apply({
                      type: 'UPDATE_ESCALATION', index, changes: { status: 'Resolved' },
                    })}>Mark resolved</button>}
                </td>
              </tr>)}</tbody>
            </table> : <div className="ops-empty">No requests waiting for staff.</div>}
          </section>}
          {staff && tab === 'stock' && <section className="ops-panel ops-table" aria-label="Stock" tabIndex={0}>
            <table className="table">
              <thead><tr><th>Item</th><th>In stock</th></tr></thead>
              <tbody>{menu.map((item) => {
                const quantity = state.stock[item.id] ?? item.stock;
                return <tr key={item.id}>
                  <td>{item.englishName}</td><td><span className={quantity === 0 ? 'tag tag-accent-2' : 'tag tag-neutral'}>{quantity}</span></td>
                </tr>;
              })}</tbody>
            </table>
          </section>}
        </main>
      </div>
    </div>
  );
}
