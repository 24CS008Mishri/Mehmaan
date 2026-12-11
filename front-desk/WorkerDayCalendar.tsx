'use client';

import type { ReactNode } from 'react';
import { businessDate, dateOffset } from '../lib/workforce';
import type { WorkerView } from './useWorkforce';

const indicators = [
  ['completed', 'Completed'], ['pending', 'Pending'], ['overdue', 'Overdue or unresolved'],
  ['scheduled', 'Scheduled'], ['shifts', 'Shift recorded'],
] as const;
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const labelDate = (date: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
const timeLabel = (at: string, zone: string) => new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: zone }).format(new Date(at));
type Calendar = NonNullable<WorkerView['calendar']>;
type Props = {
  view: WorkerView; selected: string; page: number; now: number; error: string;
  select: (date: string) => void; setPage: (page: number) => void;
  navigate: (tab: string, id?: string) => void; children: ReactNode;
};

function CalendarGrid({ today, selected, monthData, select }: {
  today: string; selected: string; monthData?: Calendar['days']; select: Props['select'];
}) {
  const [year, month, day] = selected.split('-').map(Number);
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const name = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(monthStart);
  const offset = (monthStart.getUTCDay() + 6) % 7;
  const dates = Array.from({ length: daysInMonth }, (_, index) => dateOffset(selected.slice(0, 7) + '-01', index));
  function moveMonth(amount: number) {
    const target = new Date(Date.UTC(year, month - 1 + amount, 1));
    const length = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    const first = target.toISOString().slice(0, 10);
    select(first.slice(0, 7) === today.slice(0, 7) ? today : dateOffset(first, Math.min(day, length) - 1));
  }
  return <section className="ops-panel worker-calendar" aria-label="Work calendar">
    <div className="worker-calendar-header">
      <button type="button" aria-label="Previous month" disabled={selected.startsWith('1900-01')} onClick={() => moveMonth(-1)}>‹</button>
      <h2 aria-live="polite">{name}</h2>
      <button type="button" aria-label="Next month" disabled={selected.startsWith('9998-12')} onClick={() => moveMonth(1)}>›</button>
    </div>
    <button type="button" className="worker-calendar-today" onClick={() => select(today)}>Today</button>
    <div className="worker-calendar-grid">
      {weekdays.map(weekday => <span className="worker-calendar-weekday" key={weekday}>{weekday}</span>)}
      {Array.from({ length: offset }, (_, index) => <span key={index} aria-hidden="true" />)}
      {dates.map(date => {
        const counts = monthData?.[date];
        const markers = indicators.filter(([key]) => counts && (counts[key] > 0 || key === 'overdue' && counts.unresolved > 0));
        return <button type="button" key={date} aria-label={[labelDate(date), ...markers.map(([, text]) => text)].join(', ')}
          aria-pressed={date === selected} aria-current={date === today ? 'date' : undefined}
          onClick={() => select(date)}>
          {Number(date.slice(-2))}
          <span className="worker-calendar-markers" aria-hidden="true">
            {markers.map(([key]) => <span key={key} data-status={key} />)}
          </span>
        </button>;
      })}
    </div>
    <ul className="worker-calendar-legend" aria-label="Calendar key">
      {indicators.map(([key, title]) => <li key={key}><span data-status={key} aria-hidden="true" />{title}</li>)}
    </ul>
  </section>;
}

const activityIcons: Record<string, string> = { Guest: '↗', Reception: '✉', Shift: '◷', Deadline: '!', Issue: '!' };

export default function WorkerDayCalendar({ view, selected, page, now, error, select, setPage, navigate, children }: Props) {
  const current = selected === view.date;
  const calendar = view.calendar;
  const data = calendar?.date === selected && calendar.page === page ? calendar : undefined;
  const counts = data?.summary;
  const loadMessage = error ? 'Calendar data is temporarily unavailable.' : 'Loading selected date…';
  return <div className="worker-day-layout">
    <aside className="worker-day-overview" aria-label="Calendar and activity">
      <CalendarGrid today={view.date} selected={selected} select={select}
        monthData={calendar?.month === selected.slice(0, 7) ? calendar.days : undefined} />
      <section className="ops-panel workforce-card">
        <h2>{labelDate(selected)}</h2>
        {counts ? <>
          <dl className="worker-date-totals">
            <div><dt>Total</dt><dd>{counts.total}</dd></div><div><dt>Completed</dt><dd>{counts.completed}</dd></div>
            <div><dt>{selected > view.date ? 'Scheduled' : 'Remaining'}</dt><dd>{counts.pending + counts.scheduled}</dd></div>
            <div><dt>Overdue</dt><dd>{counts.overdue}</dd></div>
          </dl>
          {counts.total > 0 && selected <= view.date && <progress value={counts.completed} max={counts.total} aria-label="Daily completion" />}
          {selected < view.date && counts.unresolved > 0 && <small>{counts.unresolved} remain unresolved today.</small>}
        </> : <p role="status">{loadMessage}</p>}
      </section>
      <section className="ops-panel workforce-card">
        <h2>Recent Activity</h2>
        {!data ? <p role="status">{loadMessage}</p> : data.activity.length === 0 ? <p>No activity for this date.</p> :
          <ol className="worker-activity">
            {data.activity.map(item => {
              const elapsed = Math.max(0, Math.floor((now - Date.parse(item.at)) / 60_000));
              const exact = timeLabel(item.at, view.zone);
              return <li key={item.id}>
                <span className="worker-activity-icon" aria-hidden="true">{activityIcons[item.kind] ?? '·'}</span>
                <div>
                  {item.target && current ? <button type="button" className="folio-link" onClick={() => navigate(item.target!.tab, item.target!.id)}>
                    {item.title}</button> : <strong>{item.title}</strong>}
                  <p>{item.detail}</p>
                  <small><time dateTime={item.at} title={exact}>{current && elapsed < 60 ?
                    elapsed === 0 ? 'Just now' : elapsed + ' min ago' : exact}</time>{item.priority && ' · ' + item.priority}</small>
                </div>
              </li>;
            })}
          </ol>}
        {data && data.totalActivity > 8 && <div className="ops-delivery-actions">
          {page > 0 && <button className="btn btn-secondary" type="button" onClick={() => setPage(page - 1)}>Previous activity</button>}
          {(page + 1) * 8 < data.totalActivity && <button className="btn btn-secondary" type="button" onClick={() => setPage(page + 1)}>
            {page === 0 ? 'View more activity' : 'Next activity'}</button>}
        </div>}
      </section>
    </aside>
    <div className="worker-day-main">
      {current ? children : <section className="ops-delivery-sections" aria-label={selected < view.date ? 'Historical work' : 'Scheduled work'}>
        <div className="ops-panel workforce-card">
          <h2>{selected < view.date ? 'Historical work' : 'Scheduled work'}</h2>
          <p>{labelDate(selected)}</p>
          <button className="btn btn-secondary" type="button" onClick={() => select(view.date)}>Return to Today</button>
        </div>
        {!data ? <p role="status">{loadMessage}</p> : <>
          {selected < view.date && <section className="ops-panel workforce-card">
            <h3>Shift records</h3>
            {data.shifts.length ? data.shifts.map(shift => <div key={shift.id}>
              <p>{timeLabel(shift.startedAt, view.zone)}{shift.endedAt ? ' to ' + timeLabel(shift.endedAt, view.zone) : ' · Open'}</p>
              {shift.summary && <p>{shift.summary}</p>}
              {shift.handover && <p>{shift.handover.note}</p>}
            </div>) : <p>No shift recorded for this date.</p>}
          </section>}
          <section className="ops-panel workforce-card">
            <h3>{selected < view.date ? 'Recorded duties and requests' : 'Upcoming duties and reminders'}</h3>
            {!data.work.length && <p>{selected < view.date ? 'No work recorded for this date.' : 'Nothing is scheduled for this date.'}</p>}
            {data.work.map(row => <div className="worker-date-record" key={row.id}>
              <strong>{row.title}</strong>
              <p>{row.kind} · {row.status}{row.open && selected < view.date ? ' · Still unresolved' : ''}</p>
              {row.dueAt && <small>Due {labelDate(businessDate(row.dueAt, view.zone))} · {timeLabel(row.dueAt, view.zone)}</small>}
              {row.remindAt && <small>Reminder {timeLabel(row.remindAt, view.zone)}</small>}
            </div>)}
          </section>
        </>}
      </section>}
    </div>
  </div>;
}
