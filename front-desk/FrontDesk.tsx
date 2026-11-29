'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import RobotViewport, { type EngineState, type SimHandle } from './RobotViewport';
import type { Phase } from '../workflows/robotics/delivery-controller';
import { interpret, isRoom, items, languages, rooms, speechLocale, type Item, type Language, type Room } from '../workflows/requests';

type Recognition = {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};
type Delivery = { id: string; room: Room; items: Item[]; phase: Phase };
type Escalation = { id: string; room?: Room; text: string; resolved: boolean };
type Records = { deliveries: Delivery[]; escalations: Escalation[] };
type Tab = 'Front desk' | 'Fleet' | 'Deliveries' | 'Escalations';

const storageKey = 'mehmaan.front-desk.v1';
const initialRecords: Records = { deliveries: [], escalations: [] };
const messages = {
  'en-IN': {
    room: 'Which room should I send this to?',
    roomSelected: (room: Room) => `Room ${room} selected.`,
    invalid: 'Please choose room 1002, 2013, 3014, or 3005.',
    queued: (room: Room) => `I’ve queued your delivery to room ${room}. Staff will load the robot at the front desk.`,
    escalated: 'I’ve passed your request to the front desk for a staff member to review.',
  },
  'hi-IN': {
    room: 'यह किस कमरे में भेजना है?',
    roomSelected: (room: Room) => `कमरा ${room} चुन लिया है।`,
    invalid: 'कृपया कमरा 1002, 2013, 3014 या 3005 चुनें।',
    queued: (room: Room) => `कमरा ${room} के लिए आपकी डिलीवरी दर्ज है। रिसेप्शन पर स्टाफ रोबोट में सामान रखेगा।`,
    escalated: 'मैंने आपका अनुरोध रिसेप्शन की टीम को भेज दिया है।',
  },
  'gu-IN': {
    room: 'આ કયા રૂમમાં મોકલવું છે?',
    roomSelected: (room: Room) => `રૂમ ${room} પસંદ કર્યો છે.`,
    invalid: 'કૃપા કરીને રૂમ 1002, 2013, 3014 અથવા 3005 પસંદ કરો.',
    queued: (room: Room) => `રૂમ ${room} માટે તમારી ડિલિવરી નોંધાઈ ગઈ છે. રિસેપ્શન પર સ્ટાફ રોબોટમાં સામાન મૂકશે.`,
    escalated: 'મેં તમારી વિનંતી રિસેપ્શનની ટીમને મોકલી છે.',
  },
  hinglish: {
    room: 'किस room में भेजना है?',
    roomSelected: (room: Room) => `Room ${room} select हो गया है।`,
    invalid: 'Please room 1002, 2013, 3014 या 3005 चुनिए।',
    queued: (room: Room) => `Room ${room} की delivery queue में है। Front desk पर staff robot में सामान रखेगा।`,
    escalated: 'मैंने आपकी request front desk की team को भेज दी है।',
  },
};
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

function loadRecords(): Records {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Records | null;
    if (!saved || !Array.isArray(saved.deliveries) || !Array.isArray(saved.escalations)) return initialRecords;
    return {
      deliveries: saved.deliveries.filter((row) => isRoom(row.room)).map((row) => ({
        ...row,
        phase: ['DONE', 'AT_DESK'].includes(row.phase) ? row.phase
          : ['RETURNING', 'PARKING'].includes(row.phase) ? 'DONE' : 'QUEUED',
      })),
      escalations: saved.escalations,
    };
  } catch {
    return initialRecords;
  }
}

export default function FrontDesk({ optionalKeySet }: { optionalKeySet: boolean }) {
  const [records, setRecords] = useState<Records>(initialRecords);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>('Front desk');
  const [navigation, setNavigation] = useState(true);
  const [language, setLanguage] = useState<Language>('en-IN');
  const [room, setRoom] = useState<Room | ''>('');
  const [text, setText] = useState('');
  const [pending, setPending] = useState<Item[]>([]);
  const [reply, setReply] = useState('');
  const [voiceError, setVoiceError] = useState('');
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sim, setSim] = useState<SimHandle>();
  const [active, setActive] = useState<{ id: string | null; phase: Phase | 'IDLE' }>({ id: null, phase: 'IDLE' });
  const recognition = useRef<Recognition | null>(null);
  const dispatched = useRef(new Set<string>());
  const submitting = useRef(false);
  const spokenLocale = speechLocale(language);

  useEffect(() => {
    setRecords(loadRecords());
    setLoaded(true);
    return () => recognition.current?.abort();
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(storageKey, JSON.stringify(records)); } catch {
      setVoiceError('Requests are available in this tab. Browser storage is unavailable.');
    }
  }, [loaded, records]);

  useEffect(() => {
    if (!sim) return;
    for (const row of records.deliveries) {
      if (row.phase !== 'QUEUED' || dispatched.current.has(row.id)) continue;
      sim.send({ cmd: 'dispatch', task_id: row.id, room: row.room, items: row.items });
      dispatched.current.add(row.id);
    }
  }, [records.deliveries, sim]);

  function speak(message: string) {
    if (!('speechSynthesis' in window)) return;
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.lang = spokenLocale;
    const voices = speechSynthesis.getVoices();
    utterance.voice = voices.find((voice) => voice.lang.toLowerCase() === spokenLocale.toLowerCase())
      ?? voices.find((voice) => voice.lang.toLowerCase().startsWith(spokenLocale.slice(0, 2))) ?? null;
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  }

  function answer(message: string) {
    setReply(message);
    speak(message);
  }

  async function submit(utterance: string) {
    const clean = utterance.trim().slice(0, 500);
    if (!clean || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setText('');
    try {
      const instruction = interpret(clean);
      const selectedRoom = instruction.room || room;
      if (instruction.invalidRoom && (instruction.items.length || instruction.isNumberOnly || pending.length) && !instruction.isComplaint) {
        if (instruction.items.length) setPending(instruction.items);
        setRoom('');
        answer(messages[language].invalid);
        return;
      }
      if (instruction.room) setRoom(instruction.room);
      if (instruction.isRoomOnly && instruction.room && !pending.length) {
        answer(messages[language].roomSelected(instruction.room));
        return;
      }
      let requested = instruction.isRoomOnly ? pending : instruction.items;
      if (!requested.length && !instruction.isComplaint && !instruction.invalidRoom && optionalKeySet) {
        const response = await fetch('/api/interpret', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: clean }),
        }).catch(() => null);
        const result = response?.ok ? await response.json().catch(() => null) : null;
        if (Array.isArray(result?.items)) requested = items.filter((item) => result.items.includes(item));
      }
      if (requested.length && !selectedRoom) {
        setPending(requested);
        answer(messages[language].room);
        return;
      }
      setPending([]);
      const id = crypto.randomUUID();
      if (requested.length && selectedRoom) {
        setRecords((current) => ({
          ...current,
          deliveries: [...current.deliveries, { id, room: selectedRoom, items: requested, phase: 'QUEUED' }],
        }));
        answer(messages[language].queued(selectedRoom));
      } else {
        setRecords((current) => ({
          ...current,
          escalations: [...current.escalations, { id, room: instruction.invalidRoom ? undefined : selectedRoom || undefined, text: clean, resolved: false }],
        }));
        answer(messages[language].escalated);
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function toggleMic() {
    if (recognition.current) {
      recognition.current.abort();
      return;
    }
    setVoiceError('');
    const browser = window as Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceError('Speech recognition is unavailable in this browser. Type your request below.');
      return;
    }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    const listener = new SpeechRecognition();
    recognition.current = listener;
    listener.lang = spokenLocale;
    listener.onresult = (event) => { void submit(event.results[0][0].transcript); };
    listener.onerror = ({ error }) => {
      if (error !== 'aborted') setVoiceError(`Speech recognition failed (${error}). You can type your request.`);
    };
    listener.onend = () => {
      recognition.current = null;
      setListening(false);
    };
    try {
      listener.start();
      setListening(true);
    } catch {
      recognition.current = null;
      setVoiceError('The microphone could not start. You can type your request.');
    }
  }

  function updateRobot(state: EngineState) {
    const { current_task: id, phase } = state.robot;
    setActive((current) => current.id === id && current.phase === phase ? current : { id, phase });
    setRecords((current) => {
      const changed = current.deliveries.some((row) => state.tasks[row.id] && state.tasks[row.id].phase !== row.phase);
      if (!changed) return current;
      return { ...current, deliveries: current.deliveries.map((row) => {
        const task = state.tasks[row.id];
        return task && task.phase !== row.phase ? { ...row, phase: task.phase } : row;
      }) };
    });
  }

  const openCases = records.escalations.filter((row) => !row.resolved).length;
  const activeDelivery = records.deliveries.find((row) => row.id === active.id);
  const counts = [null, 1, records.deliveries.length, openCases];

  function sendTyped(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(text);
  }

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
            <span className="tag tag-neutral" style={{ marginLeft: 'auto' }}>{optionalKeySet ? 'OpenRouter enabled' : 'OpenRouter key not set'}</span>
          </header>

          <div className="ops-section-head"><h1>{tab}</h1></div>

          {tab === 'Front desk' && <section className="ops-panel ops-robot">
            <div className="ops-robot-heading"><strong>Guest request</strong></div>
            <div className="ops-cards">
              <div className="field">
                <label htmlFor="language">Language</label>
                <select className="input" id="language" value={language} disabled={busy || listening} onChange={(event) => setLanguage(event.target.value as Language)}>
                  {Object.entries(languages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="room">Room</label>
                <select className="input" id="room" value={room} disabled={busy || listening} onChange={(event) => setRoom(event.target.value as Room | '')}>
                  <option value="">Choose a room or say its number</option>
                  {rooms.map((value) => <option key={value}>{value}</option>)}
                </select>
              </div>
            </div>
            <button type="button" className="btn btn-primary" onClick={toggleMic} disabled={busy} aria-pressed={listening}>
              {listening ? 'Stop listening' : 'Speak your request'}
            </button>
            <form className="field" onSubmit={sendTyped}>
              <label htmlFor="request">Type a request</label>
              <div className="ops-toolbar" style={{ marginBottom: 0 }}>
                <input className="input" id="request" value={text} maxLength={500} style={{ flex: '1 1 240px' }}
                  onChange={(event) => setText(event.target.value)} />
                <button className="btn btn-secondary" disabled={!text.trim() || busy || listening}>Send</button>
                {!!pending.length && room && <button type="button" className="btn btn-secondary" disabled={busy || listening} onClick={() => void submit(room)}>Use room {room}</button>}
              </div>
            </form>
            {voiceError && <div role="status">{voiceError}</div>}
            <div aria-live="polite">{busy ? 'Processing request…' : reply}</div>
            {reply && !busy && <button type="button" className="btn btn-secondary" onClick={() => speak(reply)}>Replay reply</button>}
          </section>}

          <section style={tab !== 'Fleet' ? { display: 'none' } : undefined} className="ops-panel ops-robot">
            <div className="ops-robot-heading"><strong>Robot 1</strong><span>{sim ? phaseLabels[active.phase] : 'Connecting'}</span></div>
            <RobotViewport onReady={setSim} onState={updateRobot} />
            {activeDelivery && <div>Room {activeDelivery.room} · {activeDelivery.items.join(', ')}</div>}
            {(active.phase === 'COLLECTING' || active.phase === 'ARRIVED') && <button type="button" className="btn btn-secondary" onClick={() => sim?.confirm()}>
              {active.phase === 'COLLECTING' ? 'Confirm bin loaded' : 'Confirm items collected'}
            </button>}
          </section>

          {tab === 'Deliveries' && <section className="ops-panel ops-table">
            {records.deliveries.length ? <table className="table">
              <thead><tr><th>Room</th><th>Items</th><th>Status</th></tr></thead>
              <tbody>{[...records.deliveries].reverse().map((row) => <tr key={row.id}>
                <td>{row.room}</td><td>{row.items.join(', ')}</td><td><span className="tag tag-neutral">{phaseLabels[row.phase]}</span></td>
              </tr>)}</tbody>
            </table> : <div className="ops-empty">No deliveries yet.</div>}
          </section>}

          {tab === 'Escalations' && <section className="ops-panel ops-table">
            {records.escalations.length ? <table className="table">
              <thead><tr><th>Room</th><th>Guest request</th><th>Status</th></tr></thead>
              <tbody>{[...records.escalations].reverse().map((row) => <tr key={row.id}>
                <td>{row.room ?? 'Unknown'}</td><td>{row.text}</td><td>
                  {row.resolved ? <span className="tag tag-neutral">Resolved</span> : <button className="btn btn-secondary" onClick={() => {
                    setRecords((current) => ({ ...current, escalations: current.escalations.map((entry) => entry.id === row.id ? { ...entry, resolved: true } : entry) }));
                  }}>Mark resolved</button>}
                </td>
              </tr>)}</tbody>
            </table> : <div className="ops-empty">No requests waiting for staff.</div>}
          </section>}
        </main>
      </div>
    </div>
  );
}
