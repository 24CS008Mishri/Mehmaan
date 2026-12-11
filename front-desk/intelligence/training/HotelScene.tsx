'use client';

import { useEffect, useRef, useState } from 'react';
import { mountHotel } from './hotel-renderer';
import { scenarioNames, type Job } from './contracts';
import css from './training.module.css';

const stages = ['Virtual hotel', 'Generation', 'Validation', 'Features', 'Training', 'Evaluation', 'Registry'];
function actualStage(job?: Job) {
  if (!job || job.status !== 'running') return -1;
  const stage = job.stage.split(':')[0];
  return ['starting', 'generating', 'validating', 'preparing-features', 'training', 'evaluating', 'publishing'].indexOf(stage);
}

export default function HotelScene({ rooms, occupied, scenario, job }: {
  rooms: number; occupied: number; scenario: string; job?: Job;
}) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<ReturnType<typeof mountHotel> | null>(null);
  const [room, setRoom] = useState(-1);
  const [floor, setFloor] = useState(-1);
  const [detail, setDetail] = useState(-1);
  const [failed, setFailed] = useState(false);
  const stage = actualStage(job);
  const episode = job?.status === 'running' ? job.result.episode : undefined;
  const previewOccupied = Math.min(rooms, episode?.occupied ?? occupied);
  const previewScenario = episode?.scenario ?? scenario;
  useEffect(() => {
    const node = host.current!;
    const lost = () => setFailed(true);
    node.addEventListener('webglcontextlost', lost, true);
    try { renderer.current = mountHotel(node, setRoom, setDetail); }
    catch { queueMicrotask(lost); }
    return () => {
      node.removeEventListener('webglcontextlost', lost, true);
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, []);
  useEffect(() => { renderer.current?.update(rooms, previewOccupied, room, floor, previewScenario); },
    [rooms, previewOccupied, room, floor, previewScenario]);
  useEffect(() => { renderer.current?.stage(stage); }, [stage]);
  return <section className={css.card} aria-label="Virtual hotel and learning pipeline">
    <div className={css.title}><div><h2>Experimental Hotel</h2><p>{episode ? 'Generated day ' + episode.day : 'Synthetic configuration'}
      {' · '}{previewOccupied}/{rooms} occupied</p></div>
      <button onClick={() => renderer.current?.reset()} disabled={failed}>Reset camera</button></div>
    <div className={css.canvas} ref={host} aria-hidden="true" />
    {failed && <p role="status">3D is unavailable. Use the floor, room, and stage selectors below.</p>}
    <div className={css.controls}>
      <label>Floor<select value={floor} onChange={e => { setFloor(Number(e.target.value)); setRoom(-1); }}>
        <option value={-1}>All floors</option>
        {Array.from({ length: Math.ceil(rooms / 20) }, (_, index) => <option key={index} value={index}>Floor {index + 1}</option>)}
      </select></label>
      <label>Room<select value={room >= rooms ? -1 : room} onChange={e => setRoom(Number(e.target.value))}>
        <option value={-1}>Select room</option>
        {Array.from({ length: rooms }, (_, index) => index).filter(index => floor === -1 || Math.floor(index / 20) === floor)
          .map(index => <option key={index} value={index}>Experimental room {index + 1}</option>)}
      </select></label>
      {room >= 0 && room < rooms && <output>Experimental room {room + 1} · {room * previewOccupied % rooms >= rooms - previewOccupied ? 'Occupied' : 'Available'}</output>}
    </div>
    <p>{scenarioNames[previewScenario as keyof typeof scenarioNames]}{episode && ' · ' + episode.orders + ' virtual orders'}</p>
    <div className={css.pipeline} aria-label="Learning stages">
      {stages.map((label, index) => <button key={label} data-active={stage === index} aria-pressed={detail === index}
        onClick={() => setDetail(index)}>{label}</button>)}
    </div>
    <p aria-live="polite">{detail >= 0 ? stages[detail] + ' · ' : ''}
      {job ? `${job.kind} · ${job.status} · ${job.stage.replaceAll('-', ' ')} · ${job.units} completed units` : 'Waiting for a job'}</p>
  </section>;
}
