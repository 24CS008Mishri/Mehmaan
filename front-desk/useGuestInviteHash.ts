'use client';

import { useSyncExternalStore } from 'react';

function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export function useGuestInviteHash() {
  return useSyncExternalStore(subscribe, () => window.location.hash, () => null);
}
