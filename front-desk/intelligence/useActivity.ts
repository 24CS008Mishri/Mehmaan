'use client';

import { useEffect, useRef, useState } from 'react';
import type { Activity } from './contracts';

export async function readCore<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/core/' + path, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('CORE unavailable');
  return response.json();
}

export function useActivity(enabled: boolean) {
  const [events, setEvents] = useState<Activity[]>([]);
  const [signal, setSignal] = useState<Activity[]>([]);
  const [transport, setTransport] = useState('Connecting');
  const cursor = useRef('0');
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let stream: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let polling = false;
    function receive(rows: Activity[], live: boolean) {
      if (controller.signal.aborted) return;
      const fresh = rows.filter(row => BigInt(row.cursor) > BigInt(cursor.current));
      if (!fresh.length) return;
      cursor.current = fresh.at(-1)!.cursor;
      setEvents(current => [...current, ...fresh.map(row => ({ ...row, live }))].slice(-180));
      if (live) setSignal(fresh.slice(-16));
    }
    async function poll() {
      if (controller.signal.aborted) return;
      try {
        receive(await readCore<Activity[]>('activity?after=' + cursor.current, controller.signal), true);
        setTransport('Polling');
      } catch {
        if (!controller.signal.aborted) setTransport('Reconnecting');
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 2500);
    }
    async function start() {
      try { receive(await readCore<Activity[]>('activity', controller.signal), false); }
      catch { /* The stream and polling can recover independently. */ }
      if (controller.signal.aborted) return;
      stream = new EventSource('/api/core/activity/stream?after=' + cursor.current);
      stream.onopen = () => {
        polling = false;
        clearTimeout(timer);
        setTransport('Live');
      };
      stream.onmessage = message => receive([JSON.parse(message.data) as Activity], true);
      stream.onerror = () => {
        if (polling) return;
        polling = true;
        setTransport('Reconnecting');
        void poll();
      };
    }
    void start();
    return () => { controller.abort(); stream?.close(); clearTimeout(timer); };
  }, [enabled]);
  return { events, signal, transport };
}
