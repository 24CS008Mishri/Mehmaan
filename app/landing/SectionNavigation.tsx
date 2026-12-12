'use client';

import { useRef } from 'react';
import { Icon } from './Icon';
import styles from './landing.module.css';

const sections = [
  { href: '#platform', label: 'Platform' },
  { href: '#how-it-works', label: 'How it works' },
  { href: '#about', label: 'About' },
];

export default function SectionNavigation() {
  const menu = useRef<HTMLDetailsElement>(null);

  return <>
    <div className={styles.desktopLinks}>
      {sections.map(({ href, label }) => <a key={href} href={href}>{label}</a>)}
    </div>
    <details className={styles.mobileMenu} ref={menu} onKeyDown={(event) => {
      if (event.key === 'Escape' && event.currentTarget.open) {
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }
    }}>
      <summary aria-label="Page sections"><Icon name="menu" /></summary>
      <div className={styles.mobileLinks}>
        {sections.map(({ href, label }) => <a key={href} href={href} onClick={() => { if (menu.current) menu.current.open = false; }}>{label}</a>)}
      </div>
    </details>
  </>;
}
