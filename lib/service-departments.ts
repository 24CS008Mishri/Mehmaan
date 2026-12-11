import { robotForRoom, groundFloor, upperGallery } from '../ROS2 Simulation/phase4b/routes';

export const departments = {
  FNB: { name: 'Food & Beverage', preparation: 'Chef’s pass', prefix: 'FB' },
  HOUSEKEEPING: { name: 'Housekeeping & Guest Amenities', preparation: 'Guest amenities counter', prefix: 'HK' },
} as const;

export type Department = keyof typeof departments;
export const serviceCategories = {
  beverage: { department: 'FNB', minutes: 5 },
  snack: { department: 'FNB', minutes: 10 },
  meal: { department: 'FNB', minutes: 20 },
  bedding: { department: 'HOUSEKEEPING', minutes: 7 },
  toiletry: { department: 'HOUSEKEEPING', minutes: 5 },
} as const;

export function serviceCategory(category: string) {
  const key = category.trim().toLowerCase().replace(/toiletries$/u, 'toiletry').replace(/(beverage|snack|meal)s$/u, '$1');
  if (!Object.hasOwn(serviceCategories, key)) return;
  const name = key as keyof typeof serviceCategories;
  return { ...serviceCategories[name], key: name };
}

export function pickupFor(room: string, department: Department) {
  const robot = robotForRoom(room);
  if (!robot) return;
  const floor = Number(robot.slice(-1));
  const layout = floor === 1 ? groundFloor : upperGallery;
  return { robot, floor, id: `${departments[department].prefix}-${floor}`,
    goal: department === 'FNB' ? layout.poses.loading : layout.poses.housekeeping };
}
