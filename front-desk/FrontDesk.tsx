'use client';
// @refresh reset

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { orderPhase, useStore, type Order } from '../lib/store';
import { guestOrders, guestOrderStatus } from '../lib/guest-tracking';
import { belongsToStay, chargeForOrder, currentStay, type BillLine } from '../lib/billing';
import { displayOrderItems, robotRoster } from '../lib/order-details';
import { inventoryFor, lineTotal, orderCatalog, orderLines } from '../lib/inventory';
import { handleUtterance, type AgentResult } from '../lib/voice/agent';
import { interpretUtterance, normalize, type ParsedRequest } from '../lib/voice/parse';
import { isParsedRequest } from '../lib/voice/request-schema';
import { inventoryCommand, type CreationQuestion, type InventoryCommand } from '../lib/voice/inventory-command';
import { isInventoryMeaning, resolveInventoryMeaning } from '../lib/voice/inventory-meaning';
import { rooms, type Room } from '../workflows/guest-data/property-guide';
import { languages, speechLocale, type Language } from '../workflows/requests';
import { FleetSimulations, OrderQueue, orderStatus, RobotFleet } from './DeliveryOperations';
import GuestDeliveryTracker from './GuestDeliveryTracker';
import { CashConfirmations, ChargeStatus, Checkout, OrderPayment, RoomBill } from './RoomBilling';
import Accounting from './Accounting';
import InventoryOperations, { InventoryVoicePreview } from './InventoryOperations';
import GuestMenu, { OrderReview } from './GuestMenu';
import GuestVoiceInput, { voiceModeLabels, type VoiceInputMode } from './GuestVoiceInput';
import VoiceRequestInput from './VoiceRequestInput';
import { matchingVoice, replyLocales, stopBrowserSpeech } from './replySpeech';
import { useSarvamPlayback } from './useSarvamPlayback';
import { useFleet } from './useFleet';

type View = 'Guest' | 'Staff';
type HistoryEntry = Pick<ParsedRequest, 'intent' | 'language'> & { id: number; text: string };
type Reply = Pick<AgentResult, 'reply' | 'replyLang'>;
type VoiceConversation = {
  pending?: { text: string; parsed: ParsedRequest };
  turn?: { request: string; answer: Reply; sarvam: boolean };
};

const languageLabels: Record<ParsedRequest['language'], string> = {
  english: 'English', hindi: 'Hindi', gujarati: 'Gujarati', hinglish: 'Hinglish', unknown: 'Unknown',
};
const navigationItems = [
  { id: 'voice', label: 'Front desk', icon: 'M12 18v4m-4 0h8M5 11v1a7 7 0 0 0 14 0v-1M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z' },
  { id: 'menu', label: 'Menu', icon: 'M5 4h14v16H5zm3 4h8m-8 4h8m-8 4h5' },
  { id: 'queue', label: 'Order Queue', icon: 'M5 5h14v14H5zM8 9h8m-8 3h8m-8 3h5' },
  { id: 'fleet', label: 'Fleet', icon: 'M4 8h16v11H4zM12 8V4M8 13h.01M16 13h.01M8 16h8' },
  { id: 'orders', label: 'Orders', icon: 'M4 7l8-4 8 4v10l-8 4-8-4zm0 0l8 4 8-4m-8 4v10' },
  { id: 'bill', label: 'Room bill', icon: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3 5h6m-6 4h6m-6 4h3' },
  { id: 'checkout', label: 'Checkout', icon: 'M11 5H5v14h6m-2-7h11m-4-4 4 4-4 4' },
  { id: 'cash', label: 'Cash confirmations', icon: 'M3 6h18v12H3zm9 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6z' },
  { id: 'accounting', label: 'Accounting', icon: 'M5 4h14v16H5zm3 4h8m-8 4h3m2 0h3m-8 4h3m2 0h3' },
  { id: 'escalations', label: 'Escalations', icon: 'M12 9v4m0 4h.01M3 19l9-15 9 15z' },
  { id: 'stock', label: 'Stock', icon: 'M3 6h18v4H3zm2 4v10h14V10M10 14h4' },
] as const;
type Tab = (typeof navigationItems)[number]['id'];

export default function FrontDesk({ offlineDemo }: { offlineDemo: boolean }) {
  const { state, dispatch: apply, getState, hydrated, storageIssue } = useStore();
  const fleet = useFleet();
  const search = useSearchParams();
  const view: View = search.get('view') === 'guest' ? 'Guest' : 'Staff';
  const [navigationOpen, setNavigationOpen] = useState(true);
  const [voiceMode, setVoiceMode] = useState<VoiceInputMode>('wispr');
  const [sarvamConfigured, setSarvamConfigured] = useState(false);
  const [sarvamStatusError, setSarvamStatusError] = useState(false);
  const [understanding, setUnderstanding] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState('');
  const [speechFailed, setSpeechFailed] = useState(false);
  const [language, setLanguage] = useState<Language>('en-IN');
  const [staffRoom, setStaffRoom] = useState<Room | ''>('');
  const guestRoom = rooms.find((available) => available === search.get('room')) ?? '';
  const room = view === 'Staff' ? staffRoom : guestRoom;
  const [conversations, setConversations] = useState<Partial<Record<View, VoiceConversation>>>({});
  const conversation = conversations[view];
  const pending = conversation?.pending;
  const turn = conversation?.turn;
  const reply = turn?.answer;
  const [draft, setDraft] = useState<Order>();
  const [inventoryPreview, setInventoryPreview] = useState<{
    command: Extract<InventoryCommand, { kind: 'preview' | 'create' }>; transcript: string;
  }>();
  const [inventoryQuestion, setInventoryQuestion] = useState<{ pending: CreationQuestion; transcript: string }>();
  const [existingItem, setExistingItem] = useState<string>();
  const [itemLink, setItemLink] = useState<{ id: string; at: number }>();
  const stockRequest = useRef<AbortController | null>(null);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [listening, setListening] = useState(false);
  const [simRequested, setSimRequested] = useState(view === 'Staff' &&
    (search.get('tab') === 'fleet' || search.get('tab') === 'queue'));
  const nextHistoryId = useRef(0);
  const understandingRequest = useRef<AbortController | null>(null);
  const { play, stop: stopPlayback, playing: playingReply } = useSarvamPlayback();
  const handleListening = useCallback((active: boolean) => {
    if (active) stopPlayback();
    setListening(active);
  }, [stopPlayback]);

  function setGuestContext(key: 'room' | 'order' | 'payment', value: string) {
    const params = new URLSearchParams(window.location.search);
    const previous = params.get(key);
    if (value) params.set(key, value);
    else params.delete(key);
    if (key === 'room' && params.get('room') !== previous) {
      params.delete('order');
      params.delete('payment');
    }
    window.history.replaceState(null, '', `?${params.toString()}`);
  }

  function setRoom(value: Room | '') {
    if (view === 'Staff') setStaffRoom(value);
    else setGuestContext('room', value);
  }

  function confirmOrder(order: Order, lines: BillLine[]) {
    const created = apply({
      type: 'PLACE_ORDER', order: { ...order, createdAt: new Date().toISOString() }, expectedLines: lines,
    });
    if (!created) {
      setVoiceNotice('The menu or stock changed. Review the current order before confirming.');
      return;
    }
    setDraft(undefined);
    setGuestContext('room', order.room);
    if (chargeForOrder(getState().billing, order.id)?.status === 'choice') setGuestContext('payment', order.id);
    else setVoiceNotice('Complimentary order received. Staff can assign it now.');
  }

  function reviewMenuOrder(units: string[]) {
    const lines = orderLines(inventoryFor(getState()), units);
    if (!guestRoom || !lines) return;
    setDraft({
      id: crypto.randomUUID(), room: guestRoom, stayId: currentStay(getState().billing, guestRoom).id,
      items: units, lines, total: lineTotal(lines) / 100,
      phase: 'QUEUED', eta: '—', createdAt: new Date().toISOString(),
    });
  }
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/status', { cache: 'no-store', signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Voice status unavailable');
        return response.json();
      })
      .then((status) => {
        if (controller.signal.aborted) return;
        if (status?.sarvam === true) setSarvamConfigured(true);
        else if (status?.error !== 'key_not_set') setSarvamStatusError(true);
      })
      .catch(() => { if (!controller.signal.aborted) setSarvamStatusError(true); });
    return () => controller.abort();
  }, []);

  useEffect(() => () => understandingRequest.current?.abort(), [view, voiceMode]);
  const stockContext = view === 'Staff' && ['stock', 'voice', null].includes(search.get('tab'));
  useEffect(() => () => {
    stockRequest.current?.abort();
    stockRequest.current = null;
  }, [stockContext, voiceMode]);

  useEffect(() => {
    const synthesis = window.speechSynthesis;
    if (!synthesis || !window.SpeechSynthesisUtterance) return;
    const refreshVoices = () => {
      try { setVoices(synthesis.getVoices()); } catch { setVoices([]); }
    };
    synthesis.addEventListener('voiceschanged', refreshVoices);
    refreshVoices();
    return () => {
      synthesis.removeEventListener('voiceschanged', refreshVoices);
      stopBrowserSpeech();
    };
  }, []);

  async function submit(text: string, inventoryOnly = false) {
    const clean = text.trim().slice(0, 500);
    if (!hydrated || !clean) return;
    setVoiceNotice('');
    const assignmentCommand = /^(?:please )?(?:dispatch|assign) (?:the )?(?:order|delivery)(?:(?: (?:for|to|in))? (room\b.*))?$/u.exec(normalize(clean));
    if (!inventoryOnly && assignmentCommand) {
      const parsed = interpretUtterance(clean);
      const destination = assignmentCommand[1]
        ? parsed.mentionedRooms.length === 1 && parsed.request.room
        : room;
      const respond = (reply: string) => publishReply(clean, { reply, replyLang: 'english' }, false);
      if (view !== 'Staff') return respond('Staff assign deliveries from the order queue.');
      if (!destination) return respond('Choose a room or say “Dispatch the order for room 2013.”');
      const live = getState();
      const waiting = live.orders.filter((order) => order.room === destination &&
        orderPhase(order.phase) === 'QUEUED' && !order.assignment &&
        chargeForOrder(live.billing, order.id)?.status !== 'choice');
      if (!waiting.length) return respond(`No order for room ${destination} is ready to assign.`);
      if (waiting.length > 1) return respond(`Room ${destination} has multiple waiting orders. Select one in Order Queue.`);
      const controller = new AbortController();
      understandingRequest.current?.abort();
      understandingRequest.current = controller;
      setSimRequested(true);
      setUnderstanding(true);
      try {
        const { result, robot } = await fleet.assignAvailable(waiting[0].id, controller.signal);
        if (controller.signal.aborted) return;
        if (result === 'accepted') respond(`${robot} accepted the order for room ${destination}. Confirm the bin is loaded in Order Queue before it leaves.`);
        else if (result === 'interrupted') respond('The robot did not confirm the assignment. Check recovery in Order Queue.');
        else respond('The order could not be assigned. Check robot availability and the order in Order Queue.');
      } finally {
        if (understandingRequest.current === controller) {
          understandingRequest.current = null;
          setUnderstanding(false);
        }
      }
      return;
    }
    const liveInventory = inventoryFor(getState());
    if (view === 'Staff' && !stockRequest.current && !inventoryPreview) {
      const question = inventoryQuestion;
      let command = inventoryCommand(clean, liveInventory, question?.pending);
      const names = orderCatalog(liveInventory);
      if (inventoryOnly && sarvamConfigured && !question && (!command ||
          command.kind === 'ask' && !command.pending.draft.name ||
          command.kind === 'read' && /^(?:Specify|Which item|What selling)/u.test(command.reply))) {
        const controller = new AbortController();
        stockRequest.current = controller;
        setUnderstanding(true);
        try {
          const response = await fetch('/api/inventory-understand', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: clean, catalog: names.map(({ id, englishName, hindiName, aliases, unit }) =>
              ({ id, englishName, hindiName, aliases, unit })) }),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          });
          const value: unknown = await response.json();
          if (response.ok && isInventoryMeaning(value)) command = resolveInventoryMeaning(value, clean, inventoryFor(getState())) ?? command;
        } catch { /* Keep the offline interpretation. */ }
        finally {
          if (stockRequest.current === controller) stockRequest.current = null;
          setUnderstanding(false);
        }
        if (controller.signal.aborted) return;
      }
      const transcript = question ? `${question.transcript}\n${clean}` : clean;
      if (command?.kind === 'preview' || command?.kind === 'create') {
        setInventoryQuestion(undefined);
        setExistingItem(undefined);
        setInventoryPreview({ command, transcript });
        if (!inventoryOnly) publishReply(clean, {
          reply: 'Review the proposed inventory changes before confirming.',
          replyLang: 'english',
        }, false);
        return;
      }
      if (command?.kind === 'ask') {
        setInventoryQuestion({ pending: command.pending, transcript });
        setExistingItem(undefined);
        if (inventoryOnly) setVoiceNotice(command.reply);
        else publishReply(clean, { reply: command.reply, replyLang: 'english' }, false);
        return;
      }
      if (command?.kind === 'read') {
        setInventoryQuestion(undefined);
        setExistingItem(command.existingId);
        const answer: Reply = { reply: command.reply, replyLang: 'english' };
        publishReply(clean, answer, false);
        return;
      }
    }
    if (inventoryOnly && (stockRequest.current || inventoryPreview)) return;
    const names = orderCatalog(liveInventory);
    const input = interpretUtterance(clean, names);
    if (inventoryOnly && input.request.intent !== 'staff_stock') {
      setVoiceNotice('Try “Add 20 cups of chai” or ask which items are running low.');
      return;
    }
    const spokenRoom = rooms.find((available) => available === input.request.room);
    const resume = input.isRoomOnly && spokenRoom && pending;
    const effectiveText = resume ? resume.text : clean;
    let parsed = resume ? resume.parsed : input.request;
    let useSarvam = sarvamConfigured && (!inventoryOnly || voiceMode === 'sarvam');
    if (useSarvam && !input.isRoomOnly) {
      understandingRequest.current?.abort();
      const controller = new AbortController();
      understandingRequest.current = controller;
      setUnderstanding(true);
      try {
        const response = await fetch('/api/understand', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: effectiveText, catalog: names.map(({ id, englishName, hindiName, aliases, unit }) =>
            ({ id, englishName, hindiName, aliases, unit })) }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        const result: unknown = await response.json();
        if (response.ok && response.headers.get('x-mehmaan-understanding') === 'sarvam' &&
            isParsedRequest(result, orderCatalog(inventoryFor(getState())))) {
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
      if (!useSarvam) setVoiceNotice('Sarvam understanding was unavailable. Used local parsing.');
    }
    const escalationIndex = getState().escalations.length;
    const outcome = handleUtterance(effectiveText, {
      state: getState(),
      dispatch: apply,
      parsedRequest: parsed,
      staffMode: view === 'Staff',
      reviewOrder: view === 'Guest',
      room: resume ? spokenRoom : room,
      send: fleet.send,
    });
    const escalation = getState().escalations[escalationIndex];
    if (escalation && sarvamConfigured && parsed.language !== 'english' && parsed.language !== 'unknown') {
      void fetch('/api/escalation-translation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: escalation.originalText, language: parsed.language }),
      }).then(async (response) => {
        if (!response.ok) return;
        const { translation } = await response.json();
        const current = getState().escalations[escalationIndex];
        if (typeof translation !== 'string' || !translation.trim() ||
            current?.createdAt !== escalation.createdAt || current.originalText !== escalation.originalText) return;
        apply({ type: 'UPDATE_ESCALATION', index: escalationIndex, changes: { englishTranslation: translation } });
      }).catch(() => { /* Keep the offline translation. */ });
    }
    const amendment = outcome.actions.find((action) => action.type === 'store' && action.action.type === 'CHANGE_ROOM');
    const amended = amendment?.type === 'store' && amendment.action.type === 'CHANGE_ROOM' ? amendment.action.room : undefined;
    const resolvedRoom = rooms.find((available) => available === (amended || parsed.room)) ?? spokenRoom;
    if (resolvedRoom && (parsed.intent !== 'change_room' || (view === 'Staff' && amended))) setRoom(resolvedRoom);
    if (outcome.draft) setDraft({
      ...outcome.draft, lines: orderLines(inventoryFor(getState()), outcome.draft.items),
    });
    const needsRoom = parsed.intent === 'order' && !room && !resolvedRoom && !input.mentionedRooms.length;
    setConversations((previous) => ({
      ...previous,
      [view]: { ...previous[view], pending: needsRoom ? { text: effectiveText, parsed } :
        input.isRoomOnly && !resume ? previous[view]?.pending : undefined },
    }));

    const entry = { id: nextHistoryId.current++, text: clean, language: parsed.language, intent: parsed.intent };
    setHistory((previous) => [entry, ...previous].slice(0, 5));
    publishReply(clean, outcome, useSarvam);
  }

  function publishReply(request: string, { reply, replyLang }: Reply, sarvam: boolean) {
    const answer = { reply, replyLang };
    setConversations((previous) => ({
      ...previous,
      [view]: { ...previous[view], turn: { request, answer, sarvam } },
    }));
    setSpeechFailed(false);
    if (!mutedRef.current) play(answer, sarvam, useBrowserReply, () => setSpeechFailed(true));
  }

  function useBrowserReply() {
    setConversations((previous) => {
      const current = previous[view];
      if (!current?.turn) return previous;
      return { ...previous, [view]: { ...current, turn: { ...current.turn, sarvam: false } } };
    });
    setVoiceNotice('Sarvam playback was unavailable. Switched to browser speech.');
  }

  const staff = view === 'Staff';
  const navItems = navigationItems.filter(({ id }) => staff ? id !== 'bill' && id !== 'checkout' && id !== 'menu' :
    id === 'voice' || id === 'menu' || id === 'orders' || id === 'fleet' || id === 'bill' || id === 'checkout');
  const tab = navItems.find(({ id }) => id === search.get('tab'))?.id ?? 'voice';
  function tabHref(destination: Tab, dashboardView: View, paymentId?: string) {
    const params = new URLSearchParams(search.toString());
    params.set('tab', destination);
    params.set('view', dashboardView.toLowerCase());
    params.delete('stockOrder');
    if (paymentId) params.set('payment', paymentId);
    else params.delete('payment');
    return `?${params.toString()}`;
  }
  function goGuest(destination: Tab, paymentId?: string) {
    window.history.pushState(null, '', tabHref(destination, 'Guest', paymentId));
  }
  const openEscalations = state.escalations.filter(({ status }) => status !== 'Resolved').length;
  const navCounts: Partial<Record<Tab, number>> = {
    fleet: robotRoster.length, queue: state.orders.filter(({ id, phase }) =>
      orderPhase(phase) === 'QUEUED' && chargeForOrder(state.billing, id)?.status !== 'choice').length,
    cash: Object.values(state.billing?.attempts ?? {}).filter(({ method, status }) => method === 'cash' && status === 'pending').length,
    orders: state.orders.length, escalations: openEscalations,
    stock: Object.values(inventoryFor(state).items).filter(({ availability }) => availability !== 'archived').length,
  };
  const title = tab === 'voice' ? (staff ? 'Staff voice' : 'Guest requests')
    : !staff && tab === 'orders' ? 'My orders'
    : !staff && tab === 'fleet' ? 'My Fleet'
    : navigationItems.find(({ id }) => id === tab)?.label;
  const stockOrder = staff && tab === 'orders' ? search.get('stockOrder') : null;
  const visibleOrders = staff ? state.orders.filter(({ id }) => !stockOrder || id === stockOrder).reverse() :
    guestOrders(state.orders, room, state.billing);
  const paymentOrder = !staff && hydrated && state.orders.find((order) =>
    order.id === search.get('payment') && belongsToStay(state.billing, order, room));
  const paymentCharge = paymentOrder ? chargeForOrder(state.billing, paymentOrder.id) : undefined;
  const replyVoice = reply && matchingVoice(voices, reply.replyLang);
  const replayWithSarvam = turn?.sarvam ?? false;
  const voiceReply = <>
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
          onClick={() => {
            setSpeechFailed(false);
            play(reply, replayWithSarvam, useBrowserReply, () => setSpeechFailed(true));
          }}>Replay reply</button>}
      </div>
      {turn && <small className="text-muted">Request: {turn.request}</small>}
      <div aria-live="polite" lang={reply ? replyLocales[reply.replyLang] : undefined}
        style={{ fontSize: '1.25rem', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
        {reply?.reply ?? <small className="text-muted">Replies appear here after a request.</small>}
      </div>
      {reply && !replyVoice && !replayWithSarvam && <small className="text-muted">
        No {languageLabels[reply.replyLang]} voice is available in this browser.
      </small>}
      {speechFailed && <small className="text-muted" role="status">Voice playback failed. The reply is available above.</small>}
      {voiceNotice && <small className="text-muted" role="status">{voiceNotice}</small>}
    </section>
  </>;

  return (
    <div className="ops-container">
      {hydrated && simRequested && <FleetSimulations fleet={fleet} />}
      <div className={navigationOpen ? 'ops-shell ops-shell-sidebar' : 'ops-shell'}>
        {navigationOpen && <aside className="ops-sidebar" id="ops-navigation">
          <div className="ops-brand"><span className="ops-brand-mark" aria-hidden="true">M</span>Mehmaan</div>
          <nav className="ops-nav" aria-label={staff ? 'Staff operations' : 'Guest services'}>
            {navItems.map(({ id, label, icon }) => {
              const href = tabHref(id, view);
              return <Link key={id} href={href} prefetch={false} onNavigate={(event) => {
                event.preventDefault();
                if (staff && (id === 'fleet' || id === 'queue')) setSimRequested(true);
                if (id !== tab) window.history.pushState(null, '', href);
              }} aria-current={tab === id ? 'page' : undefined}>
              <svg className="ops-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
              {staff && id === 'voice' ? 'Staff voice' : !staff && id === 'orders' ? 'My orders' :
                !staff && id === 'fleet' ? 'My Fleet' : label}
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
                  if (option === 'Staff' && tab === 'fleet') setSimRequested(true);
                  window.history.pushState(null, '', tabHref(tab === 'fleet' ? 'fleet' : 'voice', option));
                }} />
                {option}
              </label>)}
            </div>
            {staff && tab === 'stock' && <>
              <span className="tag tag-neutral">{voiceMode === 'sarvam' ? 'Sarvam: on' : 'Offline mode'}</span>
              <span className="tag tag-accent">Voice: {voiceModeLabels[voiceMode]}</span>
            </>}
            {offlineDemo && <span className="tag tag-outline">Offline demo mode</span>}
          </header>
          <div className="ops-section-head"><h1>{title}</h1></div>
          {storageIssue && <div className="ops-panel ops-notice" role="status">
            {storageIssue === 'unavailable'
              ? 'Browser storage is unavailable. Changes are kept for this session.'
              : 'Saved data could not be read. Demo data has been restored.'}
          </div>}
          {staff && tab !== 'stock' && <div className="ops-panel ops-notice">
            <span className="tag tag-accent">Staff voice mode</span>
            <span>Confirm a delivery, list pending orders, or check item stock by voice.</span>
          </div>}
          {!staff && draft && <OrderReview draft={draft} onCancel={() => setDraft(undefined)} onConfirm={confirmOrder} />}
          {!staff && tab === 'menu' && hydrated && <>
            {voiceNotice && <p role="status">{voiceNotice}</p>}
            <GuestMenu room={guestRoom} onRoom={setRoom} onReview={reviewMenuOrder} />
          </>}
          {staff && inventoryPreview && <InventoryVoicePreview command={inventoryPreview.command} transcript={inventoryPreview.transcript} onClose={() => setInventoryPreview(undefined)}
            onSaved={setVoiceNotice} />}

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
            <VoiceRequestInput key={view} locale={speechLocale(language)} sarvamConfigured={sarvamConfigured}
              disabled={!hydrated || understanding} playingReply={playingReply} onInterrupt={stopPlayback}
              onSubmit={submit} onListening={handleListening}>
              {voiceReply}
            </VoiceRequestInput>
            {staff && <div className="ops-panel ops-table">
              {history.length ? <table className="table">
                <caption>Last 5 utterances</caption>
                <thead><tr><th>Utterance</th><th>Detected language</th><th>Parsed intent</th></tr></thead>
                <tbody>{history.map((entry) => <tr key={entry.id}>
                  <td style={{ overflowWrap: 'anywhere' }}>{entry.text}</td><td>{languageLabels[entry.language]}</td><td>{entry.intent}</td>
                </tr>)}</tbody>
              </table> : <p className="ops-empty text-muted">No utterances yet.</p>}
            </div>}
          </section>}

          {staff && tab === 'queue' && <OrderQueue fleet={fleet} />}
          {staff && tab === 'cash' && hydrated && <CashConfirmations />}
          {staff && tab === 'accounting' && hydrated && <Accounting />}
          {!staff && (tab === 'bill' || tab === 'checkout') && <div className="folio-room-select field">
            <label htmlFor="billing-room">Your room</label>
            <select className="input" id="billing-room" value={room} onChange={(event) => setRoom(event.target.value as Room | '')}>
              <option value="">Choose your room</option>
              {rooms.map((value) => <option key={value}>{value}</option>)}
            </select>
          </div>}
          {!staff && hydrated && room && tab === 'bill' && <RoomBill key={room} room={room}
            onChoice={(id) => goGuest('orders', id)} onCheckout={() => goGuest('checkout')} />}
          {!staff && hydrated && room && tab === 'checkout' && <Checkout room={room}
            onChoice={(id) => goGuest('orders', id)} onBill={() => goGuest('bill')} />}
          {paymentCharge && <OrderPayment key={paymentCharge.id} charge={paymentCharge} room={room}
            onClose={() => setGuestContext('payment', '')} onBill={() => goGuest('bill')} />}
          {tab === 'fleet' && (staff ? <RobotFleet fleet={fleet} /> :
            <GuestDeliveryTracker fleet={fleet} room={guestRoom} orderId={search.get('order')}
              onRoomChange={(value) => setGuestContext('room', value)}
              onOrderChange={(value) => setGuestContext('order', value)} />)}

          {tab === 'orders' && <section className="ops-panel ops-table" aria-label="Orders" tabIndex={0}>
            {stockOrder && <div className="ops-toolbar"><button type="button" className="btn btn-secondary"
              onClick={() => window.history.replaceState(null, '', tabHref('orders', 'Staff'))}>Show all orders</button></div>}
            {visibleOrders.length ? <table className="table">
              <thead><tr><th>Room</th><th>Items</th><th>Phase</th><th>ETA</th><th>Payment</th></tr></thead>
              <tbody>{visibleOrders.map((row) => {
                const charge = chargeForOrder(state.billing, row.id);
                return <tr key={row.id}>
                <td>{row.room}<br /><small className="ops-order-id text-muted">{row.id}</small></td>
                <td>{displayOrderItems(row)}</td><td>
                  <span className="tag tag-accent">{charge?.status === 'choice' ? 'Awaiting payment choice' :
                    staff ? orderStatus(row) : guestOrderStatus(row, state.billing)}</span>
                </td><td>{row.eta}</td><td>
                  {charge ? <ChargeStatus charge={charge} billing={state.billing} /> :
                    <span>{row.total === 0 && row.stayId ? 'Complimentary' : 'Historical order'}</span>}
                  {!staff && charge?.status === 'choice' && <button type="button" className="folio-link"
                    onClick={() => goGuest('orders', row.id)}>Finish payment choice</button>}
                </td>
              </tr>;
              })}</tbody>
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
          {staff && tab === 'stock' && hydrated && <InventoryOperations openItem={itemLink} voice={<>
            <GuestVoiceInput locale={speechLocale(language)} mode={voiceMode} onModeChange={setVoiceMode}
              manual sarvamConfigured={sarvamConfigured} sarvamStatusError={sarvamStatusError}
              disabled={understanding} onSubmit={(text) => void submit(text, true)} onListening={handleListening} />
            {voiceNotice ? <p role="status">{voiceNotice}</p> : reply && <p>{reply.reply}</p>}
            {inventoryQuestion && <button type="button" className="btn folio-secondary" onClick={() => {
              setInventoryQuestion(undefined);
              setVoiceNotice('');
            }}>Cancel instruction</button>}
            {existingItem && <button type="button" className="btn folio-secondary" onClick={() =>
              setItemLink({ id: existingItem, at: Date.now() })}>Open item to restock or edit</button>}
          </>} />}
        </main>
      </div>
    </div>
  );
}
