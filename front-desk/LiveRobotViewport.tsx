'use client';

import dynamic from 'next/dynamic';
import SimulationPlaceholder from './SimulationPlaceholder';

export default dynamic(
  () => import('./RobotViewport').then(
    ({ default: Viewport }) => Viewport,
    () => function Unavailable() { return <SimulationPlaceholder message="Live view is unavailable." />; },
  ),
  { ssr: false, loading: () => <SimulationPlaceholder message="Opening live view…" /> },
);
