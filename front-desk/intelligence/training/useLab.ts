'use client';

import { useCallback, useEffect, useState } from 'react';
import { readCore } from '../useActivity';
import type { Lab } from './contracts';

export function useLab() {
  const [data, setData] = useState<Lab>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      let interval = 8000;
      try {
        if (document.hidden) return;
        const snapshot = await readCore<Lab>('lab', abort.signal);
        if (snapshot.jobs.some(job => job.status === 'queued' || job.status === 'running')) interval = 2600;
        if (!abort.signal.aborted) {
          setData(snapshot);
          setError(current => current === 'Training service is temporarily unavailable.' ? '' : current);
        }
      } catch { if (!abort.signal.aborted) setError('Training service is temporarily unavailable.'); }
      finally { if (!abort.signal.aborted) timer = setTimeout(refresh, interval); }
    }
    void refresh();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [revision]);
  const send = useCallback(async (path: string, body: object) => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/core/lab/' + path, { method: 'POST',
        body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Request failed');
      setRevision(value => value + 1);
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  }, []);
  return { data, error, busy, send, refresh: () => setRevision(value => value + 1) };
}
