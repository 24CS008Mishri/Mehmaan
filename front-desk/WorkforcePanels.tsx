'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { businessDate, closedDuty, dateOffset, delayReasons, isOverdue, issueCategories, localDeadline, priorities,
  type Duty, type Notice, type Priority, type Template } from '../lib/workforce';
import { notificationLanguage, notificationLocales, notificationSample, type NotificationLocale } from '../lib/voice/notification-languages';
import { departments } from '../lib/service-departments';
import type { history } from '../lib/pal/workforce';
import type { WorkforceCommand } from '../lib/pal/workforce-validation';
import type { ReceptionView, SendWorkforce, useWorkforceSpeech, WorkerView } from './useWorkforce';

type Navigate = (tab: string, reference?: string) => void;
type Speech = ReturnType<typeof useWorkforceSpeech>;
const dateTime = (value: string, zone: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(value));
const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const lines = (value: string) => value.split('\n').map(text => text.trim()).filter(Boolean);
const deadline = (value: string, zone: string) => value ? localDeadline(value.slice(0, 10), value.slice(11, 16), zone) : null;
const priorityOptions = priorities.map(priority => <option key={priority}>{priority}</option>);
const idFor = (id: string) => 'worker-request-' + id;

function useActions(send: SendWorkforce) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function act(action: WorkforceCommand) {
    setBusy(true);
    const result = await send(action);
    setStatus(result.error ?? result.message ?? '');
    setBusy(false);
    return !result.error;
  }
  return { status, busy, act };
}

function TaskFields({ duty, zone }: { duty?: Duty; zone: string }) {
  function local(value?: string) {
    if (!value) return '';
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
    return businessDate(value, zone) + 'T' + time;
  }
  return <>
    <label>Task title <input className="input" name="title" defaultValue={duty?.title} required maxLength={180} /></label>
    <label>Instructions <textarea className="input" name="description" defaultValue={duty?.description} maxLength={1500} /></label>
    <label>Priority <select className="input" name="priority" defaultValue={duty?.priority ?? 'Normal'}>{priorityOptions}</select></label>
    <label>Due in hotel time <input className="input" name="dueAt" type="datetime-local" defaultValue={local(duty?.dueAt)} /></label>
    <label>Remind in hotel time <input className="input" name="remindAt" type="datetime-local" defaultValue={local(duty?.remindAt)} /></label>
    <label>Subtasks, one per line <textarea className="input" name="subtasks" defaultValue={duty?.subtasks.map(row => row.title).join('\n')} /></label>
  </>;
}

function taskFields(data: FormData, zone: string) {
  return { title: field(data, 'title'), description: field(data, 'description') || null,
    priority: field(data, 'priority') as Priority, dueAt: deadline(field(data, 'dueAt'), zone),
    remindAt: deadline(field(data, 'remindAt'), zone), subtasks: lines(field(data, 'subtasks')) };
}

function DutyCard({ duty, worker, date, zone, now, act, busy }: { duty: Duty; worker: string; date: string; zone: string;
  now: number; act: ReturnType<typeof useActions>['act']; busy: boolean }) {
  const [editing, setEditing] = useState(false);
  const record = { id: duty.id, version: duty.updatedAt };
  const update = (status: Duty['status']) => void act({ kind: 'status', ...record, status });
  const editable = duty.worker === worker && ['Personal', 'Follow-up'].includes(duty.source);
  return <article className="ops-panel workforce-card" id={idFor(duty.id)} tabIndex={-1}>
    <h3>{duty.title}</h3>
    <p>{duty.status} · {duty.priority} · {duty.source} · Assigned by {duty.assignedBy}</p>
    {duty.date < date && !closedDuty(duty) && <p>Carried forward from {duty.date}</p>}
    {duty.description && <p>{duty.description}</p>}
    <small>Created {dateTime(duty.createdAt, zone)}{duty.completedAt && ' · Completed ' + dateTime(duty.completedAt, zone)}</small>
    {duty.dueAt && <p>{isOverdue(duty, now) ? 'Overdue since ' : 'Due '}{dateTime(duty.dueAt, zone)}</p>}
    {duty.notes.map((note, index) => <p key={index}>{note.by} · {note.text}</p>)}
    {duty.subtasks.map((item, index) => <label key={index}>
      <input type="checkbox" checked={item.done} disabled={busy || closedDuty(duty) || !duty.worker}
        onChange={event => void act({ kind: 'subtask', ...record, index, done: event.target.checked })} /> {item.title}
    </label>)}
    <div className="ops-delivery-actions">
      {!duty.worker ? <button className="btn btn-primary" disabled={busy} onClick={() => update('Assigned')}>Claim duty</button> :
        !closedDuty(duty) ? <>
          {duty.status !== 'In progress' && <button className="btn btn-secondary" disabled={busy} onClick={() => update('In progress')}>Start work</button>}
          {duty.status !== 'Blocked' && <button className="btn btn-secondary" disabled={busy} onClick={() => update('Blocked')}>Mark blocked</button>}
          <button className="btn btn-primary" disabled={busy || duty.subtasks.some(item => !item.done)} onClick={() => update('Completed')}>Complete duty</button>
          {editable && <>
            <button className="btn btn-secondary" onClick={() => setEditing(!editing)}>{editing ? 'Close editor' : 'Edit duty'}</button>
            <button className="btn btn-secondary" disabled={busy} onClick={() => update('Cancelled')}>Cancel duty</button>
          </>}
        </> : duty.status === 'Completed' && duty.source === 'Routine' &&
          <button className="btn btn-secondary" disabled={busy} onClick={() => update('Assigned')}>Reopen duty</button>}
    </div>
    {duty.worker && !closedDuty(duty) && <form className="workforce-inline" onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      if (await act({ kind: 'note', ...record, text: field(new FormData(form), 'note') })) form.reset();
    }}><label>Work note <input className="input" name="note" required maxLength={1500} /></label>
      <button className="btn btn-secondary" disabled={busy}>Add note</button></form>}
    {editing && !closedDuty(duty) && <form className="workforce-form" onSubmit={async event => {
      event.preventDefault();
      if (await act({ kind: 'edit', ...record, ...taskFields(new FormData(event.currentTarget), zone) })) setEditing(false);
    }}><TaskFields duty={duty} zone={zone} /><button className="btn btn-primary" disabled={busy}>Save duty</button></form>}
  </article>;
}

export function MyDay({ view, now, navigate, send }: { view: WorkerView; now: number; navigate: Navigate; send: SendWorkforce }) {
  const { act, busy, status } = useActions(send);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [handover, setHandover] = useState('');
  const { zone, date, worker, department, shift, duties, next } = view;
  const eligible = view.requests.filter(row => row.claimedBy === worker ||
    row.type === 'order' && row.service?.assignedTo === worker && row.status !== 'On hold');
  const open = eligible.filter(row => row.status !== 'Completed' && row.status !== 'Cancelled');
  const todayCompleted = eligible.filter(row => row.type === 'order' && row.service?.completedAt &&
    businessDate(row.service.completedAt, zone) === date);
  const countable = duties.filter(row => row.status !== 'Cancelled');
  const completed = countable.filter(row => closedDuty(row)).length + todayCompleted.length;
  const total = countable.length + open.length + todayCompleted.length;
  const overdue = duties.filter(row => isOverdue(row, now)).length + open.filter(row => row.type === 'order' &&
    row.service && Date.parse(row.service.dueAt) <= now).length;
  const urgent = view.notices.filter(row => !row.archivedAt && !row.resolvedAt && !row.acknowledgedAt && ['Critical', 'High'].includes(row.priority));
  const highPriority = open.filter(row => row.type === 'order' ? row.service?.breachedAt || row.delivery?.interrupted :
    ['high', 'emergency'].includes(row.urgency.toLowerCase())).length +
    duties.filter(row => !closedDuty(row) && ['High', 'Critical'].includes(row.priority)).length;
  const showDuty = (duty: Duty) => [duty.title, duty.description].join(' ').toLowerCase().includes(query.toLowerCase()) &&
    (filter === 'All' || filter === 'Overdue' && isOverdue(duty, now) || duty.status === filter);
  const onBreak = Boolean(shift?.breaks.at(-1) && !shift.breaks.at(-1)?.end);
  const sections = [
    ['Reception-assigned duties', duties.filter(row => !closedDuty(row) && row.assignedBy === 'Reception')],
    ['Routine daily checklist', duties.filter(row => !closedDuty(row) && row.source === 'Routine')],
    ['Personal and follow-up duties', duties.filter(row => !closedDuty(row) && row.assignedBy !== 'Reception' && row.source !== 'Routine')],
    ['Completed and cancelled duties', duties.filter(closedDuty)],
  ] as const;
  return <div className="ops-delivery-sections">
    <section className="ops-panel workforce-card">
      <h2>{worker} · {departments[department].name}</h2>
      <p>{date} · {shift ? `Shift started ${dateTime(shift.startedAt, zone)}${onBreak ? ' · On break' : ''}` : 'No active shift'}</p>
      <div className="ops-delivery-actions">
        {!shift ? <button className="btn btn-primary" disabled={busy} onClick={() => void act({ kind: 'shift', action: 'start' })}>Start shift</button> :
          <><button className="btn btn-secondary" disabled={busy}
            onClick={() => void act({ kind: 'shift', action: onBreak ? 'resume' : 'break' })}>{onBreak ? 'End break' : 'Start break'}</button>
            <button className="btn btn-secondary" disabled={busy} onClick={() => void act({ kind: 'shift', action: 'review' })}>Review shift</button></>}
      </div>
      {shift && <form className="workforce-inline" onSubmit={event => {
        event.preventDefault();
        void act({ kind: 'shift', action: 'end', note: handover.trim() || undefined }).then(ok => { if (ok) setHandover(''); });
      }}><label>Handover note <input className="input" value={handover} onChange={event => setHandover(event.target.value)} maxLength={1500} /></label>
        <button className="btn btn-secondary" disabled={busy}>End shift</button></form>}
      {status && <p role="status">{status}</p>}
    </section>
    <div className="ops-stats">{Object.entries({ Total: total, Completed: completed, Remaining: total - completed, Overdue: overdue,
      'In progress': open.filter(row => ['Claimed', 'In progress'].includes(row.status)).length + duties.filter(row => row.status === 'In progress').length,
      'High priority': highPriority, Progress: total ? Math.round(completed / total * 100) + '%' : '0%' }).map(([label, value]) =>
      <div className="ops-panel ops-stat" key={label}><div className="ops-stat-label">{label}</div><div className="ops-stat-value">{value}</div></div>)}</div>
    {urgent.length > 0 && <section className="ops-panel workforce-card"><h2>Requires immediate attention</h2>
      {urgent.slice(0, 5).map(row => <button className="btn btn-secondary" key={row.id}
        onClick={() => navigate(row.target?.tab ?? 'notifications', row.target?.id)}><NoticeMessage row={row} /></button>)}</section>}
    <section className="ops-panel workforce-card"><h2>Recommended next action</h2>
      {next ? <><p>{next.title} · {next.reason}{next.dueAt && ' · ' + remaining(next.dueAt, now)}</p>
        <button className="btn btn-primary" onClick={() => navigate(next.tab, next.id)}>Open next action</button></> : <p>No actionable work right now.</p>}
    </section>
    <section className="ops-panel workforce-card"><h2>Active guest requests</h2>
      {!open.length && <p>No active assignments.</p>}
      {open.map(row => {
        const order = row.type === 'order' ? row : undefined;
        return <div className="workforce-inline" key={row.id}>
          <button className="btn btn-secondary" onClick={() => navigate(row.claimedBy === worker ? 'prepare' : 'queue', row.id)}>
            Room {row.room} · {order?.service?.status ?? row.status}</button>
          {order?.service && <span>{remaining(order.service.dueAt, now)}</span>}
          {order?.service && <form className="workforce-inline" onSubmit={event => {
            event.preventDefault();
            const reason = field(new FormData(event.currentTarget), 'reason') as typeof delayReasons[number];
            if (reason) void act({ kind: 'delay', id: row.id, reason });
          }}><label>Delay reason <select className="input" name="reason" required><option value="">Choose a reason</option>
            {delayReasons.map(reason => <option key={reason}>{reason}</option>)}</select></label>
            <button className="btn btn-secondary" disabled={busy}>Record</button></form>}
        </div>;
      })}
      {open.some(row => row.type === 'order' && row.service?.readyAt) && <p>Waiting for a dependency · check each request’s robot or collection status above.</p>}
      {todayCompleted.length > 0 && <p>Guest collections today · {todayCompleted.map(row => 'Room ' + row.room).join(', ')}</p>}
    </section>
    <details className="ops-panel workforce-card"><summary>Add a personal duty or follow-up</summary>
      <form className="workforce-form" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        if (await act({ kind: 'create', ...taskFields(data, zone), reference: field(data, 'reference') || undefined })) form.reset();
      }}><TaskFields zone={zone} />
        <label>Follow up on <select className="input" name="reference"><option value="">Personal duty</option>
          {open.map(row => <option key={row.id} value={row.id}>Room {row.room} · {row.id.slice(0, 8)}</option>)}
          {duties.filter(row => row.worker === worker).map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
          {view.issues.filter(row => !row.resolvedAt).map(row => <option key={row.id} value={row.id}>{row.category} · {row.text}</option>)}
        </select></label><button className="btn btn-primary" disabled={busy}>Save duty</button></form>
    </details>
    <details className="ops-panel workforce-card"><summary>Report an operational issue</summary>
      <form className="workforce-form" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        if (await act({ kind: 'issue', category: field(data, 'category') as typeof issueCategories[number],
          priority: field(data, 'priority') as Priority, text: field(data, 'text') })) form.reset();
      }}><label>Category <select name="category" className="input">{issueCategories.map(row => <option key={row}>{row}</option>)}</select></label>
        <label>Priority <select name="priority" className="input" defaultValue="Normal">{priorityOptions}</select></label>
        <label>Issue details <textarea name="text" className="input" required maxLength={1500} /></label>
        <button className="btn btn-primary" disabled={busy}>Send to Reception</button></form>
    </details>
    {view.issues.length > 0 && <details className="ops-panel workforce-card"><summary>Reported issues</summary>
      {view.issues.map(row => <p key={row.id}>{row.category} · {row.text} · {row.resolvedAt ? 'Resolved' :
        row.acknowledgedAt ? 'Acknowledged by Reception' : 'Open'}</p>)}</details>}
    <div className="workforce-inline">
      <label>Search duties <input type="search" className="input" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label>Duty status <select className="input" value={filter} onChange={event => setFilter(event.target.value)}>
        {['All', 'Overdue', 'Pending', 'Assigned', 'In progress', 'Blocked', 'Completed', 'Cancelled'].map(row => <option key={row}>{row}</option>)}</select></label>
    </div>
    {sections.map(([title, tasks]) => <section className="ops-delivery-sections" key={title}><h2>{title}</h2>
      {tasks.filter(showDuty).map(duty => <DutyCard key={duty.id} {...{ duty, worker, date, zone, now, act, busy }} />)}
      {!tasks.some(showDuty) && <p>No matching duties.</p>}
    </section>)}
    {status && <p role="status">{status}</p>}
  </div>;
}

function remaining(at: string, now: number) {
  const seconds = Math.ceil(Math.abs(Date.parse(at) - now) / 1000);
  const duration = seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
  return Date.parse(at) <= now ? duration + ' overdue' : duration + ' remaining';
}

function LanguageNotificationSettings({ view, speech, send }: { view: WorkerView; speech: Speech; send: SendWorkforce }) {
  const { preferences: prefs } = view;
  const { busy, status, act } = useActions(send);
  const [draft, setDraft] = useState<Pick<typeof prefs, 'language' | 'enabled' | 'translatedText'>>();
  const { language, enabled, translatedText } = draft ?? prefs;
  const info = notificationLanguage(language);
  const [translatedSample, setTranslatedSample] = useState<{ language: NotificationLocale; text?: string }>();
  const localSample = notificationSample[language];
  useEffect(() => {
    if (localSample) return;
    const controller = new AbortController();
    void fetch('/api/workforce?preview=' + encodeURIComponent(language), { signal: controller.signal })
      .then(async response => response.ok ? await response.json() as { text: string } : {})
      .catch(() => ({}))
      .then(result => {
        if (!controller.signal.aborted) setTranslatedSample({ language, text: 'text' in result && typeof result.text === 'string' ? result.text : undefined });
      });
    return () => controller.abort();
  }, [language, localSample]);
  const sample = localSample ?? (translatedSample?.language === language ? translatedSample.text : undefined);
  const previewStatus = translatedSample?.language === language ? 'A sample is unavailable for this language.' : 'Loading sample…';
  return <details className="ops-panel workforce-card" open>
    <summary>Language &amp; Notifications</summary>
    <p>All automatic service notifications will be delivered in your preferred language. You can still communicate with your voice assistant in any supported language.</p>
    <form className="field" onSubmit={async event => {
      event.preventDefault();
      if (await act({ kind: 'preferences', language, enabled, translatedText })) {
        setDraft(undefined);
        if (enabled) speech.unlock();
      }
    }}>
      <label>Preferred notification language <select className="input" disabled={busy} value={language} onChange={event =>
        setDraft({ language: event.target.value as NotificationLocale, enabled, translatedText })}>
        {notificationLocales.map(locale => {
          const option = notificationLanguage(locale);
          return <option key={locale} value={locale} lang={locale}>{option.nativeName} ({option.englishName})
            {option.voice ? '' : ' · Text; voice depends on device'}</option>;
        })}
      </select></label>
      <label><input type="checkbox" disabled={busy} checked={enabled} onChange={event =>
        setDraft({ language, enabled: event.target.checked, translatedText })} /> Automatic voice notifications</label>
      <label><input type="checkbox" disabled={busy} checked={translatedText} onChange={event =>
        setDraft({ language, enabled, translatedText: event.target.checked })} /> Translated text notifications</label>
      <p lang={sample ? language : 'en-IN'} dir={sample ? info.dir : 'ltr'}>{sample ?? previewStatus}</p>
      <div className="workforce-inline">
        <button type="button" className="btn btn-secondary" disabled={!sample} onClick={() => speech.replay(sample!, language)}>Preview voice notification</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save preferences'}</button>
      </div>
    </form>
    <div className="workforce-inline">
      <label><input type="checkbox" checked={prefs.muted} onChange={event => void act({ kind: 'preferences', muted: event.target.checked })} /> Muted</label>
      <label><input type="checkbox" checked={prefs.routine} onChange={event => void act({ kind: 'preferences', routine: event.target.checked })} /> Routine announcements</label>
      <label>Voice <select className="input" value={prefs.voice} onChange={event => void act({ kind: 'preferences', voice: event.target.value })}>
        <option value="">Default voice</option>
        {speech.voices.filter(voice => voice.lang.split('-')[0] === prefs.language.split('-')[0]).map(voice =>
          <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name}</option>)}
      </select></label>
      <label>Volume <input key={prefs.volume} aria-label="Volume" type="range" min="0" max="1" step=".1" defaultValue={prefs.volume}
        onPointerUp={event => void act({ kind: 'preferences', volume: Number(event.currentTarget.value) })}
        onKeyUp={event => void act({ kind: 'preferences', volume: Number(event.currentTarget.value) })} /></label>
      <label>Speaking speed <input key={prefs.rate} aria-label="Speaking speed" type="range" min=".5" max="2" step=".1" defaultValue={prefs.rate}
        onPointerUp={event => void act({ kind: 'preferences', rate: Number(event.currentTarget.value) })}
        onKeyUp={event => void act({ kind: 'preferences', rate: Number(event.currentTarget.value) })} /></label>
    </div>
    {speech.issue && <p role="status">{speech.issue}</p>}
    {status && <p role="status">{status}</p>}
  </details>;
}

export function NoticeMessage({ row }: { row: Notice }) {
  const localized = row.presentation;
  return <span lang={localized?.locale ?? 'en-IN'} dir={localized && notificationLanguage(localized.locale).dir}>
    {localized?.text ?? row.text}
  </span>;
}

export function Notifications({ view, speech, navigate, send }: { view: WorkerView; speech: Speech; navigate: Navigate; send: SendWorkforce }) {
  const { status, busy, act } = useActions(send);
  const [filter, setFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [date, setDate] = useState('');
  const { zone } = view;
  const rows = [...view.notices].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const apply = (row: Notice, action: 'read' | 'ack' | 'archive') => void act({ kind: 'notice', action, ids: [row.id] });
  return <div className="ops-delivery-sections">
    <LanguageNotificationSettings key={view.worker} view={view} speech={speech} send={send} />
    <div className="workforce-inline">
      <label>Show <select className="input" value={filter} onChange={event => setFilter(event.target.value)}>
        {['All', 'Unread', 'Urgent', 'Guest', 'Robot', 'Reception', 'Routine', 'Deadline', 'Shift', 'Archived'].map(row => <option key={row}>{row}</option>)}</select></label>
      <label>Date <input className="input" type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
      <label>Search notifications <input type="search" className="input" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <button className="btn btn-secondary" disabled={busy} onClick={() => void act({ kind: 'notice', action: 'read-all', ids: [] })}>Mark all read</button>
    </div>
    {rows.filter(row => (filter === 'Archived' ? row.archivedAt : !row.archivedAt) &&
      (['All', 'Archived'].includes(filter) || filter === row.category || filter === 'Unread' && !row.readAt ||
        filter === 'Urgent' && ['High', 'Critical'].includes(row.priority)) &&
      (!date || businessDate(row.createdAt, zone) === date) && [row.text, row.presentation?.text].some(text => text?.toLowerCase().includes(query.toLowerCase()))).map(row =>
      <article className="ops-panel workforce-card" key={row.id} id={idFor(row.id)} tabIndex={-1}>
        {row.presentation ? <div lang={row.presentation.locale} dir={notificationLanguage(row.presentation.locale).dir}>
          <strong>{row.presentation.title}</strong>
          {row.presentation.text !== row.presentation.title && <p>{row.presentation.text.startsWith(row.presentation.title)
            ? row.presentation.text.slice(row.presentation.title.length).trim() : row.presentation.text}</p>}
        </div> : <p><strong><NoticeMessage row={row} /></strong></p>}
        <small>{[row.category, row.priority, dateTime(row.createdAt, zone), row.readAt ? 'Read' : 'Unread',
          row.deliveredAt && 'Delivered', row.announcedAt && 'Announced', row.acknowledgedAt && 'Acknowledged',
          row.resolvedAt && 'Resolved', row.archivedAt && 'Archived'].filter(Boolean).join(' · ')}</small>
        <div className="ops-delivery-actions">
          {row.target && !row.resolvedAt && <button className="btn btn-primary" onClick={() => {
            apply(row, 'read'); navigate(row.target!.tab, row.target!.id);
          }}>Open record</button>}
          <button className="btn btn-secondary" onClick={() => speech.replay(row)}>Replay</button>
          {!row.readAt && <button className="btn btn-secondary" onClick={() => apply(row, 'read')}>Mark read</button>}
          {!row.acknowledgedAt && (row.acknowledgement || ['High', 'Critical'].includes(row.priority)) &&
            <button className="btn btn-secondary" onClick={() => apply(row, 'ack')}>Acknowledge</button>}
          {!row.archivedAt && <button className="btn btn-secondary" onClick={() => apply(row, 'archive')}>Archive</button>}
        </div>
      </article>)}
    {status && <p role="status">{status}</p>}
  </div>;
}

const metrics: Record<keyof ReturnType<typeof history>['metrics'], string> = {
  assigned: 'Assignments', accepted: 'Accepted', completed: 'Collected', cancelled: 'Cancelled', pending: 'Pending',
  overdue: 'SLA breaches', onTime: 'On-time collection (%)', acceptance: 'Average acceptance (min)',
  assignmentWait: 'Average time to assignment (min)', handoffWait: 'Average station handoff wait (min)',
  pickupWait: 'Average wait from pickup arrival to loading (min)',
  preparation: 'Average preparation (min)', fulfillment: 'Average service fulfillment (min)',
  robotWait: 'Average robot wait (min)', navigation: 'Average navigation (min)', collection: 'Average guest collection wait (min)',
  routineAssigned: 'Routine duties assigned', routineCompleted: 'Routine duties completed', routineRate: 'Routine completion (%)',
  escalated: 'Escalated service tasks', shift: 'Shift time (min)', break: 'Break time (min)', available: 'Available (min)',
  busy: 'Busy (min)', offline: 'Offline (min)',
};

export function WorkforceHistory({ date, zone, actor, performance = false, worker }: {
  date: string; zone: string; actor: string; performance?: boolean; worker?: string;
}) {
  const [from, setFrom] = useState(date);
  const [to, setTo] = useState(date);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<ReturnType<typeof history>>();
  const [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    const params = new URLSearchParams({ from, to, page: String(page), ...(worker && { worker }) });
    void fetch('/api/workforce?' + params, { headers: { 'x-mehmaan-actor': actor }, signal: abort.signal, cache: 'no-store' })
      .then(async response => {
        const data = await response.json();
        if (abort.signal.aborted) return;
        setError(response.ok ? '' : data.error);
        setResult(response.ok ? data : undefined);
      }).catch(() => { if (!abort.signal.aborted) setError('History is unavailable.'); });
    return () => abort.abort();
  }, [from, to, page, worker, actor]);
  const max = Math.max(1, ...(result?.chart.flatMap(([, row]) => [row.assigned, row.collected]) ?? []));
  return <section className="ops-delivery-sections">
    <div className="workforce-inline">
      {[['Today', 0, 0], ['Yesterday', -1, -1], ['Last 7 days', -6, 0], ['Last 30 days', -29, 0]].map(([label, start, end]) =>
        <button className="btn btn-secondary" key={label} onClick={() => {
          setFrom(dateOffset(date, Number(start))); setTo(dateOffset(date, Number(end))); setPage(0);
        }}>{label}</button>)}
      <label>From <input type="date" className="input" value={from} onChange={event => { setFrom(event.target.value); setPage(0); }} /></label>
      <label>To <input type="date" className="input" value={to} onChange={event => { setTo(event.target.value); setPage(0); }} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {result && (performance ? <>
      <div className="ops-stats">{Object.entries(result.metrics).map(([name, value]) => <div key={name} className="ops-panel ops-stat">
        <div className="ops-stat-label">{metrics[name as keyof typeof metrics]}</div>
        <div className="ops-stat-value">{value === null ? '—' : Number(value.toFixed(1))}</div></div>)}</div>
      <section className="ops-panel workforce-card"><h2>Collections by business date</h2>
        {result.chart.length ? result.chart.map(([day, row]) => <div key={day} className="workforce-inline">
          <strong>{day}</strong>
          <label>Assigned {row.assigned} <meter min={0} max={max} value={row.assigned}>{row.assigned}</meter></label>
          <label>Collected {row.collected} <meter min={0} max={max} value={row.collected}>{row.collected}</meter></label>
          <span>On time {row.collected ? Math.round(row.onTime / row.collected * 100) + '%' : '—'}</span>
          <span>Routine duties {row.routineDone}/{row.routine}</span>
        </div>) : <p>No recorded activity in this range.</p>}</section>
      <section className="ops-panel workforce-card"><h2>Preparation and robot wait</h2>
        {([['Preparation', result.metrics.preparation], ['Robot wait', result.metrics.robotWait]] as const).map(([label, minutes]) =>
          <label className="workforce-inline" key={label}>{label} {minutes === null ? '—' : minutes.toFixed(1) + ' min'}
            {minutes !== null && <meter value={minutes} max={Math.max(1, result.metrics.preparation ?? 0, result.metrics.robotWait ?? 0)} />}
          </label>)}</section>
      <section className="ops-panel workforce-card"><h2>Recorded delays</h2>
        {result.delays.length ? result.delays.map((row, index) => <p key={index}>{row.reason} · {dateTime(row.at, zone)}</p>) : <p>No recorded delay reasons.</p>}</section>
    </> : <>
      {result.events.map((row, index) => <article key={index} className="ops-panel workforce-card">
        <strong>{row.kind}</strong><p>{row.text}</p><small>{dateTime(row.at, zone)}</small></article>)}
      {!result.events.length && <p>No recorded work in this range.</p>}
      <div className="workforce-inline">
        <button className="btn btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous page</button>
        <button className="btn btn-secondary" disabled={(page + 1) * 25 >= result.total} onClick={() => setPage(page + 1)}>Next page</button>
      </div>
    </>)}
  </section>;
}

function TemplateEditor({ template, act, busy }: { template?: Template; act: ReturnType<typeof useActions>['act']; busy: boolean }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void act({ kind: 'template', id: template?.id, title: field(data, 'title'), description: field(data, 'description') || undefined,
      department: field(data, 'department') as Template['department'], priority: field(data, 'priority') as Priority,
      enabled: data.has('enabled'), days: data.getAll('days').map(Number), dueTime: field(data, 'dueTime') || undefined,
      subtasks: lines(field(data, 'subtasks')) });
  }
  return <details className="ops-panel workforce-card"><summary>{template?.title ?? 'New checklist template'}</summary>
    <form className="workforce-form" onSubmit={submit}>
      <label>Title <input className="input" name="title" defaultValue={template?.title} required maxLength={180} /></label>
      <label>Description <textarea className="input" name="description" defaultValue={template?.description} /></label>
      <label>Department <select className="input" name="department" defaultValue={template?.department}>
        <option value="FNB">Food &amp; Beverage</option><option value="HOUSEKEEPING">Housekeeping</option></select></label>
      <label>Priority <select className="input" name="priority" defaultValue={template?.priority ?? 'Normal'}>{priorityOptions}</select></label>
      <label>Due time <input type="time" className="input" name="dueTime" defaultValue={template?.dueTime} /></label>
      <label>Enabled <input name="enabled" type="checkbox" defaultChecked={template?.enabled ?? true} /></label>
      <fieldset><legend>Recurrence</legend>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, index) => <label key={day}>
        <input type="checkbox" name="days" value={index} defaultChecked={template?.days.includes(index) ?? true} /> {day} </label>)}</fieldset>
      <label>Subtasks, one per line <textarea className="input" name="subtasks" defaultValue={template?.subtasks.join('\n')} /></label>
      <button className="btn btn-primary" disabled={busy}>Save template</button>
    </form>
  </details>;
}

export function ReceptionWorkforce({ view, actor, send }: { view: ReceptionView; actor: string; send: SendWorkforce }) {
  const { status, busy, act } = useActions(send);
  const [mode, setMode] = useState<'message' | 'create'>('create');
  const [historyWorker, setHistoryWorker] = useState('');
  const [editingDuty, setEditingDuty] = useState('');
  const { zone } = view;
  return <div className="ops-delivery-sections">
    <section className="ops-panel workforce-card">
      <h2>Assign work or send an instruction</h2>
      {status && <p role="status">{status}</p>}
      <label>Action <select className="input" value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
        <option value="create">Assign duty</option><option value="message">Send instruction</option></select></label>
      <form className="workforce-form" key={mode} onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const [target, value] = field(data, 'recipient').split(':');
        const recipient = target === 'worker' ? { worker: value } : { department: value as Template['department'] };
        const saved = await act(mode === 'create' ? { kind: mode, ...recipient, ...taskFields(data, zone) } :
          { kind: mode, ...recipient, text: field(data, 'text'), priority: field(data, 'priority') as Priority,
            acknowledgement: data.has('acknowledgement'), language: field(data, 'language') as NotificationLocale });
        if (saved) form.reset();
      }}>
        <label>Recipient <select name="recipient" className="input" required>
          <optgroup label="Workers">{view.workers.map(row => <option key={row.id} value={'worker:' + row.id}>{row.id}</option>)}</optgroup>
          <optgroup label="Departments">{Object.entries(departments).map(([id, row]) => <option key={id} value={'department:' + id}>{row.name}</option>)}</optgroup>
        </select></label>
        {mode === 'create' ? <TaskFields zone={zone} /> : <>
          <label>Instruction language <select className="input" name="language" defaultValue="en-IN">
            {notificationLocales.map(locale => <option value={locale} key={locale}>{notificationLanguage(locale).englishName}</option>)}
          </select></label>
          <label>Instruction <textarea className="input" name="text" required maxLength={1500} /></label>
          <label>Priority <select className="input" name="priority" defaultValue="Normal">{priorityOptions}</select></label>
          <label><input type="checkbox" name="acknowledgement" /> Request acknowledgement</label>
        </>}<button className="btn btn-primary" disabled={busy}>{mode === 'create' ? 'Assign duty' : 'Send instruction'}</button>
      </form>
    </section>
    {view.workers.map(row => <section className="ops-panel workforce-card" key={row.id}>
      <h2>{row.id} · {departments[row.department].name}</h2>
      <p>{row.availability} · {row.view.shift ? 'On shift since ' + dateTime(row.view.shift.startedAt, zone) : 'No active shift'}</p>
      <p>{row.view.duties.filter(duty => !closedDuty(duty)).length} open duties · {row.view.duties.filter(duty => duty.source === 'Routine' && duty.status === 'Completed').length} routine duties completed</p>
      {row.view.requests.filter(request => request.type === 'order' && request.service?.assignedTo === row.id &&
        !['Completed', 'Cancelled'].includes(request.status)).map(request => request.type === 'order' &&
        <p key={request.id}>Room {request.room} · {request.service?.status}{request.service?.breachedAt && ' · Overdue'}</p>)}
    </section>)}
    <details className="ops-panel workforce-card"><summary>Reception duties and acknowledgements</summary>
      {view.duties.filter(duty => duty.assignedBy === 'Reception').map(duty => <div key={duty.id}>
        <p>{duty.title} · {duty.worker ?? departments[duty.department].name} · {duty.status}</p>
        {!closedDuty(duty) && <button className="btn btn-secondary" onClick={() => setEditingDuty(editingDuty === duty.id ? '' : duty.id)}>Edit instructions</button>}
        {editingDuty === duty.id && !closedDuty(duty) && <form className="workforce-form" onSubmit={async event => {
          event.preventDefault();
          if (await act({ kind: 'edit', id: duty.id, version: duty.updatedAt, ...taskFields(new FormData(event.currentTarget), zone) })) setEditingDuty('');
        }}><TaskFields duty={duty} zone={zone} /><button className="btn btn-primary" disabled={busy}>Save changes</button></form>}
      </div>)}
      {view.notices.map(row => <p key={row.id}>{row.worker} · {row.text} · {row.acknowledgedAt ? 'Acknowledged ' + dateTime(row.acknowledgedAt, zone) :
        row.acknowledgement ? 'Awaiting acknowledgement' : row.readAt ? 'Read' : 'Unread'}</p>)}
    </details>
    <details className="ops-panel workforce-card"><summary>Operational issues</summary>
      {view.issues.map(row => <div key={row.id}><p>{row.worker} · {row.category} · {row.priority} · {row.text}</p>
        <p>{row.resolvedAt ? 'Resolved' : row.acknowledgedAt ? 'Acknowledged' : 'Open'}</p>
        {!row.acknowledgedAt && <button className="btn btn-secondary" onClick={() => void act({ kind: 'review', target: 'issue', id: row.id })}>Acknowledge</button>}
        {!row.resolvedAt && <button className="btn btn-secondary" onClick={() => void act({ kind: 'review', target: 'issue', id: row.id, resolve: true })}>Resolve issue</button>}</div>)}
    </details>
    <details className="ops-panel workforce-card"><summary>Service escalations and recorded delays</summary>
      {view.escalations.map(row => <div key={row.id}><p>Room {row.room} · {row.englishTranslation} · {row.status}
        {row.acknowledged && ' · Acknowledged ' + dateTime(row.acknowledged.at, zone)}</p>
        {!row.acknowledged && row.id && <button className="btn btn-secondary" onClick={() => void act({ kind: 'review', target: 'escalation', id: row.id! })}>Acknowledge</button>}</div>)}
      {view.service.flatMap(row => row.delays.map((delay, index) => <p key={row.id + index}>Room {row.room} · {row.worker} · {delay.reason} · {dateTime(delay.at, zone)}</p>))}
    </details>
    <details className="ops-panel workforce-card"><summary>Shift summaries and handovers</summary>
      {view.shifts.map(shift => <div key={shift.id}><p>{shift.worker} · {dateTime(shift.startedAt, zone)} · {shift.summary ?? 'Active'}</p>
        {shift.handover && <><p>{shift.handover.note} · {shift.handover.references.length} references</p>
          {shift.handover.acknowledgedAt ? <p>Acknowledged {dateTime(shift.handover.acknowledgedAt, zone)}</p> :
            <button className="btn btn-secondary" onClick={() => void act({ kind: 'review', target: 'handover', id: shift.id })}>Acknowledge handover</button>}</>}</div>)}
    </details>
    <details className="ops-panel workforce-card"><summary>Recurring checklist templates</summary>
      <TemplateEditor act={act} busy={busy} />
      {view.templates.map(template => <TemplateEditor key={template.id} template={template} act={act} busy={busy} />)}
    </details>
    <section className="ops-panel workforce-card"><h2>Worker history</h2>
      <label>Worker <select className="input" value={historyWorker} onChange={event => setHistoryWorker(event.target.value)}>
        <option value="">Choose a worker</option>{view.workers.map(row => <option key={row.id}>{row.id}</option>)}</select></label>
      {historyWorker && <WorkforceHistory key={historyWorker} actor={actor} zone={zone} date={view.date} worker={historyWorker} />}
    </section>
    {status && <p role="status">{status}</p>}
  </div>;
}
