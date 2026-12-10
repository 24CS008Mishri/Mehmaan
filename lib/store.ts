'use client';

import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { StoreAction, StoreState } from './operations';
import type { Actor, FleetMission, FleetUpdate, LiveDiagnostic, LiveRoom, RobotStatus, Turn, TurnResult, View } from './pal/contracts';
import type { WorkerRequest, WorkerUpdate } from './worker-requests';
export * from './operations';

type Reply = Partial<View> & { applied?: boolean; error?: string; result?: TurnResult; room?: LiveRoom; videoFailed?: boolean; replayedOrder?: true;
  diagnostic?: LiveDiagnostic; ended?: boolean; cleanupRequired?: boolean };
type Request = { op: 'live-end' } |
  { op: 'live-start'; explicit: true; locale?: Turn['locale'] } | { op: 'turn'; turn: Turn; video?: true } |
  { op: 'manual'; requestId: string; action: StoreAction } | { op: 'worker-request'; requestId: string; action: WorkerUpdate };
const empty: StoreState = { orders: [], stock: {}, escalations: [] };

interface StoreContextValue {
  state: StoreState;
  actor?: Actor;
  workerRequests: WorkerRequest[];
  robotStatuses: RobotStatus[];
  guestEmails: NonNullable<View['guestEmails']>;
  emailConfigured: boolean;
  live: boolean;
  last?: TurnResult;
  localDemo: boolean;
  switchRole: (role: Actor['role']) => Promise<void>;
  hydrated: boolean;
  storageIssue?: string;
  startupAuthIssue?: LiveDiagnostic;
  dispatch: (action: StoreAction) => Promise<boolean>;
  getState: () => StoreState;
  request: (body: Request, expectedActor?: string, signal?: AbortSignal) => Promise<Reply>;
  fleetRequest: (action?: FleetUpdate, ready?: string[]) => Promise<FleetMission[] | undefined>;
}

const StoreContext = createContext<StoreContextValue | null>(null);
function validView(value: Reply): value is View {
  return Boolean(value.state && value.actor && typeof value.revision === 'number');
}

function useRemoteStore(): StoreContextValue {
  const [view, setView] = useState<View>();
  const [hydrated, setHydrated] = useState(false);
  const [issue, setIssue] = useState<string>();
  const [startupAuthIssue, setStartupAuthIssue] = useState<LiveDiagnostic>();
  const [localDemo, setLocalDemo] = useState(false);
  const current = useRef<View | undefined>(undefined);
  const epoch = useRef(0);
  const switching = useRef(false);
  const fleetKey = useRef<string>(undefined);
  const fleetHeaders = useCallback(() => {
    fleetKey.current ??= crypto.randomUUID();
    return { 'Content-Type': 'application/json', 'X-Mehmaan-Fleet': fleetKey.current };
  }, []);
  const fleetRequest = useCallback(async (action?: FleetUpdate, ready?: string[]): Promise<FleetMission[] | undefined> => {
    try {
      const actor = current.current?.actor;
      const worker = actor?.role === 'worker';
      const response = await fetch('/api/pal', {
        method: 'POST', headers: { ...fleetHeaders(), ...(worker && { 'X-Mehmaan-Actor': actor.id }) },
        body: JSON.stringify({ op: worker ? 'worker-fleet' : 'local-fleet', action, ready }),
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) return (await response.json()).missions;
    } catch { /* Worker progress is retried independently of the dashboard session. */ }
  }, [fleetHeaders]);
  const read = useCallback(() => current.current?.state ?? empty, []);
  const clear = useCallback(() => {
    epoch.current++;
    current.current = undefined;
    setView(undefined);
  }, []);
  const accept = useCallback((candidate: Reply, generation: number) => {
    if (generation !== epoch.current || !validView(candidate) ||
        current.current && current.current.actor.id !== candidate.actor.id ||
        candidate.revision < (current.current?.revision ?? -1)) return;
    current.current = candidate;
    setView(candidate);
    setLocalDemo(candidate.localDemo);
  }, []);

  const request = useCallback(async (body: Request, expectedActor?: string, signal?: AbortSignal): Promise<Reply> => {
    const actorId = current.current?.actor.id;
    if (switching.current || !actorId || (expectedActor && actorId !== expectedActor)) return {};
    if (body.op === 'live-start') setStartupAuthIssue(undefined);
    const generation = epoch.current;
    const call = () => fetch('/api/pal', {
      method: 'POST', headers: {
        ...(current.current?.localDemo || current.current?.actor.role === 'worker' ? fleetHeaders() : { 'Content-Type': 'application/json' }),
        ...(actorId && { 'X-Mehmaan-Actor': actorId }),
      },
      body: JSON.stringify(body), signal: AbortSignal.any([
        AbortSignal.timeout(body.op === 'live-start' ? 32000 : 24000), ...(signal ? [signal] : []),
      ]),
    });
    try {
      let response: Response;
      try { response = await call(); }
      catch (error) {
        if (generation !== epoch.current || signal?.aborted) return {};
        if (body.op !== 'manual' && body.op !== 'turn' && body.op !== 'worker-request') throw error;
        response = await call(); // Reuses the original request ID after an uncertain outcome.
      }
      const data: Reply = await response.json();
      if (generation !== epoch.current || signal?.aborted) return {};
      if (body.op === 'live-start' && response.status === 401) setStartupAuthIssue(data.diagnostic);
      if (response.status === 401) clear();
      else if (response.ok) accept(data, generation);
      setIssue(response.status >= 500 && !data.diagnostic ? data.error : undefined);
      return data;
    } catch {
      if (generation !== epoch.current || signal?.aborted) return {};
      const error = 'Could not reach the hotel server. Check the connection.';
      setIssue(error);
      return { error };
    }
  }, [accept, clear, fleetHeaders]);

  const switchRole = useCallback(async (role: Actor['role']) => {
    const previous = current.current?.actor;
    if (switching.current || previous?.role === role) return;
    if (previous) setStartupAuthIssue(undefined);
    switching.current = true;
    clear();
    const generation = epoch.current;
    try {
      const response = await fetch('/api/pal', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(previous && { 'X-Mehmaan-Actor': previous.id }) },
        body: JSON.stringify({ op: 'local-role', role }), signal: AbortSignal.timeout(24000),
      });
      const data: Reply = await response.json();
      if (response.ok) {
        if (previous) window.history.replaceState(null, '', window.location.pathname);
        accept(data, generation);
        setIssue(undefined);
      } else setIssue(data.error);
    } catch { setIssue('Could not switch dashboards. Checking the hotel session…'); }
    finally { switching.current = false; }
  }, [accept, clear]);
  const dispatch = useCallback(async (action: StoreAction) => {
    if (!current.current) return false;
    return Boolean((await request({ op: 'manual', requestId: crypto.randomUUID(), action })).applied);
  }, [request]);

  useEffect(() => {
    let running = true;
    let polling = false;
    async function tick() {
      if (switching.current || polling) return;
      polling = true;
      const generation = epoch.current;
      try {
        const response = await fetch('/api/pal', { cache: 'no-store', signal: AbortSignal.timeout(7000) });
        const data: Reply = await response.json();
        if (!running || generation !== epoch.current) return;
        if (response.ok) {
          if (current.current && data.actor?.id !== current.current.actor.id) clear();
          accept(data, epoch.current);
          setIssue(undefined);
        }
        else {
          if (response.status === 401 && current.current) clear();
          setIssue(response.status === 401 ? undefined : data.error);
        }
      } catch { if (running) setIssue('Could not reach the hotel server.'); }
      finally { polling = false; if (running) setHydrated(true); }
    }
    void tick();
    const timer = window.setInterval(() => void tick(), 1250);
    return () => { running = false; window.clearInterval(timer); };
  }, [accept, clear]);
  useEffect(() => {
    function closeFleet(event: PageTransitionEvent) {
      if (event.persisted || !fleetKey.current) return;
      const actor = current.current?.actor;
      const worker = actor?.role === 'worker';
      void fetch('/api/pal', {
        method: 'POST', headers: { ...fleetHeaders(), ...(worker && { 'X-Mehmaan-Actor': actor.id }) },
        body: JSON.stringify({ op: worker ? 'worker-fleet' : 'local-fleet', close: true }), keepalive: true,
      }).catch(() => undefined);
    }
    if (!localDemo && view?.actor.role !== 'worker') return;
    window.addEventListener('pagehide', closeFleet);
    return () => window.removeEventListener('pagehide', closeFleet);
  }, [fleetHeaders, localDemo, view?.actor.role]);
  return {
    state: view?.state ?? empty, actor: view?.actor, workerRequests: view?.workerRequests ?? [], robotStatuses: view?.fleet ?? [],
    guestEmails: view?.guestEmails ?? [], emailConfigured: view?.emailConfigured ?? false,
    last: view?.last, live: view?.live ?? false,
    localDemo, switchRole, hydrated, storageIssue: issue, startupAuthIssue, dispatch, getState: read, request, fleetRequest,
  };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  return createElement(StoreContext.Provider, { value: useRemoteStore() }, children);
}

export function useStore() {
  const context = useContext(StoreContext);
  if (context === null) throw new Error('useStore must be used within a StoreProvider.');
  return context;
}
