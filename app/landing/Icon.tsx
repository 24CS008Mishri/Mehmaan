import type { SVGProps } from 'react';

export type IconName = 'arrow' | 'mic' | 'check' | 'room' | 'layers' | 'headphones' | 'robot' | 'route' | 'menu';

const paths: Record<IconName, React.ReactNode> = {
  arrow: <><path d="M4 8h8m-3-3 3 3-3 3" /></>,
  mic: <><rect x="6" y="2" width="4" height="8" rx="2" /><path d="M4 7v1a4 4 0 0 0 8 0V7m-4 5v2m-2 0h4" /></>,
  check: <path d="m4 8 2.5 2.5L12 5" />,
  room: <><path d="M2 12V5m12 7V9a2 2 0 0 0-2-2H7v3M2 10h12" /><circle cx="4.5" cy="8" r="1" /></>,
  layers: <path d="M8 2 2 5l6 3 6-3-6-3Zm-6 6 6 3 6-3M2 11l6 3 6-3" />,
  headphones: <><path d="M2 9V8a6 6 0 0 1 12 0v1m0 2v1a2 2 0 0 1-2 2H9" /><rect x="2" y="8" width="3" height="4" rx="1" /><rect x="11" y="8" width="3" height="4" rx="1" /></>,
  robot: <><rect x="2.5" y="5" width="11" height="8" rx="2" /><path d="M8 5V2M6 9h.01M10 9h.01M1 8v2m14-2v2" /></>,
  route: <><circle cx="4" cy="4" r="1.5" /><circle cx="12" cy="12" r="1.5" /><path d="M4 5.5V8a4 4 0 0 0 4 4h2.5" /></>,
  menu: <path d="M3 5h10M3 8h10M3 11h10" />,
};

export function Icon({ name, ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  return <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{paths[name]}</svg>;
}
