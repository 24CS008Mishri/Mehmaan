'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { modelNames, modelTasks, type ModelTask } from './contracts';
import ModelReport from './ModelReport';
import { useLab } from './useLab';
import css from './training.module.css';
const Lineage = dynamic(() => import('./Lineage'), { ssr: false });

export default function Evolution() {
  const { data, error } = useLab();
  const [filter, setFilter] = useState<ModelTask | 'all'>('all');
  const [after, setAfter] = useState('');
  const [selection, select] = useState<string>();
  const nodes = useMemo(() => (data?.models ?? []).filter(model => (filter === 'all' || filter === model.model_task) &&
    (!after || model.created_at.slice(0, 10) >= after)), [data?.models, filter, after]);
  const model = nodes.find(row => row.model_id === selection);
  const dataset = data?.datasets.find(row => row.dataset_id === model?.dataset_id);
  return <div className={css.lab}>
    {error && <p role="alert" className={css.error}>{error}</p>}
    <div className={css.familyTabs} aria-label="Filter model families">
      {(['all', ...modelTasks] as const).map(task => <button key={task} aria-pressed={filter === task}
        onClick={() => setFilter(task)}>{task === 'all' ? 'All families' : modelNames[task]}</button>)}
    </div>
    <label>Versions created on or after <input type="date" value={after} onChange={event => setAfter(event.target.value)} /></label>
    {data && <Lineage models={nodes} selected={selection} select={select} />}
    {model && <section className={css.card} aria-label="Lineage evidence"><h2>{modelNames[model.model_task]} v{model.version}</h2>
      <p>Training run <code>{model.training_run_id}</code></p>
      <p>Dataset <code>{model.dataset_id}</code></p>
      {dataset?.parent_dataset_id && <p>Parent snapshot <code>{dataset.parent_dataset_id}</code></p>}
      {model.previous_model_id && <p>Previous active version <code>{model.previous_model_id}</code></p>}
      <ModelReport report={model.evaluation_metrics} />
    </section>}
    {!data && <p role="status">Loading model registry…</p>}
    {data && <div className={css.grid}>{modelTasks.filter(task => filter === 'all' || task === filter).map(task => {
      const versions = data.models.filter(model => model.model_task === task).sort((a, b) => b.version - a.version);
      const active = versions.find(model => model.status === 'active');
      const reference = active ?? versions[0];
      const manifest = data.datasets.find(dataset => dataset.dataset_id === reference?.dataset_id);
      const comparable = reference && manifest ? versions.filter(model =>
        model.evaluation_metrics.metric === reference.evaluation_metrics.metric &&
        model.evaluation_metrics.samples === reference.evaluation_metrics.samples &&
        data.datasets.some(dataset => dataset.dataset_id === model.dataset_id && dataset.checksum === manifest.checksum)) : [];
      return <section className={css.card} key={task}>
        <div className={css.title}><h2>{modelNames[task]}</h2><span className={css.state} data-status={active?.status}>
          {active ? 'Active v' + active.version : 'No active version'}</span></div>
        {!versions.length && <p>Train this family in the Training Laboratory to see its first evaluation.</p>}
        {comparable.length > 1 && <details><summary>Compare versions on the same held-out snapshot</summary>
          {comparable.map(model => <p key={model.model_id}>v{model.version} · {model.evaluation_metrics.candidate.toFixed(3)}
            {' · '}{model.hyperparameters.fit_seconds}s fit · {model.status}</p>)}
        </details>}
        {versions.map(model => <details className={css.version} key={model.model_id} open={model === versions[0] || undefined}>
          <summary>v{model.version} · {model.algorithm} · {model.status}</summary>
          <ModelReport report={model.evaluation_metrics} />
          <dl><dt>Fit duration</dt><dd>{model.hyperparameters.fit_seconds}s</dd>
            <dt>Artifact size</dt><dd>{model.dependency_metadata.bytes.toLocaleString()} bytes</dd>
            <dt>Recorded mean inference</dt><dd>{model.average_latency === null ? 'No recorded calls' : Number(model.average_latency).toFixed(2) + ' ms'}</dd>
            <dt>Dataset</dt><dd><code>{model.dataset_id}</code></dd>
            <dt>Artifact SHA-256</dt><dd><code>{model.artifact_checksum}</code></dd></dl>
          {model.history.length > 0 && <details><summary>Evaluation history</summary>
            {model.history.map(row => <article key={row.evaluated_at}>
              <p><time dateTime={row.evaluated_at}>{new Date(row.evaluated_at).toLocaleString()}</time></p>
              <ModelReport report={row.results} />
            </article>)}
          </details>}
        </details>)}
      </section>;
    })}</div>}
  </div>;
}
