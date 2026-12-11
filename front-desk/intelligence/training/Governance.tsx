'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import ModelReport from './ModelReport';
import { useLab } from './useLab';
import { modelNames } from './contracts';
import css from './training.module.css';

type Report = {
  settings: { enabled: boolean; decision: { reason?: string; checked_at?: string } } | null;
  eligibility: { accepted: number; rejected: number; minimum_per_label: number; ready: boolean; basis: string;
    exclusions: Record<string, number | boolean>; excluded_families: Record<string, string>;
    experience_counts: { source: string; validation_status: string; samples: number }[] };
  audit: { action: string; model_id?: string; model_version?: number; reason: string; occurred_at: string; resource_ref?: string }[];
  cleanup: { event_id: string; retry_count: number; committed_at: string }[];
  monitoring: { predictions: number; labeled: number; mae: number | null; wape: number | null; latency_ms: number | null;
    window_days: number; drift: { current: number; reference: number; item_mix_distance: number | null; minimum_per_window: number } };
  scheduler_scope: string;
};

export default function Governance() {
  const { data, error: labError, refresh } = useLab();
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const read = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/core/governance', { signal, cache: 'no-store' });
      if (!response.ok) throw new Error('Governance service is unavailable.');
      setReport(await response.json());
    } catch (failure) { if (!signal?.aborted) setError((failure as Error).message); }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const start = setTimeout(() => void read(controller.signal), 0);
    const timer = setInterval(() => { if (!document.hidden) void read(controller.signal); }, 10000);
    return () => { controller.abort(); clearTimeout(start); clearInterval(timer); };
  }, [read]);
  async function execute(path: string, body: object) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/core/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'The governance action could not be applied.');
      setNotice('Governance action recorded.');
      await Promise.all([read(), refresh()]);
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <div className={css.lab}>
    {(error || labError) && <p role="alert" className={css.error}>{error || labError}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className={css.grid}>
      <section className={css.card} aria-label="Learning eligibility"><h2>Learning eligibility</h2>
        {report ? <><p>{report.eligibility.basis}.</p><p>{report.eligibility.accepted} accepted, {report.eligibility.rejected} rejected.
          Minimum {report.eligibility.minimum_per_label} per label. {report.eligibility.ready ? 'Threshold met.' : 'Insufficient evidence.'}</p>
          <p>{report.settings?.decision.reason ?? (report.settings?.enabled ? 'Waiting for scheduler.' : 'Automatic training is paused.')}</p>
          {report.scheduler_scope === 'demo' && <button disabled={busy} onClick={() =>
            void execute('governance', { action: report.settings?.enabled ? 'pause' : 'resume' })}>
            {report.settings?.enabled ? 'Pause automatic training' : 'Resume automatic training'}
          </button>}
          <details><summary>Evidence and eligibility policy</summary>
            <ul>{report.eligibility.experience_counts.map(row => <li key={row.source + row.validation_status}>{row.source} · {row.validation_status} · {row.samples}</li>)}</ul>
            <ul>{Object.entries(report.eligibility.exclusions).map(([key, value]) => <li key={key}>{key.replaceAll('_', ' ')} · {String(value)}</li>)}</ul>
            <ul>{Object.entries(report.eligibility.excluded_families).map(([key, value]) => <li key={key}>{key} · {value}</li>)}</ul>
          </details></> : <p>Loading eligibility…</p>}
      </section>
      <section className={css.card} aria-label="Model monitoring"><h2>Operational monitoring</h2>
        {report && <><p>{report.monitoring.labeled} of {report.monitoring.predictions} shadow predictions linked to outcomes in {report.monitoring.window_days} days.</p>
          <p>{report.monitoring.mae === null ? 'No labeled forecast error available.' : `Allocation MAE ${Number(report.monitoring.mae).toFixed(2)} units.`}</p>
          <p>{report.monitoring.latency_ms === null ? 'No inference latency available.' : `Mean inference ${Number(report.monitoring.latency_ms).toFixed(1)} ms.`}</p>
          <p>SKU mix · {report.monitoring.drift.current} current and {report.monitoring.drift.reference} reference predictions.
            {report.monitoring.drift.item_mix_distance === null ? ` At least ${report.monitoring.drift.minimum_per_window} in each 15-day window are needed.` :
              ` Total variation distance ${report.monitoring.drift.item_mix_distance.toFixed(3)}.`}</p></>}
      </section>
    </div>
    <section className={css.card} aria-label="Model decisions"><h2>Model decisions</h2>
      <Link href="/core/evolution">Inspect model lineage</Link>
      <label>Rejection reason <input value={reason} maxLength={240} onChange={event => setReason(event.target.value)} /></label>
      {data?.models.map(model => <details key={model.model_id} className={css.version}>
        <summary>{modelNames[model.model_task]} v{model.version} · {model.status}
          {model.artifact_ready === undefined ? '' : model.artifact_ready ? ' · Artifact verified' : ' · Artifact unavailable'}</summary>
        <ModelReport report={model.evaluation_metrics} />
        <div className={css.controls}>
          {model.status === 'candidate' && model.evaluation_metrics.passed && <button disabled={busy}
            onClick={() => void execute('lab/models', { model_id: model.model_id, version: model.version, action: 'approve' })}>Approve</button>}
          {['candidate', 'approved'].includes(model.status) && <button disabled={busy || reason.trim().length < 3}
            onClick={() => void execute('lab/models', { model_id: model.model_id, version: model.version, action: 'reject', reason: reason.trim() })}>Reject</button>}
          {model.status === 'approved' && <button disabled={busy}
            onClick={() => void execute('lab/models', { model_id: model.model_id, version: model.version, action: 'activate' })}>Activate</button>}
          {model.status === 'active' && model.previous_model_id && <button disabled={busy}
            onClick={() => void execute('lab/models', { model_id: model.model_id, version: model.version, action: 'rollback' })}>Roll back</button>}
          <button disabled={busy} onClick={() => void execute('lab/jobs', { key: crypto.randomUUID(), kind: 'evaluation',
            model_id: model.model_id, version: model.version })}>Queue validation evaluation</button>
        </div>
      </details>)}
      {!data?.models.length && <p>No model versions recorded in this scope.</p>}
    </section>
    <div className={css.grid}>
      <section className={css.card} aria-label="Failed memory cleanup"><h2>Failed memory cleanup</h2>
        {report?.cleanup.length ? report.cleanup.map(job => <div key={job.event_id}><p>{job.retry_count} attempts · {job.event_id}</p>
          <button disabled={busy} onClick={() => void execute('governance', { action: 'recover_cleanup', event_id: job.event_id })}>Requeue cleanup</button></div>) :
          <p>No terminal cleanup failures in this scope.</p>}
      </section>
      <section className={css.card} aria-label="Training failures"><h2>Training failures</h2>
        {data?.jobs.some(job => job.status === 'failed') ? data.jobs.filter(job => job.status === 'failed').map(job =>
          <p key={job.job_id}>{job.kind} · {job.result.reason ?? job.stage} · {job.attempts} attempts</p>) : <p>No recent failed jobs.</p>}
      </section>
    </div>
    <section className={css.card} aria-label="Governance audit"><h2>Governance audit</h2>
      {report?.audit.length ? <ul>{report.audit.map((row, index) => <li key={row.occurred_at + index}>
        {row.action.replaceAll('_', ' ')} · {row.model_version ? `v${row.model_version}` : row.resource_ref} · {row.reason} · {new Date(row.occurred_at).toLocaleString()}
      </li>)}</ul> : <p>No governance decisions recorded.</p>}
    </section>
  </div>;
}
