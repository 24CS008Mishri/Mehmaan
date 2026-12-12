'use client';

import { useEffect } from 'react';
import { useGuestInviteHash } from '../../front-desk/useGuestInviteHash';

export default function LegacyGuestInvite() {
  const hash = useGuestInviteHash();

  useEffect(() => {
    if (hash && new URLSearchParams(hash.slice(1)).has('guest')) {
      window.location.replace('/guest' + hash);
    }
  }, [hash]);

  return null;
}
