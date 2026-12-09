'use client';

import Link from 'next/link';
import { useState } from 'react';
import ArchitecturalView from './ArchitecturalView';
import type { View } from './viewer';
import styles from './preview.module.css';

import { views } from './views';

export default function HotelPreview() {
  const [selected, setSelected] = useState<View | 'replay'>('exterior');
  const replay = selected === 'replay';
  const view = views.find(v => v.id === (replay ? 'ground' : selected))!;
  return <main className={styles.page}>
    <header className={styles.header}><Link href="/">Mehmaan</Link><Link href="/">← Front desk</Link></header>
    <div className={styles.heading}><h1>Hotel preview</h1><span>Architectural model</span></div>
    <nav aria-label="Hotel views" className={styles.views}>
      {views.map(v => <button key={v.id} aria-pressed={v.id === selected}
        onClick={() => setSelected(v.id)}>{v.title}</button>)}
      <button className={styles.replay} aria-pressed={selected === 'replay'} onClick={() => setSelected('replay')}>Room 102 replay</button>
    </nav>
    <figure className={styles.figure}>
      <ArchitecturalView view={view.id} replay={replay} />
      <figcaption><div><h2>{replay ? 'Room 102 replay' : view.title}</h2><p>{replay ? 'Recorded Gazebo delivery · Reception → Room 102 → Charging dock' : view.detail}</p></div>
        <span>Drag to orbit · Scroll or pinch to zoom</span></figcaption>
    </figure>
  </main>;
}
