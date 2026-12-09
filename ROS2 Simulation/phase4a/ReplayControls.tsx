'use client';

import { useEffect, useRef, useState } from 'react';
import samples from '../phase3/delivery-replay.json';
import type { mountHotel } from './viewer';
import styles from './preview.module.css';

const duration = Math.ceil(samples[samples.length - 1].t * 10) / 10;
const descriptions: Record<string, string> = {
  loading: 'Approaching the loading bay', load: 'Waiting for loading', departing: 'Closing the bin',
  outbound: 'Travelling to Room 102', collection: 'Waiting for collection', returning: 'Returning to the dock',
};

export default function ReplayControls({ viewer }: { viewer: ReturnType<typeof mountHotel> }) {
  const [playing, setPlaying] = useState(false);
  const [mode,setMode]=useState<'overview'|'follow'|'onboard'>('overview');
  const [elapsed, setElapsed] = useState(0);
  const clock = useRef(0);
  const sample = samples.findLast(row => row.t <= elapsed) ?? samples[0];

  useEffect(() => () => viewer.endReplay(), [viewer]);
  useEffect(() => { viewer.showSample({...sample,destination:'102'}); }, [viewer, sample]);
  useEffect(() => {
    if (!playing) return;
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      clock.current = Math.min(duration, clock.current + (now - previous) / 1000);
      previous = now;
      setElapsed(clock.current);
      if (clock.current === duration) setPlaying(false);
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing]);

  function seek(time: number) { clock.current = time; setElapsed(time); }
  function camera(next: typeof mode) {
    if(next==='onboard')viewer.firstPerson();
    else if(next==='follow')viewer.followRobot(true);
    else viewer.select('ground');
    setMode(next);
  }

  return <div className={styles.playback}>
    <button type="button" onClick={() => {
      if (elapsed === duration) seek(0);
      setPlaying(!playing);
    }}>{playing ? 'Pause' : elapsed === duration ? 'Replay delivery' : 'Play delivery'}</button>
    <input type="range" aria-label="Delivery playback time" min={0} max={duration} step="0.1"
      value={elapsed} onChange={e => seek(Number(e.target.value))} />
    <span>{Math.floor(elapsed)} s · {elapsed === duration ? 'Back at the dock' : descriptions[sample.stage]}</span>
    <div role="group" aria-label="Replay camera">
      <button type="button" aria-pressed={mode==='overview'} onClick={() => camera('overview')}>Overview</button>
      <button type="button" aria-pressed={mode==='follow'} onClick={() => camera('follow')}>Follow robot</button>
      <button aria-pressed={mode==='onboard'} onClick={()=>camera('onboard')}>Robot POV</button>
    </div>
  </div>;
}
