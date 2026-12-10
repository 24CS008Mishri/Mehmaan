'use client';

import { useEffect, useRef, useState } from 'react';
import ReplayControls from './ReplayControls';
import type { mountHotel, View } from './viewer';
import styles from './preview.module.css';

export default function ArchitecturalView({ view, replay = false }: { view: View; replay?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof mountHotel> | null>(null);
  const current = useRef(view);
  const [engine, setEngine] = useState<ReturnType<typeof mountHotel> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { current.current = view; viewer.current?.select(view); }, [view,replay]);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let active = true;
    const lost = () => setFailed(true);
    el.addEventListener('webglcontextlost', lost, true);
    void import('./viewer').then(({ mountHotel }) => {
      if (!active) return;
      viewer.current = mountHotel(el);
      viewer.current.select(current.current); setEngine(viewer.current);
    }).catch(() => { if (active) setFailed(true); });
    return () => {
      active = false; el.removeEventListener('webglcontextlost', lost, true);
      viewer.current?.dispose(); viewer.current = null;
    };
  }, []);
  return <><div className={styles.stage}>
    <div className={styles.canvas} ref={host} />
    {engine && !replay && !failed && (view==='exterior'||view==='ground') && <div className={styles.shots} aria-label="Camera presets">
      {view==='exterior'?<button onClick={()=>engine.compose('pool')}>Pool terrace</button>:<>
        <button onClick={()=>engine.compose('reception')}>Reception</button><button onClick={()=>engine.compose('dining')}>Saffron Court</button></>}
    </div>}
    {engine && !replay && !failed && <button className={styles.reset} onClick={() => engine.select(view)}>Reset view</button>}
    {(!engine || failed) && <div role="status" className={styles.message}>
      {failed ? '3D rendering is unavailable in this browser.' : 'Opening the model…'}
    </div>}
  </div>
    {replay && engine && !failed && <ReplayControls viewer={engine} />}
  </>;
}
