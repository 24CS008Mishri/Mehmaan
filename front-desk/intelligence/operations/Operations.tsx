'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import CanonicalHotelView from '../../CanonicalHotelView';
import type { OperationsReport } from '../../../lib/intelligence/operations';
import core from '../core.module.css';
import css from './operations.module.css';

const actions = ['acknowledged', 'investigating', 'confirmed', 'false-positive', 'resolved'] as const;
const words = (value: string) => value.replaceAll('-', ' ');
type ModelState = { models: { task: string; version: number; available: boolean }[];
  predictions: { id: string; version: number; time: string; item: string;
    output: { prediction: number; baseline: number; target_date: string } }[] };

export default function Operations() {
  const [data, setData] = useState<OperationsReport>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [sku, setSku] = useState('');
  const [shadow, setShadow] = useState<{ prediction?: number; baseline?: number | null; version?: number; id?: string; target_date?: string; fallback?: string }>();
  const [predicting, setPredicting] = useState(false);
  const [observed, setObserved] = useState('');
  const [modelState, setModelState] = useState<ModelState | null>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        if (document.hidden) return;
        const response = await fetch('/api/pal?operations=1', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error('Sign in to Reception in hotel mode to open hotel operations.');
        const next: OperationsReport = await response.json();
        setData(previous => previous && previous.timestamp > next.timestamp ? previous : next);
        setError('');
      } catch (reason) { if (!controller.signal.aborted) setError((reason as Error).message); }
      finally { if (!controller.signal.aborted) timer = setTimeout(() => void load(), 7000); }
    }
    void load();
    void fetch('/api/core/operations/models', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Unavailable');
      setModelState(await response.json());
    }).catch(() => { if (!controller.signal.aborted) setModelState(null); });
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  async function review(id: string, status: typeof actions[number]) {
    setBusy(id);
    setError('');
    try {
      const response = await fetch('/api/pal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'review-operation', id, status }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setData(body);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(''); }
  }
  const item = data?.forecast.find(item => item.id === sku) ?? data?.forecast.find(item => item.expected !== null) ?? data?.forecast[0];
  const chartMax = Math.max(1, item?.expected ?? 0, ...(item?.history.map(point => point.allocated) ?? []));
  const counts = ['occupied', 'available', 'reserved', 'cleaning', 'maintenance'];
  return <div className={css.workspace}>
    {error && <p role="alert">{error}</p>}
    {data ? <>
      <div className={core.metrics} aria-label="Canonical room status counts">{counts.map(status => <div key={status}>
        <span>{status}</span><strong>{data.rooms.filter(room => room.status === status).length}</strong>
      </div>)}</div>
      <section className={css.panel} aria-label="Predictive inventory">
        <header><div><h2>Predictive inventory</h2><p>Next operational day · Recorded PAL inventory allocations</p></div>
          <label>Item <select value={item?.id ?? ''} disabled={predicting} onChange={event => { setSku(event.target.value); setShadow(undefined); }}>
            {data.forecast.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label></header>
        {item && <><div className={core.metrics}>{[['Usable stock', item.usable], ['Estimated allocations', item.expected],
          ['Shortage', item.shortage], ['Suggested restock', item.restock]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value ?? '—'}</strong></div>)}</div>
          <p>{item.coverage} of 7 days usable · {item.expected === null ? item.fallback : item.baseline}</p>
          <div className={css.chart} aria-label="Historical recorded allocations and next-day forecast">
            {item.history.map(point => <div key={point.date}><span>{point.covered ? point.allocated : '—'}</span>
              <i style={{ height: (point.covered ? (point.allocated / chartMax) * 60 : 0) + 'px' }} />
              <small title={point.censored ? 'Stockout-censored' : point.covered ? 'Recorded' : 'Coverage missing'}>{point.date.slice(5)}</small></div>)}
            {item.expected !== null && <div data-forecast="true"><span>{item.expected}</span><i style={{ height: (item.expected / chartMax) * 60 + 'px' }} /><small>Forecast</small></div>}
          </div><p>{item.fallback}</p>
          <details key={'reconcile:' + item.id}><summary>Record a reconciled allocation day</summary>
            <form className="stay-actions" onSubmit={async event => {
              event.preventDefault();
              setObserved('');
              const fields = new FormData(event.currentTarget);
              try {
                const response = await fetch('/api/pal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ op: 'observe-allocation-day', day: fields.get('day'), item: item.id, reconciled: true }) });
                const result = await response.json();
                setObserved(response.ok ? `Recorded ${result.allocated} allocated units for ${result.day}.` : result.error);
              } catch { setObserved('The observation request failed.'); }
            }}>
              <label>Completed inventory day <select name="day" defaultValue="" required>
                <option value="" disabled>Choose a day</option>{item.history.filter(point => point.covered).map(point => <option key={point.date}>{point.date}</option>)}
              </select></label>
              <label><input type="checkbox" required /> I reconciled this day’s inventory allocations.</label>
              <button type="submit">Record measured outcome</button>
            </form>
            {observed && <p role="status">{observed}</p>}
          </details>
          {['water-bottle', 'chai', 'coffee', 'towel'].includes(item.id) && <details key={item.id}>
            <summary>Compare the demand model in shadow mode</summary>
            <form className="stay-actions" onSubmit={async event => {
              event.preventDefault();
              setPredicting(true);
              setShadow(undefined);
              const fields = new FormData(event.currentTarget);
              try {
                const response = await fetch('/api/pal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ op: 'shadow-demand', item: item.id, occupancy: Number(fields.get('occupancy')), scenario: fields.get('scenario') }) });
                const report = await response.json();
                setShadow(response.ok ? report : { fallback: report.error });
              } catch { setShadow({ fallback: 'The comparison request failed.' }); }
              finally { setPredicting(false); }
            }}>
              <label>Estimated occupied rooms today <input name="occupancy" type="number" min="3" max="24" required /></label>
              <label>Documented operating conditions <select name="scenario" required defaultValue="">
                <option value="" disabled>Select a scenario</option>{['normal', 'festival', 'shortage', 'congestion', 'mixed'].map(value => <option key={value}>{value}</option>)}
              </select></label>
              <button type="submit" disabled={predicting}>Compare model</button>
            </form>
            {shadow && <p role="status">{shadow.fallback ?? `Shadow prediction for ${shadow.target_date}: ${shadow.prediction} units · Baseline ${Number(shadow.baseline).toFixed(2)} · Model v${shadow.version} · Record ${shadow.id}`}</p>}
          </details>}</>}
      </section>
      <div className={css.columns}>
        <section className={css.panel} aria-label="Operational alerts"><h2>Operational alerts</h2>
          {data.alerts.length ? <ul>{data.alerts.map(alert => <li key={alert.id}>
            <strong>{alert.title}</strong><p>{alert.evidence}</p>
            <label>Review <select aria-label={`Review ${alert.title}`} value={alert.review?.status ?? ''} disabled={Boolean(busy)}
              onChange={event => void review(alert.id, event.target.value as typeof actions[number])}>
              <option value="" disabled>Unreviewed</option>{actions.map(action => <option value={action} key={action}>{words(action)}</option>)}
            </select></label> <span className={css.severity} data-severity={alert.severity}>{alert.severity}</span>
          </li>)}</ul> : <p>No current conditions meet the alert rules.</p>}
          {data.reviewHistory?.length > 0 && <details><summary>Recent reviews</summary><ul>{data.reviewHistory.map(review =>
            <li key={`${review.id}:${review.at}`}><strong>{review.title} · {words(review.status)}</strong>
              <p>{review.evidence} · {new Date(review.at).toLocaleString()}</p></li>)}</ul></details>}
        </section>
        <section className={css.panel} aria-label="Floor workload"><h2>Floor workload</h2><p>{data.recommendation}</p>
          <ul>{data.workload.map(floor => <li key={floor.floor}><strong>{floor.name} · {floor.pending} open</strong>
            <p>{floor.occupied} occupied · {floor.orders} orders · {floor.requests} service · {floor.cleaning} housekeeping · {floor.maintenance} maintenance rooms</p></li>)}</ul>
          <h2>Housekeeping queue</h2><p>{data.tasks.filter(task => task.status === 'ready').length} rooms released after inspection.</p>
          {data.tasks.some(task => task.status !== 'ready') ? <ul>{data.tasks.filter(task => task.status !== 'ready').map(task =>
            <li key={task.id}>Room {task.room} · {task.status === 'cleaned' ? 'Ready for inspection' : task.status}</li>)}</ul> : <p>No open tasks.</p>}
          <Link href="/login?tab=rooms">Open Reception rooms →</Link>
        </section>
      </div>
      <section className={css.panel} aria-label="Operational model availability"><h2>Model availability</h2>
        {modelState === null ? <p>The model service is unavailable. PAL inventory estimates remain available.</p> : modelState ?
          <ul>{['demand', 'anomaly'].map(task => {
            const model = modelState.models.find(row => row.task === task);
            return <li key={task}>{task} · {model ? `v${model.version} · ${model.available ? 'Artifact verified' : 'Artifact unavailable or incompatible'}` : 'No active model in this hotel scope'}</li>;
          })}</ul> : <p>Checking the model registry…</p>}
        <h2>Recent shadow predictions</h2>
        {modelState?.predictions.length ? <ul>{modelState.predictions.map(run => {
          const day = data.forecast.find(item => item.id === run.item)?.history.find(day => day.date === run.output.target_date);
          return <li key={run.id}>
            {run.item} · {run.output.prediction} units · baseline {Number(run.output.baseline).toFixed(1)} · v{run.version} · {new Date(run.time).toLocaleString()}
            <p>{day?.covered ? `${day.allocated} recorded allocations · Absolute error ${Math.abs(run.output.prediction - day.allocated).toFixed(2)} units` :
              'Awaiting a complete, uncensored observation in the retained forecast window.'}</p>
          </li>;
        })}</ul> : <p>No shadow predictions loaded.</p>}
      </section>
      <section className={css.panel} aria-label="Canonical hotel operations"><h2>Room readiness map</h2>
        <CanonicalHotelView status={Object.fromEntries(data.rooms.map(room => [room.room, room.status]))}
          details={Object.fromEntries(data.rooms.map(room => [room.room,
            [...data.tasks.filter(task => task.room === room.room && task.status !== 'ready').map(task => `Housekeeping · ${task.status}`),
              `${data.roomWork[room.room].orders} open orders`, `${data.roomWork[room.room].requests} open service requests`]]))} />
      </section>
    </> : !error && <p role="status">Loading hotel operations…</p>}
  </div>;
}
