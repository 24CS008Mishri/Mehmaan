'use client';

import { useState } from 'react';
import { eventModules, modules, type Activity, type Module } from './contracts';
import css from './core.module.css';

export default function ActivityPanel({ events, selected, select, transport }: {
  events: Activity[]; selected: Module | null; select: (module: Module | null) => void; transport: string;
}) {
  const [filters, setFilters] = useState({ source: '', category: '', status: '', trace: '' });
  const [paused, setPaused] = useState<Activity[] | null>(null);
  const rows = (paused ?? events).filter(event => (!selected || eventModules(event).includes(selected))
    && (!filters.source || event.source === filters.source)
    && (!filters.category || event.type.startsWith(filters.category + '.'))
    && (!filters.status || event.status === filters.status)
    && event.correlation.includes(filters.trace.trim().toLowerCase())).slice(-45).reverse();
  const filter = (field: 'source' | 'category' | 'status', values: string[]) =>
    <select aria-label={field} value={filters[field]} onChange={event => setFilters({ ...filters, [field]: event.target.value })}>
      <option value="">{field[0].toUpperCase() + field.slice(1)}</option>
      {values.map(value => <option key={value}>{value}</option>)}
    </select>;
  return <section className={css.activity} aria-label="Live activity">
    <header><div><h2>Live activity</h2><span>{paused ? 'Paused' : transport}</span></div>
      <button onClick={() => setPaused(paused ? null : events)}>{paused ? 'Resume' : 'Pause'}</button></header>
    <div className={css.filters}>
      <input aria-label="Correlation ID" placeholder="Search correlation ID" value={filters.trace}
        onChange={event => setFilters({ ...filters, trace: event.target.value })} />
      {filter('source', ['real', 'synthetic', 'simulation', 'test'])}
      {filter('category', ['turn', 'action', 'order', 'inventory', 'service', 'mission', 'experience', 'dataset', 'training',
        'evaluation', 'model', 'prediction', 'demand', 'anomaly', 'room', 'housekeeping', 'guest', 'memory', 'simulation'])}
      {filter('status', ['pending', 'processing', 'delivered', 'failed', 'recorded'])}
    </div>
    {selected && <button className={css.clear} onClick={() => select(null)}>{modules[selected].label} · Clear filter</button>}
    <div className={css.feed}>
      {!rows.length && <p className={css.empty}>{events.length ? 'No activity matches these filters.' : 'Waiting for recorded activity.'}</p>}
      {rows.map(event => <details key={event.id} data-event={event.type}>
        <summary><i style={{ background: modules[event.subsystem]?.color ?? '#a78bfa' }} />
          <span><strong>{event.type.replace(/[._]/g, ' ')}</strong><small>{modules[event.subsystem]?.label} · {event.source} · {event.status}</small></span>
          <time dateTime={event.time}>{new Date(event.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
        </summary>
        <div className={css.detail}><span>{event.live ? 'Received live' : 'History'} · {event.units} unit(s)</span>
          <code>{event.correlation}</code>{event.causation && <code>Evidence {event.causation}</code>}
          {modules[event.subsystem] && <button onClick={() => select(event.subsystem)}>Focus subsystem</button>}
        </div>
      </details>)}
    </div>
  </section>;
}
