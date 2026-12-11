'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ReplayControls from './ReplayControls';
import type { mountHotel, View } from './viewer';
import styles from './preview.module.css';
import type { Room } from '../../lib/hotel/layout';

export default function ArchitecturalView({ view, replay = false, room, onRoom, status }: {
  view: View; replay?: boolean; room?: Room; onRoom?: (room: Room) => void;
  status?: Readonly<Partial<Record<Room, string>>>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof mountHotel> | null>(null);
  const current = useRef(view);
  const [engine, setEngine] = useState<ReturnType<typeof mountHotel> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { engine?.roomStatus(status); }, [engine, status]);
  // Select the floor before ReplayControls publishes its first recorded sample.
  useLayoutEffect(() => { current.current = view; viewer.current?.select(view); }, [view]);
  useEffect(() => {
    if (!engine || replay) return;
    if (room) engine.focusDoor(room);
  }, [engine, replay, room, view]);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let active = true;
    const lost = () => setFailed(true);
    const restored = () => setFailed(false);
    el.addEventListener('webglcontextlost', lost, true);
    el.addEventListener('webglcontextrestored', restored, true);
    void import('./viewer').then(({ mountHotel }) => {
      if (!active) return;
      viewer.current = mountHotel(el, onRoom);
      viewer.current.select(current.current); setEngine(viewer.current);
    }).catch(() => { if (active) setFailed(true); });
    return () => {
      active = false; el.removeEventListener('webglcontextlost', lost, true);
      el.removeEventListener('webglcontextrestored', restored, true);
      viewer.current?.dispose(); viewer.current = null;
    };
  }, [onRoom]);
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
