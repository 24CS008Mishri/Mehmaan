'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MemoryRow } from '../../../lib/intelligence/memory/contracts';
import { memoryRequest, type MemoryView } from './client';
import { colors, mountGraph, title } from './graph';
import Teaching from './Teaching';
import css from './memory.module.css';
import { readCore } from '../useActivity';
import type { Summary } from '../contracts';

const api = '/api/core/memory';
const date = (value: string | null) => value ? new Date(value).toLocaleString() : 'No retrieval recorded';
function fields(row: MemoryRow): [string, ReactNode][] {
  return [
    ['Memory ID', row.id], ['Type', row.type], ['Version', row.version], ['Source', row.source],
    ['Review', row.review_status], ['Confidence basis', String(row.evidence.basis ?? 'Insufficient evidence')],
    ['Consent scope', row.consent_basis.replaceAll('_', ' ')], ['Created', date(row.created_at)],
    ['Updated', date(row.updated_at)], ['Expires', date(row.expires_at)], ['Last retrieved', date(row.last_retrieved_at)],
    ['Retrieval reason', row.retrieval_reason ?? 'No retrieval evidence'], ['Related activity', row.related_event ?? 'No linked activity'],
    ['Content', <pre key="content">{JSON.stringify(row.content, null, 2)}</pre>],
    ['Evidence', <pre key="evidence">{JSON.stringify(row.evidence, null, 2)}</pre>],
  ];
}

export default function Explorer() {
  const [view, setView] = useState<MemoryView>();
  const [lifecycle, setLifecycle] = useState<Summary['lifecycle']>();
  const [activeMemory, setActiveMemory] = useState<Summary['activeStayMemory']>();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState('');
  const [hover, setHover] = useState('');
  const [webgl, setWebgl] = useState(true);
  const [expanded, setExpanded] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const element = useRef<HTMLDivElement>(null);
  const renderer = useRef<ReturnType<typeof mountGraph> | undefined>(undefined);
  const controller = useRef<AbortController | undefined>(undefined);
  const refresh = useCallback(async (id?: string) => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    try {
      const [data, summary] = await Promise.all([
        memoryRequest<MemoryView>(api, undefined, abort.signal),
        readCore<Summary>('summary', abort.signal).catch(() => undefined),
      ]);
      if (abort.signal.aborted) return;
      setView(data);
      setLifecycle(summary?.lifecycle);
      setActiveMemory(summary?.activeStayMemory);
      if (id) setSelected(id);
      setError('');
    } catch (error) { if (!abort.signal.aborted) setError((error as Error).message); }
  }, []);
  useEffect(() => {
    const launch = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 4500);
    return () => { clearTimeout(launch); clearInterval(timer); controller.current?.abort(); };
  }, [refresh]);
  useEffect(() => {
    const host = element.current;
    if (!host) return;
    try {
      renderer.current = mountGraph(host, setSelected, setHover, () => setWebgl(false));
    } catch {
      queueMicrotask(() => setWebgl(false));
    }
    return () => { renderer.current?.dispose(); renderer.current = undefined; };
  }, []);
  const visible = useMemo(() => (view?.memories ?? []).filter(row => (!filter || row.type === filter) &&
    `${title(row)} ${row.id} ${JSON.stringify(row.content)}`.toLowerCase().includes(query.trim().toLowerCase())), [view, filter, query]);
  useEffect(() => { renderer.current?.update(visible, expanded); }, [visible, expanded]);
  useEffect(() => { if (view) renderer.current?.observe(view.memories); }, [view]);
  useEffect(() => { renderer.current?.select(selected, true); }, [selected]);
  const detail = visible.find(row => row.id === selected);
  async function remove(id: string) {
    setBusy(true);
    try { await memoryRequest(api, { op: 'delete', id }); setSelected(''); await refresh(); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <>
    <section className={css.panel} aria-label="Stay memory lifecycle">
      <h2>Stay memory lifecycle</h2>
      {activeMemory && <dl className={css.fields}>
        <dt>Active stay memory records</dt><dd>{activeMemory.records}</dd>
        <dt>Stays with personalization consent</dt><dd>{activeMemory.consented}</dd>
        <dt>Next memory expiry</dt><dd>{activeMemory.next_expiry ? date(activeMemory.next_expiry) : 'None scheduled'}</dd>
      </dl>}
      <div className={css.list}>{(lifecycle ?? []).map(row => <div key={row.status}>
        <strong>{row.status} · {row.count}</strong><p className={css.subtle}>{date(row.updated)}</p>
      </div>)}</div>
      {lifecycle?.length === 0 && <p className={css.subtle}>No stay cleanup recorded in this scope.</p>}
    </section>
    <div className={css.split}>
      <section className={css.panel} aria-label="Scoped memory graph">
        <div className={css.toolbar}>
          <label className={css.input}>Search memories<input value={query} onChange={event => setQuery(event.target.value)} /></label>
          <label>Type<select value={filter} onChange={event => setFilter(event.target.value)}><option value="">All types</option>
            {[...new Set(view?.memories.map(row => row.type))].map(type => <option key={type}>{type}</option>)}</select></label>
          {webgl && <><button type="button" onClick={() => renderer.current?.reset()}>Reset camera</button>
            <button type="button" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>Evidence links</button>
            {typeof document !== 'undefined' && document.fullscreenEnabled && <button type="button"
              onClick={() => void element.current?.parentElement?.requestFullscreen().catch(() => undefined)}>Fullscreen</button>}</>}
        </div>
        {view && <p className={css.subtle}>{visible.length} records · Synthetic teaching scope</p>}
        <div className={css.graph} hidden={!webgl}>
          <div ref={element} className={css.canvasHost} />
          {hover && <span className={css.hover}>{hover}</span>}
        </div>
        {!webgl && <p className={css.subtle}>3D is unavailable. Use the memory list to inspect evidence.</p>}
        <div className={css.list} aria-label="Keyboard-accessible memory list">
          {visible.map(row => <button type="button" aria-pressed={selected === row.id} onClick={() => setSelected(row.id)} key={row.id}>
            <span className={css.legend}><i style={{ background: colors[row.type] }} />{row.type}</span>{title(row)}
          </button>)}
        </div>
        {!visible.length && <p className={css.subtle}>{view ? 'No records match this view.' : 'Loading scoped memories…'}</p>}
      </section>
      <aside className={css.panel} aria-label="Memory evidence inspector">
        <h2>Evidence inspector</h2>
        {detail ? <><h3>{title(detail)}</h3><dl className={css.fields}>{fields(detail).map(([key, value]) =>
          <div key={key} style={{ display: 'contents' }}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
          {['preference', 'procedural'].includes(detail.type) &&
            <button disabled={busy} type="button" onClick={() => void remove(detail.id)}>Delete memory</button>}</> :
          <p className={css.subtle}>Select a record in the graph or memory list.</p>}
        {error && <p className={css.error} role="status">{error}</p>}
      </aside>
    </div>
    {view && <Teaching catalog={view.catalog} refresh={id => void refresh(id)} />}
  </>;
}
