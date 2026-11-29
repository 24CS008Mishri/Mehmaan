'use client';

import { useEffect, useRef, useState } from 'react';
import { storeReducer, useStore, type StoreAction } from '../lib/store';
import { handleUtterance, type AgentResult } from '../lib/voice/agent';
import { interpretUtterance, type ParsedRequest } from '../lib/voice/parse';
import { menu } from '../workflows/guest-data/room-service-menu';
import { rooms, type Room } from '../workflows/guest-data/property-guide';
import { languages, speechLocale, type Language } from '../workflows/requests';
import type { Cmd, Phase } from '../workflows/robotics/delivery-controller';
import GuestVoiceInput from './GuestVoiceInput';
import { matchingVoice, replyLocales, speak } from './replySpeech';
import RobotViewport, { type EngineState, type SimHandle } from './RobotViewport';

type Tab = 'Front desk' | 'Fleet' | 'Deliveries' | 'Escalations';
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
const tabs: Tab[] = ['Front desk', 'Fleet', 'Deliveries', 'Escalations'];
const icons = [
  'M12 18v4m-4 0h8M5 11v1a7 7 0 0 0 14 0v-1M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z',
  'M4 8h16v11H4zM12 8V4M8 13h.01M16 13h.01M8 16h8',
  'M4 7l8-4 8 4v10l-8 4-8-4zm0 0l8 4 8-4m-8 4v10',
  'M12 9v4m0 4h.01M3 19l9-15 9 15z',
];

export default function FrontDesk() {
  const { state, dispatch, hydrated } = useStore();
  const currentState = useRef(state);
  const [tab, setTab] = useState<Tab>('Front desk');
  const [navigation, setNavigation] = useState(true);
  const [language, setLanguage] = useState<Language>('en-IN');
  const [room, setRoom] = useState<Room | ''>('');
  const [reply, setReply] = useState<Reply>();
  const [muted, setMuted] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [pending, setPending] = useState('');
  const [listening, setListening] = useState(false);
  const [sim, setSim] = useState<SimHandle>();
  const [active, setActive] = useState<{ id: string | null; phase: Phase | 'IDLE' }>({ id: null, phase: 'IDLE' });
  const snapshot = useRef<EngineState | undefined>(undefined);
  const sent = useRef(new Set<string>());
  const nextHistoryId = useRef(0);

  useEffect(() => { currentState.current = state; }, [state]);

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

  function submit(text: string) {
    const clean = text.trim().slice(0, 500);
    if (!hydrated || !clean) return;
    const input = interpretUtterance(clean);
    const spokenRoom = rooms.find((available) => available === input.request.room);
    const resume = input.isRoomOnly && spokenRoom && pending;
    const effectiveText = resume ? pending : clean;
    const parsed = resume ? interpretUtterance(effectiveText).request : input.request;
    const outcome = handleUtterance(effectiveText, {
      state: currentState.current,
      dispatch: apply,
      snapshot: snapshot.current,
      room: resume ? spokenRoom : room,
      send: sim ? (command: Cmd) => {
        sim.send(command);
        if (command.cmd === 'dispatch') sent.current.add(command.task_id);
      } : undefined,
    });
    const amended = outcome.actions.some((action) => action.type === 'sim' && action.command.cmd === 'amend');
    if (spokenRoom && (parsed.intent !== 'change_room' || amended)) setRoom(spokenRoom);
    if (parsed.intent === 'order' && !room && !spokenRoom && !input.mentionedRooms.length) {
      setPending(effectiveText);
    } else if (!input.isRoomOnly || resume) {
      setPending('');
    }

    const entry = { id: nextHistoryId.current++, text: clean, language: parsed.language, intent: parsed.intent };
    setHistory((previous) => [entry, ...previous].slice(0, 5));
    const answer = { reply: outcome.reply, replyLang: outcome.replyLang };
    setReply(answer);
    if (!muted) speak(answer.reply, answer.replyLang);
  }

  function updateRobot(engine: EngineState) {
    snapshot.current = engine;
    const { current_task: id, phase } = engine.robot;
    setActive((current) => current.id === id && current.phase === phase ? current : { id, phase });
    if (!hydrated) return;
    for (const order of currentState.current.orders) {
      const task = engine.tasks[order.id];
      if (!task || order.phase === task.phase || order.phase === 'RECALLED') continue;
      apply({ type: 'UPDATE_ORDER', id: order.id, changes: { phase: task.phase } });
    }
  }

  const openCases = state.escalations.filter((row) => row.status !== 'Resolved').length;
  const activeDelivery = state.orders.find((row) => row.id === active.id);
  const counts = [null, 1, state.orders.length, openCases];
  const replyVoice = reply && matchingVoice(voices, reply.replyLang);

  return (
    <div className="ops-container">
      <div className={navigation ? 'ops-shell ops-shell-sidebar' : 'ops-shell'}>
        {navigation && <aside className="ops-sidebar" id="ops-navigation">
          <div className="ops-brand"><span className="ops-brand-mark" aria-hidden="true">M</span>Mehmaan</div>
          <nav className="ops-nav" aria-label="Operations">
            {tabs.map((label, index) => <button key={label} type="button" onClick={() => setTab(label)} aria-current={tab === label ? 'page' : undefined}>
              <svg className="ops-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[index]} /></svg>
              {label}{counts[index] !== null && <span className="ops-nav-count">{counts[index]}</span>}
            </button>)}
          </nav>
        </aside>}

        <main className="ops-main">
          <header className="ops-toolbar">
            <button type="button" className="btn btn-secondary btn-icon" onClick={() => setNavigation(!navigation)}
              aria-label={navigation ? 'Hide menu' : 'Show menu'} aria-expanded={navigation} aria-controls={navigation ? 'ops-navigation' : undefined}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            </button>
            {!navigation && <strong>Mehmaan</strong>}
          </header>

          <div className="ops-section-head"><h1>{tab}</h1></div>

          {tab === 'Front desk' && <section className="ops-panel ops-robot">
            <div className="ops-robot-heading"><strong>Guest request</strong></div>
            <div className="ops-cards">
              <div className="field">
                <label htmlFor="language">Language</label>
                <select className="input" id="language" value={language} disabled={!hydrated || listening} onChange={(event) => setLanguage(event.target.value as Language)}>
                  {Object.entries(languages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="room">Room</label>
                <select className="input" id="room" value={room} disabled={!hydrated || listening} onChange={(event) => setRoom(event.target.value as Room | '')}>
                  <option value="">Choose a room or say its number</option>
                  {rooms.map((value) => <option key={value}>{value}</option>)}
                </select>
              </div>
            </div>
            <GuestVoiceInput locale={speechLocale(language)} disabled={!hydrated} onSubmit={submit} onListening={setListening} />
            {pending && room && <button type="button" className="btn btn-secondary" disabled={listening}
              onClick={() => submit(room)}>Use room {room}</button>}
            <section className="ops-panel ops-robot" aria-labelledby="reply-title">
              <div className="ops-toolbar" style={{ marginBottom: 0 }}>
                <strong id="reply-title">Reply</strong>
                <button type="button" className="btn btn-secondary" aria-pressed={muted} aria-label="Mute voice output"
                  onClick={() => {
                    if (!muted) window.speechSynthesis?.cancel();
                    setMuted(!muted);
                  }}>
                  {muted ? 'Muted' : 'Mute'}
                </button>
                {reply && replyVoice && <button type="button" className="btn btn-secondary" disabled={muted}
                  onClick={() => speak(reply.reply, reply.replyLang)}>Replay reply</button>}
              </div>
              <div aria-live="polite" lang={reply ? replyLocales[reply.replyLang] : undefined}
                style={{ fontSize: '1.25rem', lineHeight: 1.5 }}>
                {reply?.reply}
              </div>
              {reply && !replyVoice && <small className="text-muted">
                No {languageLabels[reply.replyLang]} voice is available in this browser.
              </small>}
            </section>
            {history.length > 0 && <div className="ops-panel ops-table">
              <table className="table">
                <caption>Last 5 utterances</caption>
                <thead><tr><th>Utterance</th><th>Detected language</th><th>Parsed intent</th></tr></thead>
                <tbody>{history.map((entry) => <tr key={entry.id}>
                  <td>{entry.text}</td><td>{languageLabels[entry.language]}</td><td>{entry.intent}</td>
                </tr>)}</tbody>
              </table>
            </div>}
          </section>}

          <section style={tab !== 'Fleet' ? { display: 'none' } : undefined} className="ops-panel ops-robot">
            <div className="ops-robot-heading"><strong>Robot 1</strong><span>{sim ? phaseLabels[active.phase] : 'Connecting'}</span></div>
            <RobotViewport onReady={setSim} onState={updateRobot} />
            {activeDelivery && <div>Room {activeDelivery.room} · {displayItems(activeDelivery.items)}</div>}
            {(active.phase === 'COLLECTING' || active.phase === 'ARRIVED') && <button type="button" className="btn btn-secondary" onClick={() => sim?.confirm()}>
              {active.phase === 'COLLECTING' ? 'Confirm bin loaded' : 'Confirm items collected'}
            </button>}
          </section>

          {tab === 'Deliveries' && <section className="ops-panel ops-table">
            {state.orders.length ? <table className="table">
              <thead><tr><th>Room</th><th>Items</th><th>Status</th></tr></thead>
              <tbody>{[...state.orders].reverse().map((row) => <tr key={row.id}>
                <td>{row.room}</td><td>{displayItems(row.items)}</td><td>
                  <span className="tag tag-neutral">{phaseLabels[row.phase as keyof typeof phaseLabels] ?? row.phase}</span>
                </td>
              </tr>)}</tbody>
            </table> : <div className="ops-empty">No deliveries yet.</div>}
          </section>}

          {tab === 'Escalations' && <section className="ops-panel ops-table">
            {state.escalations.length ? <table className="table">
              <thead><tr><th>Room</th><th>Guest request</th><th>Status</th></tr></thead>
              <tbody>{[...state.escalations.entries()].reverse().map(([index, row]) => <tr key={index}>
                <td>{row.room || 'Unknown'}</td><td>{row.originalText}</td><td>
                  {row.status === 'Resolved' ? <span className="tag tag-neutral">Resolved</span> :
                    <button className="btn btn-secondary" onClick={() => apply({
                      type: 'UPDATE_ESCALATION', index, changes: { status: 'Resolved' },
                    })}>Mark resolved</button>}
                </td>
              </tr>)}</tbody>
            </table> : <div className="ops-empty">No requests waiting for staff.</div>}
          </section>}
        </main>
      </div>
    </div>
  );
}
