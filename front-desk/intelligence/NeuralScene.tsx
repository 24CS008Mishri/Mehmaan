'use client';

import { useEffect, useRef, useState } from 'react';
import { mountNeuralScene } from './neural-renderer';
import { modules, type Activity, type Module } from './contracts';
import css from './core.module.css';

export default function NeuralScene({ selected, signals, select }: {
  selected: Module | null; signals: Activity[]; select: (id: Module) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<ReturnType<typeof mountNeuralScene> | null>(null);
  const onSelect = useRef(select);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  useEffect(() => { onSelect.current = select; }, [select]);
  useEffect(() => {
    const element = host.current!;
    const lost = () => setFailed(true);
    element.addEventListener('webglcontextlost', lost, true);
    try { renderer.current = mountNeuralScene(element, id => onSelect.current(id)); }
    catch { queueMicrotask(lost); }
    return () => {
      element.removeEventListener('webglcontextlost', lost, true);
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, []);
  useEffect(() => { renderer.current?.focus(selected); }, [selected]);
  useEffect(() => { if (!paused) renderer.current?.pulse(signals); }, [signals, paused]);
  return <section className={css.scene} aria-label="Neural topology">
    <div className={css.sceneHeader}><div><h2>Neural topology</h2><p>Connections pulse with recorded activity</p></div>
      <div><button onClick={() => setPaused(current => !current)}>{paused ? 'Resume activity animation' : 'Pause activity animation'}</button>
        <button onClick={() => renderer.current?.focus(null)}>Reset camera</button></div></div>
    <div ref={host} className={css.canvas} aria-hidden="true" />
    {failed && <p className={css.fallback}>3D rendering unavailable. Select a subsystem below.</p>}
    <div className={css.modules} aria-label="Select subsystem">
      {Object.entries(modules).map(([id, module]) => <button key={id}
        aria-pressed={id === selected} title={module.status} onClick={() => select(id as Module)}>
        <i style={{ background: module.color }} />{module.label}
      </button>)}
    </div>
  </section>;
}
