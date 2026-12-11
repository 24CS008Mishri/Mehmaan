import { defaultRoom } from '../hotel/layout';
export const hotelAccess = () => process.env.PAL_ACCESS_MODE?.trim() === 'hotel';
export const HOTEL_FIRST_ROOM = defaultRoom;

export function guestAppOrigin() {
  const value = process.env.PAL_GUEST_APP_URL?.trim();
  if (!value) return;
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.origin;
  } catch { /* Use the Reception origin when no guest URL is configured. */ }
}
