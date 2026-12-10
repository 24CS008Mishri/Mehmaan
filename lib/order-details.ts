import { robotId, room as deliveryRoom } from '../ROS2 Simulation/phase2/profile';
import { rooms, type Room } from '../workflows/guest-data/property-guide';
import { menu } from '../workflows/guest-data/room-service-menu';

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

export function hasRobotRoute(room: string) {
  return room === deliveryRoom;
}

export function validRoom(value?: string): Room | undefined {
  return rooms.find((room) => room === value);
}

export const robotRoster = [{ id: robotId, name: 'Robot 1' }];
