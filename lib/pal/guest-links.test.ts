import { expect, test } from 'vitest';
import { guestInviteCode, guestInviteLink } from './guest-links';

const code = 'A'.repeat(43);
const reception = 'http://localhost:3000';
const hosted = 'https://mehmaan-seven.vercel.app';

test('an invite uses the hosted guest page when both apps share the stay database', () => {
  const { url, localOnly } = guestInviteLink(code, reception, hosted, true);
  expect(url.href).toBe(`${hosted}/guest#guest=${code}`);
  expect(guestInviteCode(url.hash)).toBe(code);
  expect(localOnly).toBe(false);
});

test('an invite backed by local SQLite points guests to the issuing app', () => {
  const { url, localOnly } = guestInviteLink(code, reception, hosted);
  expect(url.href).toBe(`${reception}/guest#guest=${code}`);
  expect(localOnly).toBe(true);
  expect(guestInviteCode('#guest=broken')).toBe('');
});
