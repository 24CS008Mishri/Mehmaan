'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Room } from '../../../lib/hotel/layout';
import { readCore } from '../useActivity';
import css from './operations.module.css';

const Hotel = dynamic(() => import('../../CanonicalHotelView'), { ssr: false });
type Config = { scenario: string; occupied_rooms: number; hours: number; requests_per_hour: number;
  workers: number; inventory: number; demand_multiplier: number; robots: number; seed: number };
type Policy = 'baseline' | 'assisted';
type RoomEvent = { minute: number; room: Room; status: string };
type Outcome = { timeline: RoomEvent[]; room_status: Record<Room, string> } & Record<string, unknown>;
type Result = { source: 'simulation'; initial_rooms: Record<Room, string>;
  baseline: Outcome; assisted: Outcome; workload_digest: string; workload_events: number;
  assumptions: Record<string, string | number | Record<string, number>> };
type Run = { simulation_id: string; status: string; config: Config; created_at: string };
type CompletedRun = Run & { engine_version: string; results: Result | { error: string } };

const defaults: Config = { scenario: 'normal', occupied_rooms: 14, hours: 8, requests_per_hour: 10,
  workers: 3, inventory: 35, demand_multiplier: 1, robots: 3, seed: 42 };
const scenarios: Record<string, { title: string; inputs?: Partial<Config> }> = {
  normal: { title: 'Normal operations' },
  'high-occupancy': { title: 'High occupancy', inputs: { occupied_rooms: 24 } },
  festival: { title: 'Festival demand', inputs: { occupied_rooms: 22, demand_multiplier: 2.5 } },
  shortage: { title: 'Inventory shortage', inputs: { occupied_rooms: 22, inventory: 3 } },
  'reduced-staff': { title: 'Reduced staff', inputs: { workers: 1 } },
  'simultaneous-orders': { title: 'Simultaneous orders', inputs: { occupied_rooms: 23, requests_per_hour: 22 } },
  'checkout-rush': { title: 'Checkout rush', inputs: { occupied_rooms: 23, workers: 2 } },
  'robot-unavailable': { title: 'Robots unavailable', inputs: { robots: 0 } },
};
const fields = [
  ['occupied_rooms', 'Occupied rooms', 0, 24, 1], ['hours', 'Duration in hours', 1, 48, 1],
  ['requests_per_hour', 'Requests/hour at full occupancy', 0, 30, 1], ['workers', 'Workers', 0, 12, 1],
  ['inventory', 'Starting stock units', 0, 1000, 1], ['demand_multiplier', 'Demand multiplier', 0, 3, .1],
  ['robots', 'Available floor robots', 0, 3, 1], ['seed', 'Random seed', 0, 2147483647, 1],
] as const;
const metrics = [
  ['requests', 'Guest requests'], ['completed', 'Completed requests'], ['unfulfilled', 'Unfulfilled requests'],
  ['stockouts', 'Stockout requests'], ['average_wait', 'Average wait (min)'], ['p95_wait', 'P95 wait (min)'],
  ['wait_samples', 'Started requests measured'], ['pending', 'Pending or in progress'], ['cleaning_completed', 'Housekeeping completed'],
  ['cleaning_tasks', 'Housekeeping generated'], ['worker_utilization', 'Worker utilization'], ['inventory_used', 'Inventory used'],
  ['inventory_received', 'Additional inventory received'], ['inventory_remaining', 'Inventory remaining'], ['ready_rooms', 'Ready rooms'],
  ['waiting_arrivals', 'Waiting arrivals'], ['human_deliveries', 'Human deliveries'], ['robot_deliveries', 'Robot deliveries'],
  ['restock_orders', 'Restock lots ordered'], ['restock_threshold', 'Restock threshold (units)'],
] as const;

function formatMetric(key: string, value: unknown) {
  if (typeof value !== 'number') return 'Unavailable';
  return key === 'worker_utilization' ? (value * 100).toFixed(1) + '%' : String(value);
}

export default function DigitalTwin() {
  const [config, setConfig] = useState(defaults);
  const [runs, setRuns] = useState<Run[]>([]);
  const [run, setRun] = useState<CompletedRun>();
  const [policy, setPolicy] = useState<Policy>('assisted');
  const [frame, setFrame] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef<AbortController | null>(null);
  const retry = useRef<{ key: string; config: Config } | null>(null);
  useEffect(() => {
    const initial = new AbortController();
    void readCore<{ runs: Run[] }>('simulations', initial.signal).then(({ runs }) => setRuns(runs)).catch(() => {
      if (!initial.signal.aborted) setMessage('Saved runs are unavailable. Check CORE service health.');
    });
    return () => { initial.abort(); request.current?.abort(); };
  }, []);

  async function open(id?: string) {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setMessage('');
    try {
      let selected: CompletedRun;
      if (id) selected = await readCore<CompletedRun>('simulations?id=' + encodeURIComponent(id), controller.signal);
      else {
        const previous = retry.current;
        const input = previous && Object.is(previous.config, config) ? previous : { key: crypto.randomUUID(), config };
        retry.current = input;
        const response = await fetch('/api/core/simulations', { method: 'POST', signal: controller.signal,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Scenario could not run.');
        selected = body;
        retry.current = null;
      }
      if (controller.signal.aborted) return;
      setRun(selected);
      setFrame(undefined);
      if (!id) setRuns(current => [selected, ...current.filter(row => row.simulation_id !== selected.simulation_id)].slice(0, 15));
      else setConfig(selected.config);
      if ('error' in selected.results) setMessage(selected.results.error);
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'Scenario unavailable.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void open();
  }

  const result = run?.results && 'source' in run.results ? run.results : undefined;
  const events = result?.[policy].timeline ?? [];
  const selection = Math.min(frame ?? events.length, events.length);
  const roomStatus = result && { ...result.initial_rooms,
    ...Object.fromEntries(events.slice(0, selection).map(({ room, status }) => [room, status])) };
  const event = events[selection - 1];

  return <div className={css.twin}>
    <section className={css.scenario} aria-label="What-if controls">
      <h2>What-if scenarios</h2>
      <p>Compare two policies using the same synthetic workload. Runs use the 24-room property and isolated resources.</p>
      <form onSubmit={submit}>
        <label>Scenario<select value={config.scenario} disabled={busy} onChange={e => {
          const scenario = e.target.value;
          setConfig({ ...defaults, ...scenarios[scenario].inputs, scenario });
        }}>
          {Object.entries(scenarios).map(([id, { title }]) => <option key={id} value={id}>{title}</option>)}
        </select></label>
        <div className={css.scenarioInputs}>
          {fields.map(([key, label, min, max, step]) => <label key={key}>{label}
            <input required type="number" min={min} max={max} step={step} disabled={busy}
              value={Number.isFinite(config[key]) ? config[key] : ''}
              onChange={e => setConfig(current => ({ ...current, [key]: e.target.valueAsNumber }))} />
          </label>)}
        </div>
        <div className={css.scenarioActions}>
          <button type="submit" disabled={busy}>{busy ? 'Working…' : 'Run comparison'}</button>
          <button type="button" disabled={busy} onClick={() => {
            setConfig(defaults); setRun(undefined); setPolicy('assisted'); setFrame(undefined); setMessage('');
          }}>Reset</button>
        </div>
      </form>
      {runs.length > 0 && <label>Saved runs<select disabled={busy} value={run?.simulation_id ?? ''}
        onChange={e => { if (e.target.value) void open(e.target.value); }}>
        <option value="">Choose a run</option>
        {runs.map(row => <option key={row.simulation_id} value={row.simulation_id}>
          {scenarios[row.config.scenario]?.title} · {new Date(row.created_at).toLocaleString()} · {row.status}
        </option>)}
      </select></label>}
      <p role="status">{message || (busy ? 'Waiting for the scenario service.' :
        result ? 'Results saved. Use the timeline to inspect simulated room changes.' : '')}</p>
    </section>
    <section className={css.scenario} aria-label="Simulated hotel view">
      {result && <>
        <label>Timeline policy<select value={policy} onChange={e => { setPolicy(e.target.value as Policy); setFrame(undefined); }}>
          <option value="assisted">CORE-assisted</option><option value="baseline">Baseline</option>
        </select></label>
        <label>Room event {selection} of {events.length}
          <input type="range" min="0" max={events.length} step="1" value={selection}
            disabled={!events.length} onChange={e => setFrame(e.target.valueAsNumber)} />
        </label>
        <output>{event ? `Minute ${event.minute} · Room ${event.room} · ${event.status}` : 'Initial room state'}</output>
      </>}
      <Hotel status={roomStatus} />
      {roomStatus && <details><summary>Room status list</summary>
        <ul className={css.simulatedRooms}>{Object.entries(roomStatus).map(([room, status]) => <li key={room}>Room {room} · {status}</li>)}</ul>
      </details>}
    </section>
    {result && run && <section className={css.scenario} aria-label="Scenario results">
      <h2>{scenarios[run.config.scenario]?.title} results</h2>
      <div className={css.resultTable}><table>
        <caption>Simulated outcomes for {result.workload_events} shared workload events</caption>
        <thead><tr><th scope="col">Metric</th><th scope="col">Baseline</th><th scope="col">CORE-assisted</th></tr></thead>
        <tbody>{metrics.map(([key, label]) => <tr key={key}><th scope="row">{label}</th>
          <td>{formatMetric(key, result.baseline[key])}</td><td>{formatMetric(key, result.assisted[key])}</td></tr>)}</tbody>
      </table></div>
      <details><summary>Evidence and assumptions</summary>
        <p>{run.engine_version} · Seed {run.config.seed} · Simulated evidence</p>
        <p className={css.workloadDigest}>Workload SHA-256 <code>{result.workload_digest}</code></p>
        <dl>{Object.entries(result.assumptions).map(([key, value]) => <div key={key}>
          <dt>{key.replaceAll('_', ' ')}</dt><dd>{typeof value === 'object' ?
            Object.entries(value).map(([task, minutes]) => `${task} ${minutes}`).join(', ') : value}</dd>
        </div>)}</dl>
      </details>
    </section>}
  </div>;
}
