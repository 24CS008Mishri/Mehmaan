'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useStore } from '../../lib/store';
import Simulation from './Simulation';
import type { Snapshot } from './types';
import ArchitecturalView from '../phase4a/ArchitecturalView';

import type { View } from '../phase4a/viewer';
import { views } from '../phase4a/views';
import styles from './simulation.module.css';

export function GroundFloorReplay() {
  return <section className="ops-panel" aria-label="Ground-floor simulation">
    <h2 className="card-title">Ground-floor delivery simulation</h2>
    <p>Recorded Gazebo run · Reception → Room 102 → Charging dock</p>
    <ArchitecturalView view="ground" replay />
  </section>;
}

export default function GroundFloorPreview() {
  const { state, actor } = useStore();
  const [selected, setSelected] = useState<View | 'live' | 'replay'>('live');
  const [previous, setPrevious] = useState<'live' | 'replay'>('live');
  const [liveMode, setLiveMode] = useState<'overview' | 'follow' | 'lidar'>('overview');
  const [initial, setInitial] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const role = actor?.role === 'guest' ? 'guest' : 'staff';
  const live = Boolean(state.hotelSimulation || state.simulation);
  const reception = actor?.role === 'staff';
  const model = reception ? views.find(view => view.id === selected) : undefined;
  const showLive = live && !model && selected !== 'replay';
  useEffect(() => {
    if (!showLive) return;
    const abort = new AbortController();
    fetch('/api/simulation/' + role, { cache: 'no-store', signal: abort.signal }).then(async response => {
      if (!response.ok) throw Error();
      const data: Snapshot = await response.json();
      if (!abort.signal.aborted && data.actor === actor?.id) { setInitial(data); setFailed(false); }
    }).catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [role, actor?.id, showLive]);
  const floorButtons = reception && views.map(view =>
    <button type="button" key={view.id} aria-pressed={model?.id === view.id} onClick={() => {
      if (!model) setPrevious(showLive ? 'live' : 'replay');
      setSelected(view.id);
    }}>{view.title}</button>);
  function openLive(mode: typeof liveMode) {
    setLiveMode(mode);
    setSelected('live');
  }
  if (model) return <section className={styles.expandedModel} aria-label={model.title}>
    <ArchitecturalView view={model.id} />
    <nav className={styles.camera} aria-label="View controls">
      <button type="button" onClick={() => { setLiveMode('overview'); setSelected(previous); }}>← Back</button>
      {floorButtons}
      {live && <><button type="button" onClick={() => openLive('follow')}>Follow robot</button>
        <button type="button" onClick={() => openLive('lidar')}>LiDAR view</button></>}
    </nav>
  </section>;
  return <>
    {(live || reception) && <nav className="ops-delivery-actions" aria-label="Fleet views">
      {live && <button className="btn btn-secondary" type="button" aria-pressed={showLive} onClick={() => openLive('overview')}>Live simulation</button>}
      <button className="btn btn-secondary" type="button" aria-pressed={!showLive} onClick={() => setSelected('replay')}>Recorded delivery</button>
      {live && <Link href={'/simulation/' + role} prefetch={false}>Open full live view</Link>}
      {(!showLive || !initial || initial.actor !== actor?.id) && floorButtons}
    </nav>}
    {!showLive ? <GroundFloorReplay /> : initial && initial.actor === actor?.id ?
      <Simulation initial={initial} selected={null} embedded viewButtons={floorButtons} initialMode={liveMode} /> :
      <p role="status">{failed ? 'Live view unavailable. Open the recorded delivery to explore the route.' : 'Opening the live simulation…'}</p>}
  </>;
}
