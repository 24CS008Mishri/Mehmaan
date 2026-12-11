import { hasDeliveryRoute, robotForRoom } from '../../../ROS2 Simulation/phase4b/routes';
import * as ros from '../../../ROS2 Simulation/phase2/server';
import { restrictedWorkerRequest } from '../../../lib/pal/guest-authorization';
import { operationalLanguage } from '../../../lib/pal/operational-language';
import { room as simulationRoom } from '../../../ROS2 Simulation/phase2/profile';
import { randomBytes, randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { currentStay, formatINR, outstanding, stayCharges } from '../../../lib/billing';
import { updateWorkerRequest, workerRequests } from '../../../lib/worker-requests';
import { serviceCompletionError } from '../../../lib/service-resolution';
import { digest, LOCAL_DEMO_ROOM, mode, runAction, SESSION_COOKIE, sessionForRequest, viewState } from '../../../lib/pal/access';
import { inventoryFor, orderCatalog } from '../../../lib/inventory';
import { mayaDeletionBlock, pendingCatalogProducts } from '../../../lib/pal/maya-operations';
import { hotelAccess } from '../../../lib/pal/hotel-mode';
import { applyHotelCommand, receptionRooms } from '../../../lib/pal/hotel-access';
import { commitStayChanges, guestEmailStatuses, guestMailDue } from '../../../lib/pal/guest-mail-outbox';
import { dispatchGuestEmails, guestMailSettings } from '../../../lib/pal/guest-mail-service';
import { workerAccounts } from '../../../lib/pal/worker-accounts';
import { advanceServiceTask, receptionServiceAction, receptionServiceReply, reconcileService, serviceSummary, serviceVoiceCommand, serviceWorkers, setWorkerAvailability, workerDepartment } from '../../../lib/pal/service-orchestration';
import { projectHotelFleet, runWorkerDelivery } from '../../../lib/pal/worker-fleet';
import { answerWorkerTurn } from '../../../lib/pal/worker-assistant';
import { recoverLastReply } from '../../../lib/pal/conversation-recovery';
import { applyTurn } from '../../../lib/pal/conversation';
import { beginAgentTurn } from '../../../lib/agents/context';
import { observeInterpretation } from '../../../lib/agents/evaluation/interpretation';
import { buildPlan, executePlan, finishPlan } from '../../../lib/agents/plan';
import { answerMayaContext } from '../../../lib/agents/maya';
import { workerHousekeeping } from '../../../lib/agents/worker';
import { guestEmergency } from '../../../lib/pal/guest-emergency';
import { noStore, type AssistantActor, type LiveDiagnostic, type TurnResult } from '../../../lib/pal/contracts';
import { demoKey, inDemo, withDatabase, type RecordState, type Session } from '../../../lib/pal/database';
import { observePal } from '../../../lib/intelligence/events';
import { verifiedCoreDatabase } from '../../../lib/intelligence/config';
import { describeScenario } from '../../../lib/intelligence/scenarios';
import { coreDemoScope } from '../../../lib/intelligence/events';
import { guestMemoryScope, optionalMemory } from '../../../lib/intelligence/memory/gateway';
import { memoryRow } from '../../../lib/intelligence/memory/contracts';
import { canonicalSlots } from '../../../lib/intelligence/memory/interpretation';
import { prepareMemoryTurn, recommendationEvidence } from '../../../lib/intelligence/memory/turn';
import type { Pending } from '../../../lib/pal/database';
import { createTavusClient, liveAvailable, TavusRequestError, TavusStartError } from '../../../lib/pal/provider';
import { hotelCommand, requestBody } from '../../../lib/pal/validation';
import { interpretLanguage, translateReply, understandDispatch, understandGuestOrder, understandGuestWrapUp, understandInventory } from '../../../lib/pal/language';
import { dispatchSpeech } from '../../../lib/pal/dispatch-speech';
import { tavusLanguage } from '../../../lib/voice/languages';
import { workforceTurn } from '../../../lib/pal/workforce-assistant';
import { shiftAvailabilityLocked } from '../../../lib/pal/workforce';
import { applyRoomOperation, roomOperation, roomOperations } from '../../../lib/hotel/lifecycle';
import { answerOperations, operationalDate, operationsReport, recordDemandSignal, reviewStates } from '../../../lib/intelligence/operations';
import { coreService } from '../../../lib/intelligence/client';
import { z } from 'zod';
import { interpretUtterance, normalize } from '../../../lib/voice/parse';

export const runtime = 'nodejs';
const json = (body: object, status = 200) => Response.json(body, { status, headers: noStore });
const unauthorized = () => json({ error: hotelAccess() ? 'Sign in to continue.' : 'Your demo session changed. Refresh and try again.' }, 401);
const shadowInput = z.object({ item: z.enum(['water-bottle', 'chai', 'coffee', 'towel']),
  occupancy: z.number().int().min(3).max(24), scenario: z.enum(['normal', 'festival', 'shortage', 'congestion', 'mixed']) });
function liveProblem(diagnostic: LiveDiagnostic, status: number, cleanupRequired = false) {
  console.warn('[Mehmaan PAL]', diagnostic.stage, diagnostic.status ?? 'no HTTP status', diagnostic.message);
  return json({ diagnostic, error: diagnostic.message, cleanupRequired }, status);
}
const liveAuthProblem = (status: number, message: string, cleanupRequired = false) =>
  liveProblem({ stage: 'app-authorization', status, message }, status, cleanupRequired);
const sessionKey = (request: Request) => {
  const name = ros.enabled() && !hotelAccess() ? 'mehmaan_ros' : SESSION_COOKIE;
  const token = request.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${name}=([A-Za-z0-9_-]{43})(?:;|$)`, 'u'))?.[1];
  return token && digest(token);
};
function view(doc: RecordState, session: Session, recover = false) {
  if (!recover) reconcileService(doc);
  const localDemo = !hotelAccess();
  const hotelFleet = localDemo ? undefined : projectHotelFleet(doc);
  const state = hotelFleet?.state ?? doc.state;
  const scoped = viewState(state, session.actor);
  const actorState = !localDemo && session.actor.role === 'staff'
    ? { ...scoped, roomDirectory: receptionRooms(scoped.billing) } : scoped;
  const hotelSimulation = ros.hotelEnabled() && (session.actor.role !== 'guest' || hasDeliveryRoute(session.actor.room));
  return {
    state: hotelSimulation ? ros.dashboard(actorState, ros.hotelScope, session.actor.role === 'guest' ? robotForRoom(session.actor.room) : undefined) :
      state.simulation ? ros.dashboard(actorState, demoKey()!) : actorState, revision: doc.revision, actor: session.actor,
    ...(session.actor.role === 'guest' && { guestLocale: session.conversation.guestLocale }),
    live: liveAvailable(session.actor.role), last: recover ? recoverLastReply(state, session) : session.conversation.last, localDemo,
    ...(session.actor.role === 'guest' && verifiedCoreDatabase(process.env.PAL_DATABASE_URL || '') && { guestMemory: true }),
    ...(session.actor.role !== 'guest' && hotelFleet && { fleet: session.actor.role === 'worker' && state.serviceEnabled ?
      hotelFleet.fleet.filter(robot => state.orders.some(order => order.claimedBy === (session.actor.role === 'worker' && session.actor.workerId) &&
        order.assignment?.robotId === robot.id)) : hotelFleet.fleet }),
    ...(hotelFleet && session.actor.role !== 'guest' && { workerRequests: workerRequests(state, workerAccounts(), hotelSimulation,
      session.actor.role === 'worker' ? session.actor.workerId : undefined) }),
    ...(state.serviceEnabled && session.actor.role === 'worker' && { department: workerDepartment(session.actor.workerId) }),
    ...(state.serviceEnabled && session.actor.role === 'staff' && { serviceAnalytics: serviceSummary(state), serviceWorkers: serviceWorkers(doc) }),
    ...(!localDemo && session.actor.role === 'staff' && { guestEmails: guestEmailStatuses(doc), emailConfigured: Boolean(guestMailSettings()) }),
    ...(!localDemo && session.actor.role !== 'guest' && { roomOperations: roomOperations(doc, session.actor) }),
  };
}

function scheduleGuestEmails() {
  if (guestMailSettings()) after(() => dispatchGuestEmails().catch(() => console.error('[Mehmaan] Guest email queue unavailable.')));
}
const SESSION_SECONDS = 12 * 3600;
function cookie(request: Request, token: string, maxAge: number) {
  const secure = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  return `${ros.enabled() && !hotelAccess() ? 'mehmaan_ros' : SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function newSession(doc: RecordState, key: string, role: AssistantActor['role'], previous?: Session): Session {
  if (!previous && ros.enabled() && !hotelAccess()) doc.state = ros.seed();
  const room = doc.state.simulation ? simulationRoom : LOCAL_DEMO_ROOM;
  const actor = role === 'guest'
    ? { role, room, stayId: currentStay(doc.state.billing, room).id }
    : { role };
  const session: Session = {
    actor: { ...actor, id: randomUUID() }, expiresAt: previous?.expiresAt ?? Date.now() + SESSION_SECONDS * 1000,
    conversation: { receipts: [], turns: {} }, writes: {}, localDemo: true,
    lastStart: previous?.lastStart,
  };
  doc.sessions[key] = session;
  return session;
}

async function endLive(session?: Session) {
  if (session?.live && mode() === 'live') {
    await createTavusClient(session.actor.role).end(session.live.id).catch(() => undefined);
  }
}

export async function GET(request: Request) {
  if (ros.enabled() && !ros.localRequest(request)) return json({ error: 'Loopback only' }, 403);
  try {
    const existing = sessionKey(request);
    if (hotelAccess()) {
      if (!existing) return unauthorized();
      if (new URL(request.url).searchParams.get('operations') === '1') return await withDatabase(doc => {
        const actor = sessionForRequest(doc, existing, request)?.actor;
        if (!actor) return unauthorized();
        return actor.role === 'staff' ? json(operationsReport(doc, actor)) : json({ error: 'Reception access required.' }, 403);
      }, false);
      const data = await withDatabase((doc) => {
        const session = sessionForRequest(doc, existing, request);
        return session && { dashboard: view(doc, session, true), mailDue: session.actor.role === 'staff' && guestMailDue(doc) };
      }, false);
      if (!data) return unauthorized();
      if (data.mailDue) scheduleGuestEmails();
      return json(data.dashboard);
    }
    if (existing) {
      const resumed = await inDemo(existing, () => withDatabase((doc) => {
        const saved = doc.sessions[existing];
        if (!saved || saved.expiresAt <= Date.now()) return;
        const session = sessionForRequest(doc, existing, request);
        return session && view(doc, session, true);
      }, false));
      if (resumed) return json(resumed);
      const rotated = await inDemo(existing, () => withDatabase((doc) => {
        const saved = doc.sessions[existing];
        if (!saved || saved.expiresAt <= Date.now()) return;
        return { data: view(doc, newSession(doc, existing, 'guest', saved)), saved };
      }));
      if (rotated) {
        await endLive(rotated.saved);
        return json(rotated.data);
      }
    }
    const token = randomBytes(32).toString('base64url');
    const key = digest(token);
    const data = await inDemo(key, () => withDatabase((doc) => view(doc, newSession(doc, key, 'guest'))), true);
    const response = json(data);
    response.headers.set('Set-Cookie', cookie(request, token, SESSION_SECONDS));
    return response;
  } catch { return json({ error: 'The hotel database is unavailable.' }, 503); }
}

export async function POST(request: Request) {
  if (ros.enabled() && !ros.localRequest(request)) return json({ error: 'Loopback only' }, 403);
  const origin = request.headers.get('origin');
  if (!request.headers.get('content-type')?.startsWith('application/json') ||
      request.headers.get('sec-fetch-site') === 'cross-site' ||
      (origin && origin !== new URL(request.url).origin &&
        origin !== `${new URL(request.url).protocol}//${request.headers.get('host')}`)) return json({ error: 'Invalid request.' }, 400);
  const raw = await request.text();
  if (raw.length > 50_000) return json({ error: 'Invalid request.' }, 400);
  const payload = await Promise.resolve().then(() => JSON.parse(raw)).catch(() => null);
  if (ros.enabled() && payload?.op === 'ros-tick') return ros.bridgeTick(request, payload.snapshot);
  const key = sessionKey(request);
  const hotel = hotelAccess();
  if (hotel) {
    if (payload?.op === 'observe-allocation-day') {
      const input = z.object({ item: z.string().regex(/^[a-z0-9_-]{1,64}$/u), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
        reconciled: z.literal(true) }).safeParse(payload);
      if (!input.success) return json({ error: 'Select a completed and reconciled inventory day.' }, 400);
      if (!verifiedCoreDatabase(process.env.PAL_DATABASE_URL ?? '')) return json({ error: 'CORE development storage is unavailable.' }, 503);
      try {
        return await withDatabase(doc => {
          const actor = sessionForRequest(doc, key, request)?.actor;
          if (!actor) return unauthorized();
          if (actor.role !== 'staff') return json({ error: 'Reception access required.' }, 403);
          const { item, day } = input.data;
          const evidence = operationsReport(doc, actor).forecast.find(row => row.id === item)?.history.find(row => row.date === day);
          if (!evidence?.covered) return json({ error: 'Incomplete or stockout-censored inventory day.' }, 409);
          const observed = doc.observedDemand ??= {};
          const observationKey = item + ':' + day;
          const previous = observed[observationKey];
          const revision = previous?.allocated === evidence.allocated ? previous.revision : doc.revision + 1;
          if (revision !== previous?.revision) {
            observed[observationKey] = { item, day, allocated: evidence.allocated, revision };
            doc.revision++;
          }
          return json({ item, day, allocated: evidence.allocated, revision });
        });
      } catch { return json({ error: 'The hotel database is unavailable.' }, 503); }
    }
    if (payload?.op === 'shadow-demand') {
      const input = shadowInput.safeParse(payload);
      if (!input.success) return json({ error: 'Choose a compatible SKU, occupancy estimate and documented operational scenario.' }, 400);
      try {
        const now = Date.now();
        const snapshot = await withDatabase(doc => {
          const actor = sessionForRequest(doc, key, request)?.actor;
          return actor && { actor, item: actor.role === 'staff' ? operationsReport(doc, actor, now).forecast.find(item => item.id === input.data.item) : undefined };
        }, false);
        if (!snapshot) return unauthorized();
        if (snapshot.actor.role !== 'staff') return json({ error: 'Reception access required.' }, 403);
        const item = snapshot.item;
        const fallback = (reason: string) => json({ fallback: reason, baseline: item?.expected ?? null });
        if (!item || item.coverage !== 7) return fallback('Shadow inference needs seven complete, uncensored operational days for this SKU.');
        if (process.env.MEHMAAN_CORE_MAYA_MODE !== 'shadow' || !verifiedCoreDatabase(process.env.PAL_DATABASE_URL ?? ''))
          return fallback('Operational shadow inference is disabled.');
        const response = await coreService('/operations/demand', { kind: 'hotel', id: 'hotel' }, request.signal, {
          actor: digest(snapshot.actor.id), body: JSON.stringify({ item: item.id, date: operationalDate(now),
            occupancy: input.data.occupancy / 24, scenario: input.data.scenario,
            observations: item.history.map(point => point.allocated), allocated_today: item.allocatedToday,
            usable: item.usable, reserve: item.reserve }),
        }, 1800).catch(() => undefined);
        if (!response?.ok) return fallback('The model service is unavailable or the feature contract rejected this snapshot.');
        if (!await withDatabase(doc => sessionForRequest(doc, key, request)?.actor.id === snapshot.actor.id, false)) return unauthorized();
        const model = await response.json();
        return json({ baseline: item.expected, ...model });
      } catch { return json({ error: 'The hotel database is unavailable.' }, 503); }
    }
    if (payload?.op === 'review-operation') {
      const status = reviewStates.find(state => state === payload.status);
      if (!status || typeof payload.id !== 'string' || !/^[a-f0-9]{64}$/u.test(payload.id)) return json({ error: 'Invalid alert review.' }, 400);
      try {
        return await withDatabase(doc => {
          const actor = sessionForRequest(doc, key, request)?.actor;
          if (!actor) return unauthorized();
          if (actor.role !== 'staff') return json({ error: 'Reception access required.' }, 403);
          const now = Date.now();
          const alert = operationsReport(doc, actor, now).alerts.find(alert => alert.id === payload.id);
          if (!alert) return json({ error: 'The supporting evidence has changed.' }, 409);
          const reviews = (doc.operationReviews ??= {})[alert.id] ??= [];
          if (reviews.at(-1)?.status !== status) {
            const { category, severity, title, evidence } = alert;
            reviews.push({ status, at: now, actor: digest(actor.id), observation: { category, severity, title, evidence } });
            doc.revision++;
          }
          return json(operationsReport(doc, actor, now));
        });
      } catch { return json({ error: 'The hotel database is unavailable.' }, 503); }
    }
    if (payload?.op === 'room-operation') {
      const command = roomOperation.safeParse(payload.command);
      if (!command.success) return json({ error: 'Invalid room operation.' }, 400);
      try {
        return await withDatabase(doc => {
          const session = sessionForRequest(doc, key, request);
          if (!session) return unauthorized();
          if (session.actor.role === 'staff' && command.data.op === 'reserve' && !ros.hotelRooms().includes(command.data.room)) {
            return json({ error: 'The room is unavailable for reservations.' }, 409);
          }
          const result = applyRoomOperation(doc, session.actor, command.data);
          return json(result.error ? { error: result.error } : view(doc, session), result.status);
        });
      } catch { return json({ error: 'The hotel database is unavailable.' }, 503); }
    }
    const access = hotelCommand.safeParse(payload);
    if (access.success) {
      try {
        const command = access.data;
        const { result: { status, token, maxAge, previous, ...data }, retired } = await withDatabase(doc => {
          const sessions = command.op === 'close-stay' ? Object.values(doc.sessions).filter(session =>
            session.actor.role === 'guest' && session.actor.stayId === command.stayId && session.live) : [];
          const result = applyHotelCommand(doc, command, request, key);
          return { result, retired: result.status ? [] : sessions };
        });
        const response = json(data, status);
        if (token !== undefined) response.headers.set('Set-Cookie', cookie(request, token, maxAge ?? 0));
        await endLive(previous);
        if (retired.length) after(async () => { await Promise.allSettled(retired.map(endLive)); });
        if (!status && (access.data.op === 'check-in' || access.data.op === 'guest-invite' ||
            access.data.op === 'close-stay' || access.data.op === 'retry-guest-email')) scheduleGuestEmails();
        return response;
      } catch { return json({ error: 'The hotel database is unavailable.' }, 503); }
    }
  }
  const body = requestBody.safeParse(payload);
  if (!body.success) return json({ error: 'Invalid request.' }, 400);
  const command = body.data;
  if (hotel && command.op === 'local-role') return json({ error: 'Sign in to change dashboards.' }, 403);
  if (!key) return command.op === 'live-start' ? liveAuthProblem(401, 'Refresh to restore your demo session.') : unauthorized();
  const handle = async () => {
    try {
      if (command.op === 'local-role') {
        const { response, previous } = await withDatabase((doc) => {
          const old = sessionForRequest(doc, key, request);
          if (!old) return { response: unauthorized() };
          if (old.actor.role === command.role) return { response: json(view(doc, old)) };
          return { response: json(view(doc, newSession(doc, key, command.role, old))), previous: old };
        });
        await endLive(previous);
        return response;
      }
      if (command.op === 'local-fleet' || command.op === 'worker-fleet')
        return json({ error: 'Delivery telemetry is supplied by the ROS bridge.' }, 403);
      if (command.op === 'service-intervention') {
        return await withDatabase(doc => {
          const session = sessionForRequest(doc, key, request);
          if (!session) return unauthorized();
          if (session.actor.role !== 'staff' || !doc.state.serviceEnabled) return json({ error: 'Reception access required.' }, 403);
          const applied = receptionServiceAction(doc, command.id, session.actor.id, command.worker);
          return json({ ...view(doc, session), applied });
        });
      }
      if (command.op === 'worker-availability') {
        return await withDatabase(doc => {
          const session = sessionForRequest(doc, key, request);
          if (!session) return unauthorized();
          if (session.actor.role !== 'worker' || !doc.state.serviceEnabled) return json({ error: 'Worker access required.' }, 403);
          if (shiftAvailabilityLocked(doc, session.actor.workerId)) return json({ error: 'Resume or start a shift to change availability.' }, 409);
          doc.state = setWorkerAvailability(doc.state, session.actor.workerId, command.availability);
          doc.revision++;
          return json({ ...view(doc, session), applied: true });
        });
      }
      if (command.op === 'worker-request') {
        return await withDatabase((doc) => {
          const session = sessionForRequest(doc, key, request);
          if (!session) return unauthorized();
          if (session.actor.role !== 'worker') return json({ error: 'Sign in as a Worker to update requests.' }, 403);
          const { workerId } = session.actor;
          let applied = session.writes[command.requestId];
          if (applied === undefined) {
            const next = updateWorkerRequest(doc.state, workerAccounts(), workerId, command.action);
            applied = next !== doc.state;
            session.writes[command.requestId] = applied;
            if (applied) { doc.state = next; doc.revision++; }
          }
          const dashboard = view(doc, session);
          const { kind, id, type } = command.action;
          const claimedByAnother = !applied && kind === 'claim' && dashboard.workerRequests?.some((row) =>
            row.id === id && row.type === type && row.claimedBy && row.claimedBy !== workerId &&
              (row.status === 'Claimed' || row.status === 'In progress'));
          const completionError = !applied && kind === 'complete' && type === 'service' && dashboard.workerRequests?.some((row) =>
            row.id === id && row.type === 'service' && row.status === 'Claimed' && row.claimedBy === workerId)
            ? serviceCompletionError(command.action.completion) : undefined;
          return json({ ...dashboard, applied, ...(completionError && { error: completionError }), ...(claimedByAnother && {
            error: `This ${type === 'order' ? 'order' : 'request'} has already been claimed by another worker. The waiting request queue has been refreshed.`,
          }) });
        });
      }
      if (command.op === 'live-end') {
        const active = await withDatabase((doc) => {
          const session = sessionForRequest(doc, key, request);
          if (!session) return;
          session.liveStarting = undefined;
          return { live: session.live, role: session.actor.role };
        });
        if (!active) return liveAuthProblem(401, 'Reopen the PAL to restore your local session.');
        if (active.live && mode() === 'live') {
          try { await createTavusClient(active.role).end(active.live.id); }
          catch (error) {
            return liveProblem({ stage: 'room-cleanup', status: error instanceof TavusRequestError ? error.status : undefined,
              message: 'The previous room is still being closed. Retry room cleanup before starting another call.' }, 502, true);
          }
          await withDatabase((doc) => {
            const session = sessionForRequest(doc, key, request);
            if (session && session.live?.id === active.live?.id) session.live = undefined;
          });
        }
        return json({ ended: true });
      }
      if (command.op === 'live-start') {
        if (mode() !== 'live') return liveAuthProblem(403, 'Switch the server to live mode before starting video.');
        if (command.locale && !tavusLanguage(command.locale)) {
          return liveAuthProblem(422, 'Tavus video does not support the selected language. Continue by audio or choose a video language.');
        }
        const reservation = await withDatabase((doc) => {
          const session = sessionForRequest(doc, key, request);
          const time = Date.now();
          if (!session) return { status: 401, message: 'Reopen the PAL to restore your local session.' };
          if (!liveAvailable(session.actor.role)) return { status: 409, message: 'Check the Tavus key and PAL ID configured for this role.' };
          if (session.live && session.live.expiresAt > time) {
            return { status: 409, message: 'This session already has an open room. Close it before starting another call.', cleanupRequired: true };
          }
          if (Object.values(doc.sessions).some((other) => other.actor.role === session.actor.role &&
              ((other.live?.expiresAt ?? 0) > time || (other.liveStarting ?? 0) > time))) {
            return { status: 409, message: 'End the existing call for this role or wait for it to close.' };
          }
          if ((session.lastStart ?? 0) + 30_000 > time) {
            return { status: 429, message: 'Wait 30 seconds from the last start attempt before trying again.' };
          }
          session.lastStart = time;
          session.liveStarting = time + 25_000;
          return { actor: session.actor, stamp: time };
        });
        if (!reservation.actor) return liveAuthProblem(reservation.status, reservation.message, reservation.cleanupRequired);
        const client = createTavusClient(reservation.actor.role);
        let created: Awaited<ReturnType<typeof client.start>> | undefined;
        try {
          const { session: roomSession, room } = created = await client.start(command.locale);
          const saved = await withDatabase((doc) => {
            const session = sessionForRequest(doc, key, request);
            if (!session || session.lastStart !== reservation.stamp || !session.liveStarting) return false;
            session.liveStarting = undefined;
            session.live = roomSession;
            return true;
          });
          if (saved) return json({ room });
          throw new TavusStartError({ stage: 'app-authorization', status: 409,
            message: 'The session changed while connecting. Open the correct role and try again.' });
        } catch (error) {
          let unresolvedRoom = error instanceof TavusStartError ? error.unresolvedRoom : undefined;
          if (created) {
            try { await client.end(created.session.id); }
            catch { unresolvedRoom = created.session; }
          }
          await withDatabase((doc) => {
            const session = sessionForRequest(doc, key, request);
            if (session?.lastStart !== reservation.stamp) return;
            session.liveStarting = undefined;
            if (unresolvedRoom) session.live = unresolvedRoom;
          }).catch(() => undefined);
          const diagnostic: LiveDiagnostic = error instanceof TavusStartError ? error.diagnostic :
            { stage: 'app-authorization', status: 503, message: 'The hotel server could not save the session. Reload the app.' };
          return liveProblem(diagnostic, diagnostic.stage === 'app-authorization' ? diagnostic.status ?? 503 : 502, Boolean(unresolvedRoom));
        }
      }
      const started = performance.now();
      const turnSession = command.op === 'turn' ? await withDatabase(doc => {
        const session = sessionForRequest(doc, key, request);
        return session && { actor: session.actor, memoryContext: session.memoryContext,
          contextRevision: session.conversation.agentContext?.revision ?? 0,
          cached: Object.hasOwn(session.conversation.turns, command.turn.turnId) };
      }, false) : undefined;
      if (command.op === 'turn' && !turnSession) return unauthorized();
      if (command.op === 'turn' && turnSession?.cached) {
        return withDatabase(doc => {
          const session = sessionForRequest(doc, key, request);
          const result = session?.conversation.turns[command.turn.turnId];
          const replayedOrder = session?.actor.role === 'guest' && result?.status === 'completed' &&
            result.receipts.some(({ tab }) => tab === 'orders');
          return session && result ? json({ ...view(doc, session), last: result, result,
            ...(replayedOrder && { replayedOrder: true }) }) : unauthorized();
        }, false);
      }
      const emergency = command.op === 'turn' && command.turn.transcript && guestEmergency(command.turn.transcript);
      const interpretation = command.op === 'turn' && !emergency ? await interpretLanguage(key, command.turn, request) : undefined;
      const dispatchText = command.op === 'turn' ? interpretation ?? command.turn.transcript : undefined;
      const dispatch = dispatchText ? dispatchSpeech(dispatchText) : undefined;
      const [hint, guestHint, dispatchHint, wrapUp] = command.op === 'turn' && command.turn.transcript && !emergency ? await Promise.all([
        dispatchText && !dispatch?.assign && !dispatch?.query && !dispatch?.inferIntent
          ? understandInventory(key, dispatchText, request) : undefined,
        understandGuestOrder(key, command.turn, request, interpretation),
        !hotel && dispatchText ? understandDispatch(key, dispatchText, request) : undefined,
        understandGuestWrapUp(key, command.turn, request, interpretation),
      ]) : [];
      const memoryStarted = performance.now();
      const memoryTurn = command.op === 'turn' && command.turn.transcript && !emergency &&
        verifiedCoreDatabase(process.env.PAL_DATABASE_URL || '') ? await (async () => {
          const candidate = await withDatabase(doc => {
            const session = sessionForRequest(doc, key, request);
            const auth = session && guestMemoryScope(session, key, hotel);
            if (auth && session?.actor.role === 'guest') return {
              auth, state: doc.state, actor: session.actor, conversation: session.conversation, revision: doc.revision,
            };
          }, false);
          if (!candidate) return;
          const context = await prepareMemoryTurn(candidate.auth, candidate.state, candidate.actor,
            candidate.conversation, command.turn, interpretation, request.signal);
          if (context) return { ...context, actor: candidate.actor.id, revision: candidate.revision,
            last: JSON.stringify(candidate.conversation.last) };
        })().catch(() => undefined) : undefined;
      const interpreted = performance.now();
      const scenarioReply = command.op === 'turn' && turnSession?.actor.role === 'staff' && command.turn.transcript &&
        !emergency && !command.turn.confirm && !command.turn.cancel && !command.turn.welcome &&
        verifiedCoreDatabase(process.env.PAL_DATABASE_URL || '') ? await describeScenario(command.turn.transcript,
          hotel ? { kind: 'hotel', id: 'hotel' } : { kind: 'demo', id: coreDemoScope(key) }, request.signal) : undefined;
      if (request.signal.aborted) return json({ error: 'Request ended.' }, 499);
      const response = await withDatabase((doc) => {
        if (request.signal.aborted) return;
        const session = sessionForRequest(doc, key, request);
        if (!session) return;
        if (request.signal.aborted) return { obsolete: true as const };
        if (turnSession && (session.actor.id !== turnSession.actor.id || session.actor.role !== turnSession.actor.role ||
          session.memoryContext !== turnSession.memoryContext)) return { contextChanged: true as const };
        if (command.op === 'manual') {
          const writeKey = doc.state.simulation ? JSON.stringify([command.requestId, command.action]) : command.requestId;
          const applied = session.writes[writeKey];
          if (applied !== undefined) return { body: { applied, ...view(doc, session) } };
          const current = hotel && session.actor.role !== 'worker' ? projectHotelFleet(doc).state : doc.state;
          if (session.actor.role === 'staff' && command.action.type === 'INVENTORY' && command.action.action.kind === 'delete') {
            const inventory = inventoryFor(current);
            const item = inventory.items[command.action.action.id];
            if (item && mayaDeletionBlock(current, inventory, item, pendingCatalogProducts(doc))) {
              session.writes[writeKey] = false;
              return { body: { applied: false, ...view(doc, session) } };
            }
          }
          if (current.simulation && ros.sameDispatch(current, session.actor, command.action))
            return { body: { applied: true, ...view(doc, session) } };
          const next = session.actor.role === 'worker' ? runWorkerDelivery(doc, session, command.action) :
            runAction(current, session.actor, command.action, new Date().toISOString(), randomUUID);
          const changed = next !== current;
          if (changed) {
            if (hotel) commitStayChanges(doc, next);
            else { doc.state = next; doc.revision++; }
          }
          if (changed || !current.simulation) session.writes[writeKey] = changed;
          return { body: { applied: changed, ...view(doc, session) }, mailDue: hotel && changed && guestMailDue(doc) };
        }
        const turnId = command.turn.turnId;
        const existing = Object.hasOwn(session.conversation.turns, turnId) ? session.conversation.turns[turnId] : undefined;
        if (existing) {
          const replayedOrder = session.actor.role === 'guest' && existing.status === 'completed' &&
            existing.receipts.some(({ tab }) => tab === 'orders');
          return { body: { ...view(doc, session), last: existing, result: existing,
            ...(replayedOrder && { replayedOrder: true }) }, role: session.actor.role };
        }
        const transcript = command.turn.transcript ?? '';
        const native = operationalLanguage(transcript);
        const boundApproval = command.turn.confirmationTarget && !interpretation &&
          (native.confirmation || native.compound ||
            /^(?:yes|(?:yes[, ]+)?confirm(?: it| the order)?|go ahead|place (?:it|the order))[.!]?$/iu.test(transcript.trim()));
        const replayedNativeApproval = session.actor.role === 'guest' && !session.conversation.pending &&
          session.conversation.lastConfirmed && (native.confirmation || native.compound) && !interpretation;
        if (turnSession && transcript && !command.turn.confirm && !boundApproval && !replayedNativeApproval &&
          turnSession.contextRevision !== (session.conversation.agentContext?.revision ?? 0)) return { obsolete: true as const };
        const now = Date.now();
        const workerRestricted = session.actor.role === 'worker' &&
          (native.bill || restrictedWorkerRequest(transcript) || Boolean(interpretation && restrictedWorkerRequest(interpretation)));
        const plan = hotel && !emergency && !workerRestricted && !native.localized ? buildPlan(session.actor, command.turn,
          session.actor.role === 'guest' ? orderCatalog(inventoryFor(doc.state)) : []) : undefined;
        const context = beginAgentTurn(session.conversation, session.actor, now,
          Boolean(command.turn.cancel || command.turn.newConversation));
        if (session.actor.role === 'worker') {
          if (command.turn.newConversation) {
            session.conversation.cleaningPlan = undefined;
            session.conversation.workforceChoice = undefined;
          }
          const before = view(doc, session);
          const worker = session.actor;
          const { workerId } = worker;
          const queue = { workerId, requests: before.workerRequests ?? [], fleet: before.fleet ?? [] };
          const handle = (text: string): TurnResult | undefined => {
            if (workerRestricted) return;
            const cleaning = hotel ? workerHousekeeping(doc, worker, session.conversation, command.turn, text, context, now) : undefined;
            if (cleaning || command.turn.cancel || command.turn.confirm) return cleaning;
            const workforce = workforceTurn(doc, worker, session.conversation, command.turn, interpretation, now);
            if (workforce) return workforce;
            const service = doc.state.serviceEnabled && text &&
              serviceVoiceCommand(interpretation ?? text, queue.requests, inventoryFor(doc.state));
            if (!service) return;
            let spoken: string;
            let applied = false;
            if (service.availability) {
              if (shiftAvailabilityLocked(doc, workerId)) spoken = 'Resume or start a shift to change availability.';
              else {
                doc.state = setWorkerAvailability(doc.state, workerId, service.availability);
                applied = true;
                spoken = `Your availability is ${service.availability.toLowerCase()}.`;
              }
            } else {
              const candidates = service.candidates.filter(row => {
                const task = doc.state.orders.find(order => order.id === row.id);
                return !service.mentioned.length || service.mentioned.some(id => task?.items.includes(id));
              });
              const row = service.next && service.action === 'claim' ?
                candidates.find(task => task.status === 'Waiting' && task.service?.assignedTo === workerId) :
                candidates.length === 1 ? candidates[0] : undefined;
              if (!row) spoken = candidates.length > 1 ? 'Which room or item should I use?' : 'I found no matching task in your department.';
              else if (!service.action) spoken = `Room ${row.room}, ${row.service?.pickup ?? 'no robot pickup'}, ${row.service?.robot?.replace('robot_', 'robot ') ?? 'no robot'}. ${row.service?.status}.`;
              else {
                const next = service.action === 'load' ? row.delivery && runWorkerDelivery(doc, session, {
                  type: 'CONFIRM_LOAD', id: row.id, missionId: row.delivery.id,
                }) : advanceServiceTask(doc.state, workerId, row.id, service.action);
                applied = Boolean(next && next !== doc.state);
                if (next && applied) doc.state = next;
                const confirmation = { claim: 'Task accepted', prepare: 'Preparation started', prepared: 'Preparation marked complete',
                  handoff: 'Station handoff confirmed', load: 'Loading confirmed' };
                spoken = applied ? `${confirmation[service.action]} for Room ${row.room}.` :
                  `Room ${row.room} is ${row.service?.status.toLowerCase()}. That action is unavailable at this stage.`;
              }
            }
            if (applied) doc.revision++;
            return { spoken, status: applied ? 'completed' : 'reply', receipts: [] };
          };
          const result = plan ? executePlan(plan, worker, session.conversation, now, (capability, text, scope, staged) => {
            const step = { turnId: command.turn.turnId, locale: command.turn.locale, transcript: text };
            if (capability === 'worker.queue') return answerWorkerTurn(queue, staged, step);
            return workerHousekeeping(doc, worker, staged, step, text, scope, now);
          }) : finishPlan(session.conversation, command.turn,
            answerWorkerTurn(queue, session.conversation, command.turn, interpretation, handle));
          observeInterpretation(worker, session.conversation, result);
          return { body: { ...view(doc, session), result }, role: session.actor.role };
        }
        if (session.actor.role === 'guest' && transcript) session.conversation.guestLocale = command.turn.locale;
        const activeLive = command.video && mode() === 'live' && session.live && session.live.expiresAt > Date.now()
          ? session.live : undefined;
        if (session.actor.role === 'staff' && doc.state.serviceEnabled && transcript && !emergency &&
          !plan && !command.turn.confirm && !command.turn.cancel) {
          const spoken = receptionServiceReply(doc, interpretation ?? transcript);
          if (spoken) {
            const result = { spoken, status: 'reply' as const, receipts: [] };
            session.conversation.turns[command.turn.turnId] = result;
            session.conversation.last = result;
            return { body: { ...view(doc, session), result }, role: session.actor.role };
          }
        }
        if (command.turn.welcome && activeLive?.welcomeTurnId && activeLive.welcomeTurnId !== command.turn.turnId) {
          return { body: { result: { spoken: '', status: 'reply' as const, receipts: [] }, ...view(doc, session) } };
        }
        if (command.turn.welcome && activeLive) activeLive.welcomeTurnId = command.turn.turnId;
        const turn = command.turn.welcome && activeLive ? { ...command.turn, newConversation: true as const } : command.turn;
        const hotelFleet = hotel ? projectHotelFleet(doc) : undefined;
        const current = hotelFleet?.state ?? doc.state;
        const brain = memoryTurn?.actor === session.actor.id && memoryTurn.revision === doc.revision &&
          memoryTurn.last === JSON.stringify(session.conversation.last) ? memoryTurn : undefined;
        const correction = brain?.correction;
        const previousConfirmation = session.conversation.pending?.id;
        const recommendation: { evidence?: ReturnType<typeof recommendationEvidence>; options?: { id: string; name: string }[] } = {};
        const orderLearning: { id?: string; item?: string; offer?: Pending['recommendation'] } = {};
        const auth = guestMemoryScope(session, key, hotel);
        const actor = session.actor;
        const report = () => operationsReport(doc, actor, now);
        const planned = !scenarioReply && plan && executePlan(plan, actor, session.conversation, now, (capability, text, scope, staged, companion) => {
          if (capability === 'staff.reservation-guide') return { spoken: 'Open Rooms to choose a room and enter the required arrival and departure dates.',
            status: 'reply', receipts: [], link: { tab: 'rooms', label: 'Open Rooms' } };
          if (capability === 'staff.operations') {
            const clean = normalize(text);
            const spoken = answerMayaContext(clean, scope, current, report) ?? answerOperations(clean, report);
            return spoken ? { spoken, status: 'reply', receipts: [] } : undefined;
          }
          if (capability === 'guest.bill' && actor.room) {
            const stay = currentStay(current.billing, actor.room);
            if (stay.id !== actor.stayId || stay.checkedOutAt ||
                interpretUtterance(text).mentionedRooms.some(room => room !== actor.room)) return;
            return { spoken: `Your outstanding room balance is ${formatINR(outstanding(stayCharges(current.billing, stay.id)))}.`,
              status: 'reply', receipts: [], link: { tab: 'bill', label: 'Open room bill' } };
          }
          const step = { turnId: turn.turnId, locale: 'en-IN' as const, transcript: companion ? `${text} and ${companion}` : text };
          // Each step is previewed in isolated conversational state. PAL remains the only executor.
          delete staged.turns[step.turnId];
          const evaluated = applyTurn(current, actor, staged, step, { now: new Date(now), hotelFleet: hotelFleet?.fleet,
            pendingCatalog: actor.role === 'staff' ? pendingCatalogProducts(doc) : undefined });
          if (evaluated.state !== current || evaluated.result.paymentChoice || evaluated.result.onlinePayment || evaluated.result.endConversation) return;
          const allowedActions = capability === 'guest.order' ? ['PLACE_ORDER', ...(companion ? ['ADD_ESCALATION'] : [])] :
            capability === 'guest.maintenance' ? ['ADD_ESCALATION'] : capability === 'guest.order-change' ? ['AMEND_ORDER', 'CANCEL_ORDER'] :
              capability === 'staff.stock' ? ['INVENTORY'] : [];
          if (evaluated.result.status === 'pending' && (!staged.pending || staged.pending.actions.length === 0 ||
              staged.pending.actions.some(action => !allowedActions.includes(action.type)) ||
              companion && (!staged.pending.actions.some(action => action.type === 'ADD_ESCALATION') ||
                !staged.pending.actions.some(action => action.type === 'PLACE_ORDER')))) return;
          if (capability === 'guest.guide' && !evaluated.result.link && /^(?:I can help|I’m here)/u.test(evaluated.result.spoken)) return;
          return evaluated.result;
        });
        const applied = scenarioReply ? { state: current, result: { spoken: scenarioReply, status: 'reply' as const, receipts: [] } } :
          planned ? { state: current, result: planned } : applyTurn(current, actor, session.conversation, turn, {
          hint, interpretation: correction ? undefined : interpretation, validatedCorrection: correction,
          guestHint: correction ? undefined : guestHint,
          dispatchHint, wrapUp, hotelFleet: hotelFleet?.fleet, sortEligible: brain?.plan?.rank,
          onRecommendation: brain ? (eligible, shown) => {
            recommendation.evidence = recommendationEvidence(brain.plan, eligible, shown);
            recommendation.options = shown.map(id => ({ id, name: eligible.find(item => item.id === id)!.englishName }));
            if (recommendation.evidence) return turn.turnId;
          } : undefined,
          onOrder: auth ? (order, offer) => {
            if (order.items.length && new Set(order.items).size === 1 && /^[a-z0-9][a-z0-9_-]{0,63}$/u.test(order.items[0])) {
              orderLearning.id = order.id;
              orderLearning.item = order.items[0];
              if (offer?.item === orderLearning.item) orderLearning.offer = offer;
            }
          } : undefined,
          pendingCatalog: session.actor.role === 'staff' ? pendingCatalogProducts(doc) : undefined,
          operationalAnswer: hotel && actor.role === 'staff' ? question =>
            answerMayaContext(question, context, current, report) ?? answerOperations(question, report) : undefined,
          onDemand: hotel && session.actor.role === 'guest' ? (item, quantity, disposition) =>
            recordDemandSignal(doc, item, quantity, disposition, Date.now()) : undefined,
        });
        const { state } = applied;
        const result: TurnResult = planned || finishPlan(session.conversation, turn, applied.result);
        observeInterpretation(actor, session.conversation, result);
        if (current !== state) {
          if (hotel) commitStayChanges(doc, state);
          else { doc.state = state; doc.revision++; }
        }
        if (hotel && session.actor.role === 'guest' && !doc.sessions[key]) {
          return { body: { sessionEnded: true, result }, mailDue: guestMailDue(doc), closedLive: session.live };
        }
        const live = result.spoken && activeLive && !activeLive.echoed.includes(turn.turnId) ? activeLive : undefined;
        if (live) live.echoed.push(command.turn.turnId);
        const initial = brain && session.conversation.pending?.id !== previousConfirmation &&
          canonicalSlots(session.conversation, result.status);
        const effects = brain && { brain, recommendation, initial, correction };
        return { body: { result, ...view(doc, session),
          ...(command.video && !activeLive && { videoFailed: true as const }) }, live, role: session.actor.role, effects, auth, orderLearning,
          mailDue: hotel && current !== state && guestMailDue(doc) };
      });
      if (!response) return request.signal.aborted ? json({ error: 'Request ended.' }, 499) : unauthorized();
      if ('obsolete' in response) return json({ error: 'A newer turn changed this conversation. Please repeat your request.' }, 409);
      if ('contextChanged' in response) return json({ error: 'Your room changed. Please repeat your request.' }, 409);
      if ('mailDue' in response && response.mailDue) scheduleGuestEmails();
      if ('sessionEnded' in response.body) {
        if ('closedLive' in response && response.closedLive && mode() === 'live') {
          const liveId = response.closedLive.id;
          after(() => createTavusClient('guest').end(liveId).catch(() => undefined));
        }
        return json(response.body);
      }
      const guest = response.body.actor?.role === 'guest' ? response.body.actor : undefined;
      const stillActive = () => !guest || !hotel || withDatabase(doc => {
        const session = sessionForRequest(doc, key, request);
        const active = session?.actor;
        return active?.role === 'guest' && active.id === guest.id && active.stayId === guest.stayId &&
          active.room === guest.room && (!turnSession || session?.memoryContext === turnSession.memoryContext);
      }, false);
      let memoryAdded = false;
      if ('auth' in response && response.auth && response.orderLearning?.id) {
        const auth = response.auth;
        const { id, item, offer } = response.orderLearning;
        after(async () => {
          await optionalMemory(auth, { op: 'observe', id, value: item }, memoryRow, undefined, 2500);
          if (offer) await optionalMemory(auth, { op: 'feedback', id: offer.exposureId,
            value: offer.item, disposition: 'selected' }, memoryRow, undefined, 2500);
        });
      }
      if (command.op === 'turn' && 'effects' in response && response.effects && 'result' in response.body && response.body.result) {
        const { brain, recommendation: { evidence, options }, initial, correction } = response.effects;
        const base = { id: command.turn.turnId, locale: command.turn.locale };
        const [exposure, preview] = await Promise.all([
          evidence && optionalMemory(brain.auth, { op: 'exposure', ...base, options: evidence.options,
            shown: evidence.shown, fallback: evidence.fallback }, memoryRow, request.signal),
          brain.phrase && !correction && initial && optionalMemory(brain.auth, { op: 'preview', ...base,
            phrase: brain.phrase, initial, model_version: 'version' in brain.intent ? brain.intent.version : undefined },
          memoryRow, request.signal),
          brain.topic && response.body.result.status === 'reply' &&
            optionalMemory(brain.auth, { op: 'knowledge', ...base, key: brain.topic }, memoryRow, request.signal),
        ]);
        if (exposure && options || preview || correction && initial) {
          response.body.result = { ...response.body.result, memory: {
            ...(exposure && options && { recommendation: { id: base.id, options, reason: evidence?.reason } }),
            ...(preview && { review: base.id }), ...(correction && initial && { correction: true as const }),
          } };
          memoryAdded = true;
        }
      }
      const committed = performance.now();
      if (command.op === 'turn' && 'result' in response.body && response.body.result?.spoken) {
        const translated = await translateReply(response.body.result, command.turn.locale, request.signal, response.role === 'worker');
        if (translated !== response.body.result || memoryAdded) {
          response.body.result = translated;
          await withDatabase((doc) => {
            const conversation = sessionForRequest(doc, key, request)?.conversation;
            const original = conversation?.turns[command.turn.turnId];
            if (!conversation || !original) return;
            conversation.turns[command.turn.turnId] = translated;
            if (JSON.stringify(conversation.last) === JSON.stringify(original)) conversation.last = translated;
          }).catch(() => undefined);
        }
      }
      if ('live' in response && response.live && response.role && response.body.result?.spoken) {
        if (!await stillActive()) return unauthorized();
        try { await createTavusClient(response.role).speak(response.live.id, response.body.result.spoken); }
        catch { return await stillActive() ? json({ ...response.body, videoFailed: true }) : unauthorized(); }
      }
      if (!await stillActive()) return unauthorized();
      const reply = json(response.body);
      reply.headers.set('Server-Timing', `interpretation;dur=${(memoryStarted - started).toFixed(1)}, memory;dur=${(interpreted - memoryStarted).toFixed(1)}, business;dur=${(committed - interpreted).toFixed(1)}, localization;dur=${(performance.now() - committed).toFixed(1)}`);
      return reply;
    } catch {
      if (command.op === 'live-start') return liveAuthProblem(503, 'The hotel session is unavailable. Reload the app.');
      return json({ error: 'The hotel database or service is unavailable.' }, 503);
    }
  };
  const observedTurn = command.op === 'turn' && !command.turn.welcome ? command.turn : undefined;
  return observePal(key, observedTurn?.turnId, () => hotel ? handle() : inDemo(key, handle), Boolean(observedTurn?.transcript));
}
