'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { demoInputs, modelNames, modelTasks, scenarioNames, type ModelTask } from './contracts';
import ModelReport from './ModelReport';
import { useLab } from './useLab';
import css from './training.module.css';
import { capacity, rooms as canonicalRooms } from '../../../lib/hotel/layout';
import CanonicalHotelView from '../../CanonicalHotelView';

const HotelScene = dynamic(() => import('./HotelScene'), { ssr: false });
const defaults = { rooms: capacity, hotel_mode: 'canonical' as 'canonical' | 'experimental', days: 90, occupancy: .72, orders: 1.6, seed: 42,
  scenario: 'mixed', profile: 'smoke', languages: { en: 25, hi: 25, gu: 25, hinglish: 25 } };

export default function TrainingLab() {
  const { data, error, busy, send } = useLab();
  const [config, setConfig] = useState(defaults);
  const [tasks, setTasks] = useState<ModelTask[]>([...modelTasks]);
  const [datasetId, setDataset] = useState('');
  const [modelId, setModel] = useState('');
  const [family, setFamily] = useState<ModelTask>('intent');
  const [input, setInput] = useState(JSON.stringify(demoInputs.intent, null, 2));
  const [prediction, setPrediction] = useState<object>();
  const [invalidInput, setInvalidInput] = useState(false);
  const dataset = data?.datasets.find(row => row.dataset_id === datasetId) ?? data?.datasets[0];
  const model = data?.models.find(row => row.model_id === modelId) ?? data?.models[0];
  const job = data?.jobs.find(row => row.status === 'running') ?? data?.jobs[0];
  const episode = job?.status === 'running' && job.kind === 'dataset' ? job.result.episode : undefined;
  const syntheticOccupied = Math.round(capacity * config.occupancy);
  const languagesValid = Object.values(config.languages).reduce((total, weight) => total + weight, 0) === 100;
  const dailyOrders = config.rooms * config.occupancy * config.orders;
  const estimates = Object.values(config.languages).reduce((count, weight) => {
    if (!weight) return count;
    const variants = Math.max(4, Math.round(weight * (config.profile === 'smoke' ? .5 : 1)));
    return count + 5 * (8 + 2 * Math.min(25, variants) + Math.min(config.rooms, variants));
  }, 0) + 8 * config.days * Math.min(config.profile === 'smoke' ? 16 : 48, Math.round(dailyOrders))
    + 4 * Math.max(0, config.days - 7);
  const configValid = config.days >= 30 && config.days <= (config.profile === 'smoke' ? 120 : 730) &&
    config.rooms >= 4 && config.rooms <= 120 && config.occupancy >= .1 && config.occupancy <= 1 &&
    config.orders >= .1 && config.orders <= 5 && Number.isInteger(config.rooms) && Number.isInteger(config.days) &&
    Number.isInteger(config.seed) && config.seed >= 0 && config.seed <= 2 ** 32 - 1 && languagesValid;
  const submit = (body: object) => send('jobs', { key: crypto.randomUUID(), ...body });
  const field = (label: string, key: 'rooms' | 'days' | 'occupancy' | 'orders' | 'seed', min: number, max: number, step = 1) =>
    <label>{label}<input type="number" min={min} max={max} step={step} value={config[key]} onChange={event =>
      setConfig({ ...config, [key]: Number(event.target.value) })} /></label>;
  return <div className={css.lab}>
    {error && <p role="alert" className={css.error}>{error}</p>}
    {data?.feedback && <section className={css.card}><h2>Recommendation feedback candidate</h2>
      <p>{data.feedback.accepted} eligible acceptances · {data.feedback.rejected} eligible rejections.
        {' '}{data.feedback.minimum_per_label} distinct examples per outcome required.</p>
      <button disabled={busy || !dataset || !data.feedback.ready} type="button" onClick={() => dataset && void submit({
        kind: 'train', dataset_id: dataset.dataset_id, tasks: ['recommendation'], include_feedback: true,
      })}>Train candidate with validated feedback</button>
    </section>}
    {data?.models.some(row => row.artifact_ready === false) &&
      <p role="status">An active registry model is unavailable on this machine. Inference uses the available fallback.</p>}
    <div className={css.columns}>
      <section className={css.card}><h2>Simulation configuration</h2>
        <div className={css.inputs}>
          <label>Hotel mode<select value={config.hotel_mode} onChange={event => setConfig({ ...config,
            hotel_mode: event.target.value as typeof config.hotel_mode, rooms: capacity })}>
            <option value="canonical">MEHMAAN Canonical Hotel</option><option value="experimental">Experimental Hotel</option>
          </select></label>
          {config.hotel_mode === 'experimental' ? field('Room count', 'rooms', 4, 120) : <p>{capacity} rooms across three guest floors</p>}
          {field('Virtual days', 'days', 30, config.profile === 'smoke' ? 120 : 730)}
          {field('Occupancy fraction', 'occupancy', .1, 1, .01)}{field('Orders per occupied room', 'orders', .1, 5, .1)}
          {field('Random seed', 'seed', 0, 2 ** 32 - 1)}
          <label>Dataset profile<select value={config.profile} onChange={e => setConfig({ ...config, profile: e.target.value })}>
            <option value="smoke">Smoke</option><option value="larger">Larger</option></select></label>
          <label>Scenario<select value={config.scenario} onChange={e => setConfig({ ...config, scenario: e.target.value })}>
            {Object.entries(scenarioNames).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
        </div>
        <details><summary>Language distribution</summary><div className={css.inputs}>
          {Object.entries(config.languages).map(([language, weight]) => <label key={language}>{language}<input type="number" min={0} max={100}
            value={weight} onChange={e => setConfig({ ...config, languages: { ...config.languages, [language]: Number(e.target.value) } })} /></label>)}
        </div></details>
        <p>Estimated virtual orders · {Math.round(dailyOrders * config.days).toLocaleString()}</p>
        <p>Estimated samples · {estimates.toLocaleString()}</p>
        {!configValid && <p>Use the displayed field ranges and make sure the language weights total 100.</p>}
        <button className={css.primary} disabled={busy || !configValid} onClick={() => void submit({ kind: 'dataset', config })}>Generate dataset</button>
      </section>
      {config.hotel_mode === 'canonical' ? <section className={css.card} aria-label="Canonical training hotel">
        <h2>MEHMAAN Canonical Hotel</h2>
        <p>Synthetic scenario · {episode ? `Virtual day ${episode.day} · ${episode.occupied} occupied · ${episode.orders} orders`
          : `${syntheticOccupied} of ${capacity} rooms occupied`}</p>
        <CanonicalHotelView status={Object.fromEntries(canonicalRooms.map((room, index) => [room,
          index < syntheticOccupied ? 'Synthetic occupied' : 'Synthetic available']))} />
      </section> : <HotelScene rooms={Math.max(4, Math.min(120, Math.round(config.rooms)))}
        occupied={Math.max(0, Math.min(config.rooms, Math.round(config.rooms * config.occupancy)))}
        scenario={config.scenario} job={job} />}
    </div>
    <div className={css.grid}>
      <section className={css.card}><h2>Datasets and splits</h2>
        {dataset ? <>
          <label>Dataset<select value={dataset.dataset_id} onChange={e => setDataset(e.target.value)}>
            {data?.datasets.map(row => <option key={row.dataset_id} value={row.dataset_id}>{row.dataset_id.slice(0, 8)} · v{row.version} · {row.synthetic_samples} rows</option>)}
          </select></label>
          <p>{dataset.synthetic_samples.toLocaleString()} synthetic samples
            {dataset.lineage.validation_failures !== undefined && ` · ${dataset.lineage.validation_failures} validation errors`}
            {dataset.lineage.feedback_rows !== undefined && ` · ${dataset.lineage.feedback_rows} eligible feedback rows`}</p>
          <progress aria-label="Synthetic samples" value={dataset.synthetic_samples} max={dataset.synthetic_samples} />
          <details><summary>Inspect dataset</summary>
            <code>{dataset.checksum}</code>
            {dataset.lineage.safety_examples !== undefined && <p>{dataset.lineage.safety_examples} separate safety probes</p>}
            {dataset.parent_dataset_id && <p>Parent dataset <code>{dataset.parent_dataset_id}</code></p>}
            <div className={css.scroll}><table><thead><tr><th>Task</th><th>Train</th><th>Validation</th><th>Test</th></tr></thead>
              <tbody>{Object.entries(dataset.splits).map(([task, group]) => <tr key={task}><td>{modelNames[task as ModelTask]}</td>
                {['train', 'validation', 'test'].map(split => <td key={split}>
                  <progress className={css.sampleBar} aria-label={task + ' ' + split + ' samples'}
                    value={group.splits[split]} max={group.count} />{group.splits[split].toLocaleString()}
                </td>)}</tr>)}</tbody></table></div>
            {Object.entries(dataset.splits).map(([task, group]) => <details key={task}><summary>{task} distributions</summary>
              {Object.entries({ ...group.classes, ...group.languages }).map(([name, count]) => <p key={name}>
                <progress className={css.sampleBar} aria-label={name} value={count} max={group.count} />
                {name} · {count.toLocaleString()}</p>)}
            </details>)}
            {dataset.lineage.episodes?.map(entry => <p key={entry.day}>{entry.day} · {entry.scenario} · {entry.occupied} occupied · {entry.orders} orders</p>)}
          </details>
        </> : <p>Generate a dataset to inspect counts and independent splits.</p>}
        <fieldset><legend>Models to train</legend>
          {modelTasks.map(task => <label key={task}><input type="checkbox" checked={tasks.includes(task)}
            onChange={() => setTasks(tasks.includes(task) ? tasks.filter(item => item !== task) : [...tasks, task])} />{modelNames[task]}</label>)}
        </fieldset>
        <button className={css.primary} disabled={busy || !dataset || !tasks.length}
          onClick={() => dataset && void submit({ kind: 'train', dataset_id: dataset.dataset_id, tasks })}>Train selected models</button>
      </section>
      <section className={css.card}><h2>Job activity</h2>
        {!data?.jobs.length && <p>Training and dataset jobs will appear here.</p>}
        <div className={css.jobs}>{data?.jobs.map(row => <article key={row.job_id}>
          <strong>{row.kind} · {row.status}</strong><span>{row.stage} · {row.units} completed units · attempt {row.attempts}</span>
          {row.result.reason && <span>{row.result.reason}</span>}
          {['queued', 'running'].includes(row.status) && <button disabled={busy || row.cancel_requested}
            onClick={() => void send('cancel', { job_id: row.job_id })}>{row.cancel_requested ? 'Cancelling' : 'Cancel job'}</button>}
        </article>)}</div>
      </section>
      <section className={css.card}><h2>Evaluation and approval</h2>
        {model ? <>
          <label>Model version<select value={model.model_id} onChange={e => setModel(e.target.value)}>
            {data?.models.map(row => <option key={row.model_id} value={row.model_id}>{modelNames[row.model_task]} v{row.version} · {row.status}</option>)}
          </select></label>
          <ModelReport report={model.evaluation_metrics} />
          <div className={css.controls}>
            <button disabled={busy} onClick={() => void submit({ kind: 'evaluation', model_id: model.model_id, version: model.version })}>Evaluate candidate</button>
            {(model.status === 'candidate' || model.status === 'approved' || model.status === 'active' && model.previous_model_id) &&
              <button disabled={busy} onClick={() => void send('models', { model_id: model.model_id, version: model.version,
                action: model.status === 'candidate' ? 'approve' : model.status === 'approved' ? 'activate' : 'rollback' })}>
                {model.status === 'candidate' ? 'Approve candidate' : model.status === 'approved' ? 'Activate approved model' : 'Restore previous version'}
              </button>}
          </div>
        </> : <p>Complete a training job to review its independent evaluation.</p>}
      </section>
      <section className={css.card}><h2>Inference sandbox</h2><p>Use synthetic inputs. Each response identifies its model or baseline.</p>
        <label>Model family<select value={family} onChange={e => {
          const task = e.target.value as ModelTask;
          setFamily(task); setInput(JSON.stringify(demoInputs[task], null, 2)); setPrediction(undefined);
        }}>{modelTasks.map(task => <option key={task} value={task}>{modelNames[task]}</option>)}</select></label>
        <label>Version 1 features<textarea value={input} rows={7} onChange={e => setInput(e.target.value)} /></label>
        {invalidInput && <p role="alert">Enter a valid JSON feature object.</p>}
        <button disabled={busy} onClick={async () => {
          try {
            const features = JSON.parse(input);
            if (!features || typeof features !== 'object' || Array.isArray(features)) throw Error();
            setInvalidInput(false);
            setPrediction(await send('predict', { task: family, features }));
          } catch { setInvalidInput(true); }
        }}>Run prediction</button>
        {prediction && <pre aria-label="Prediction result">{JSON.stringify(prediction, null, 2)}</pre>}
      </section>
    </div>
  </div>;
}
