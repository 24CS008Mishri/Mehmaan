import type { View } from './viewer';

export const views: { id: View; title: string; detail: string }[] = [
  { id: 'exterior', title: 'Exterior', detail: 'Entrance arcade, outdoor pool and planted roof terrace.' },
  { id: 'ground', title: 'Ground floor', detail: 'Rooms 101–108 · Reception, charging dock and service lift.' },
  { id: 'first', title: 'Second floor', detail: 'Rooms 201–208 · Guest gallery and service lift.' },
  { id: 'second', title: 'Third floor', detail: 'Rooms 301–308 · Guest gallery and service lift.' },
];
