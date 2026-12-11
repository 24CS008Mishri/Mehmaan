import type { View } from './viewer';
import { floors } from '../../lib/hotel/layout';

export const views: { id: View; title: string; detail: string }[] = [
  { id: 'exterior', title: 'Exterior', detail: 'Entrance arcade, outdoor pool and planted roof terrace.' },
  ...floors.map(floor => ({ id: floor.id, title: floor.name,
    detail: `Rooms ${floor.rooms[0]}–${floor.rooms.at(-1)} · ${floor.index === 0 ? 'Reception, charging dock and service lift.' : 'Guest gallery and service lift.'}` })),
];
