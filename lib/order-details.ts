import routes from '../public/hotel-world/room-routes.json';
import { rooms, type Room } from '../workflows/guest-data/property-guide';
import { menu } from '../workflows/guest-data/room-service-menu';
import { estimateTravelSeconds, type Pt } from '../workflows/robotics/delivery-controller';

export const catalog = new Map(menu.map((item) => [item.id, item]));
const legacyNames = new Map(menu.map((item) => [item.englishName.toLowerCase(), item.id]));

export function catalogId(item: string) {
  if (item === 'water') return 'water-bottle';
  if (item === 'blanket') return 'extra-blanket';
  return legacyNames.get(item.toLowerCase()) ?? item;
}

export function itemQuantities(items: readonly string[]) {
  const quantities = new Map<string, number>();
  for (const id of items) quantities.set(id, (quantities.get(id) ?? 0) + 1);
  return quantities;
}

export function displayItems(items: readonly string[]) {
  return Array.from(itemQuantities(items), ([id, quantity]) =>
    `${quantity} × ${catalog.get(id)?.englishName ?? id}`).join(', ');
}

export function displayOrderItems(order: { items: readonly string[]; lines?: readonly { quantity: number; name: string; itemId?: string }[];
  preferences?: readonly { itemId: string; text: string }[] }) {
  return order.lines?.map(({ quantity, name, itemId }) => {
    const notes = order.preferences?.filter((note) => note.itemId === itemId).map(({ text }) => text);
    return `${quantity} × ${name}${notes?.length ? ` (${notes.join(', ')})` : ''}`;
  }).join(', ') ?? displayItems(order.items);
}

export function hasRobotRoute(room: string): room is keyof typeof routes {
  return Object.hasOwn(routes, room) && routes[room as keyof typeof routes].length >= 2;
}

export function roomEta(room: keyof typeof routes) {
  return `${Math.ceil(estimateTravelSeconds(routes[room] as Pt[]))} s`;
}

export function validRoom(value?: string): Room | undefined {
  return rooms.find((room) => room === value);
}

export const robotRoster = Array.from(
  { length: process.env.NEXT_PUBLIC_MEHMAAN_ROBOT_COUNT === '1' ? 1 : 2 },
  (_, index) => ({ id: `robot_${index + 1}`, name: `Robot ${index + 1}` }),
);
