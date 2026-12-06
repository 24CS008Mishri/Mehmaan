export function guestInviteLink(code: string, receptionOrigin: string, guestOrigin?: string, sharedDatabase = false) {
  const localOnly = Boolean(guestOrigin && guestOrigin !== receptionOrigin && !sharedDatabase);
  const url = new URL('/guest', localOnly ? receptionOrigin : guestOrigin ?? receptionOrigin);
  url.hash = new URLSearchParams({ guest: code }).toString();
  return { url, localOnly };
}

export function guestInviteCode(hash: string) {
  const code = new URLSearchParams(hash.slice(1)).get('guest') ?? '';
  return /^[A-Za-z0-9_-]{43}$/u.test(code) ? code : '';
}
