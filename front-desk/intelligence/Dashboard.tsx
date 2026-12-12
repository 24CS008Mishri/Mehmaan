'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import ActivityPanel from './ActivityPanel';
import { coreStatus, modules, type Experience, type Health, type Module, type Summary } from './contracts';
import { readCore, useActivity } from './useActivity';
import voiceEvaluation from '../../lib/agents/evaluation/phase62-summary.json';
import css from './core.module.css';

const NeuralScene = dynamic(() => import('./NeuralScene'), { ssr: false, loading: () => <p className={css.empty}>Opening neural topology…</p> });
const TrainingLab = dynamic(() => import('./training/TrainingLab'));
const Evolution = dynamic(() => import('./training/Evolution'));
const Governance = dynamic(() => import('./training/Governance'));
const Explorer = dynamic(() => import('./memory/Explorer'), { ssr: false });
const DigitalTwin = dynamic(() => import('./operations/DigitalTwin'));
const Operations = dynamic(() => import('./operations/Operations'), { ssr: false });
const sections = {
  overview: ['Neural Overview', 'Monitor activity and evidence from connected hotel operations.'],
  training: ['Training Laboratory', 'Generate synthetic hotel data, train models, and review held-out evaluations.'],
  memory: ['Memory Explorer', 'Inspect evidence and teach VAANI in an isolated sandbox.'],
  evolution: ['Brain Evolution', 'Compare model versions and inspect registry history.'],
  'digital-twin': ['Digital Twin', 'Compare operating policies in the canonical hotel.'],
  governance: ['AI Governance', 'Review eligibility, model decisions and cleanup recovery.'],
};
const agentStages: Record<string, string> = {
  'turn.received': 'Transcript turns', 'turn.clarification_requested': 'Clarifications',
  'turn.response_generated': 'Replies generated', 'action.confirmation_requested': 'Previews',
  'action.committed': 'Turns with committed receipts', 'action.failed': 'Failed actions',
};

export default function Dashboard({ section, operations = false, hotel = false }: { section: string; operations?: boolean; hotel?: boolean }) {
  const overview = section === 'overview';
  const current = sections[section as keyof typeof sections] ?? sections.overview;
  const [health, setHealth] = useState<Health | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [selected, setSelected] = useState<Module | null>(null);
  const [experiences, setExperiences] = useState<Experience[]>([]);
  const [offline, setOffline] = useState(false);
  const [detail, setDetail] = useState<Experience | null>(null);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const { events, signal, transport } = useActivity(overview);
  useEffect(() => {
    const controller = new AbortController();
    let refreshTimer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        if (document.hidden) return;
        if (overview) {
          const data = await readCore<{ health: Health; summary: Summary; experiences: Experience[];
            statuses: Record<string, string> }>('overview', controller.signal);
          if (controller.signal.aborted) return;
          setHealth(data.health);
          setSummary(data.summary);
          setExperiences(data.experiences);
          setStatuses(data.statuses);
        } else {
          const result = await readCore<Health>('health', controller.signal);
          if (controller.signal.aborted) return;
          setHealth(result);
        }
        setOffline(false);
      } catch { if (!controller.signal.aborted) setOffline(true); }
      finally { if (!controller.signal.aborted) refreshTimer = setTimeout(() => void refresh(), 4000); }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(refreshTimer); };
  }, [overview]);
  const count = (status: string) => summary?.experiences.filter(item => item.status === status).reduce((n, item) => n + item.count, 0);
  const status = offline ? 'Offline' : health ? coreStatus(health) : 'Connecting';
  const peak = Math.max(1, ...(summary?.timeline.map(entry => entry.count) ?? []));
  return <div className={css.shell}>
    <header className={css.top}>
      <Link href="/login" className={css.brand}><i /> MEHMAAN <b>CORE</b></Link>
      <span className={css.status} data-status={status}>{status}</span>
      <Link href="/login" className={css.desk}>Front desk ↗</Link>
    </header>
    <div className={css.workspace}>
      <aside className={css.sidebar}>
        <p>Command Centre</p>
        <nav aria-label="Intelligence modules">{Object.entries(sections).map(([key, [title]]) =>
          <Link key={key} href={key === 'overview' ? '/core' : '/core/' + key}
            aria-current={key === section ? 'page' : undefined}>{title}</Link>)}</nav>
        <dl><dt>Database</dt><dd>{offline ? 'Unavailable' : health?.database ?? 'Checking'}</dd>
          <dt>Worker</dt><dd>{offline ? 'Unknown' : health?.worker ?? 'Checking'}</dd></dl>
      </aside>
      <main className={css.main}>
        <div className={css.heading}><div><h1>{operations ? 'Predictive Operations' : current[0]}</h1><p>{operations ? 'Inventory, room readiness and floor workload for Reception.' : current[1]}</p></div>
          {overview && <span>{offline ? 'Last known data' : 'Current staff scope'}</span>}</div>
        {hotel && (overview || section === 'digital-twin') && <div className={css.selection}>
          <Link href={operations ? '/core/digital-twin' : '/core/digital-twin/operations'}>{operations ? 'Open hotel architecture' : 'Open Predictive Operations →'}</Link>
        </div>}
        {overview && <>
          <div className={css.metrics} aria-label="CORE metrics">
            {[['Recorded events', summary?.total], ['Validated experiences', count('validated')],
              ['Pending experiences', count('pending')], ['Active models', summary?.models],
              ['Operational memories', summary?.operationalMemories]].map(([label, value]) =>
              <div key={label}><span>{label}</span><strong>{value ?? '—'}</strong>
                {label === 'Active models' && value === 0 && <small>Awaiting activation</small>}</div>)}
          </div>
          <div className={css.grid}>
            <NeuralScene selected={selected} signals={signal} select={setSelected} />
            <ActivityPanel events={events.map(event => ({ ...event, status: statuses[event.id] ?? event.status }))}
              selected={selected} select={setSelected} transport={transport} />
          </div>
          {selected && <p className={css.selection}>{modules[selected].label} · {modules[selected].status}</p>}
          <div className={css.analytics}>
            <section><h2>Event volume</h2><p>Past 60 minutes</p>
              <div className={css.timeline} aria-label="Recorded event volume by minute">
                {summary?.timeline.some(point => point.count) ? summary.timeline.map(point =>
                  <i key={point.minute} style={{ height: point.count ? Math.max(5, point.count / peak * 100) + '%' : '0' }}
                    title={new Date(point.minute).toLocaleTimeString() + ' · ' + point.count}
                    aria-label={new Date(point.minute).toLocaleTimeString() + ', ' + point.count + ' events'} />) : <p>No volume recorded.</p>}
              </div>
            </section>
            <section><h2>Subsystem activity</h2><p>Past 60 minutes</p>
              {summary?.subsystems.length ? <ul>{summary.subsystems.map(item =>
                <li key={item.subsystem}>{modules[item.subsystem]?.label ?? item.subsystem}<b>{item.count}</b></li>)}</ul> : <p>No recent subsystem activity.</p>}
            </section>
            <section><h2>Experience composition</h2><p>Recorded outcomes by provenance</p>
              {summary?.experiences.length ? <ul>{summary.experiences.map(item =>
                <li key={item.source + item.status}>{item.source} · {item.status}<b>{item.count}</b></li>)}</ul> : <p>No experiences collected.</p>}
            </section>
            <section><h2>Outbox</h2><p>Scoped delivery state</p><ul>{['pending', 'processing', 'delivered', 'failed'].map(state =>
              <li key={state}>{state}<b>{summary ? summary.queue.find(entry => entry.status === state)?.count ?? 0 : '—'}</b></li>)}</ul></section>
            <section><h2>VAANI memory and feedback</h2>
              {summary?.vaani?.length ? <ul>{summary.vaani.map(item => <li key={item.type}>
                {item.type.replaceAll('.', ' ')}<b>{item.count}</b></li>)}</ul> : <p>No scoped activity recorded.</p>}
            </section>
            <section><h2>Assistant activity</h2><p>Past 60 minutes</p>
              {summary?.agentActivity?.length ? <ul>{summary.agentActivity.map(({ agent, type, count }) =>
                <li key={`${agent}:${type}`}>{modules[agent].label} · {agentStages[type] ?? type}<b>{count}</b></li>)}</ul> :
                <p>No assistant activity recorded in this scope.</p>}
            </section>
            <section><h2>Voice evaluation</h2><p>Phase 6.2 synthetic transcripts</p>
              <ul>
                <li>Turn success<b>{voiceEvaluation.synthetic.success}</b></li>
                <li>Instrumented intent macro F1<b>{voiceEvaluation.synthetic.intentMacroF1}</b></li>
                <li>Exact SKU and quantity<b>{voiceEvaluation.synthetic.skuQuantityExact}</b></li>
                <li>Contextual follow-ups<b>{voiceEvaluation.synthetic.referenceSuccess}</b></li>
                {Object.entries(voiceEvaluation.synthetic.roles).map(([role, score]) => <li key={role}>{role}<b>{score}</b></li>)}
                {Object.entries(voiceEvaluation.synthetic.languages).map(([language, score]) => <li key={language}>{language}<b>{score}</b></li>)}
              </ul>
              <p>Phase 6.1 mocked Chrome playback callback, {voiceEvaluation.mockedPhase61.samplesPerGroup} turns per group</p>
              <ul><li>Ordinary median<b>{voiceEvaluation.mockedPhase61.ordinaryMedianMs} ms</b></li>
                <li>Ambiguous median<b>{voiceEvaluation.mockedPhase61.ambiguousMedianMs} ms</b></li></ul>
            </section>
          </div>
          <section className={css.experiences}><h2>Validated experience evidence</h2>
            {experiences.filter(item => item.status === 'validated').length ? <ul>{experiences.filter(item => item.status === 'validated')
              .map(item => <li key={item.id}><button onClick={() => setDetail(detail?.id === item.id ? null : item)}>
                {item.task.replaceAll('_', ' ')} · {item.source}</button></li>)}</ul> : <p>No validated experiences in this scope.</p>}
            {detail && <dl><dt>Source event</dt><dd><code>{detail.evidence}</code></dd><dt>Feature version</dt><dd>{detail.version}</dd>
              <dt>Observed outcome</dt><dd><code>{JSON.stringify(detail.labels)}</code></dd></dl>}
          </section>
        </>}
        {section === 'training' && <TrainingLab />}
        {section === 'evolution' && <Evolution />}
        {section === 'memory' && <Explorer />}
        {section === 'digital-twin' && (operations && hotel ? <Operations /> : <DigitalTwin />)}
        {section === 'governance' && <Governance />}
      </main>
    </div>
  </div>;
}
