import { hasDeliveryRoute, robotForRoom } from '../../../ROS2 Simulation/phase4b/routes';
import * as ros from '../../../ROS2 Simulation/phase2/server';
import { room as simulationRoom } from '../../../ROS2 Simulation/phase2/profile';
import { randomBytes, randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { currentStay } from '../../../lib/billing';
import { updateWorkerRequest, workerRequests } from '../../../lib/worker-requests';
import { serviceCompletionError } from '../../../lib/service-resolution';
import { digest, LOCAL_DEMO_ROOM, mode, runAction, SESSION_COOKIE, sessionForRequest, viewState } from '../../../lib/pal/access';
import { inventoryFor } from '../../../lib/inventory';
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
import { guestEmergency } from '../../../lib/pal/guest-emergency';
import { noStore, type AssistantActor, type LiveDiagnostic } from '../../../lib/pal/contracts';
import { demoKey, inDemo, withDatabase, type RecordState, type Session } from '../../../lib/pal/database';
import { createTavusClient, liveAvailable, TavusRequestError, TavusStartError } from '../../../lib/pal/provider';
import { hotelCommand, requestBody } from '../../../lib/pal/validation';
import { interpretLanguage, translateReply, understandDispatch, understandGuestOrder, understandGuestWrapUp, understandInventory } from '../../../lib/pal/language';
import { dispatchSpeech } from '../../../lib/pal/dispatch-speech';
import { tavusLanguage } from '../../../lib/voice/languages';
import { workforceTurn } from '../../../lib/pal/workforce-assistant';
import { shiftAvailabilityLocked } from '../../../lib/pal/workforce';

export const runtime = 'nodejs';
const json = (body: object, status = 200) => Response.json(body, { status, headers: noStore });
const unauthorized = () => json({ error: hotelAccess() ? 'Sign in to continue.' : 'Your demo session changed. Refresh and try again.' }, 401);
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
    ...(session.actor.role !== 'guest' && hotelFleet && { fleet: session.actor.role === 'worker' && state.serviceEnabled ?
      hotelFleet.fleet.filter(robot => state.orders.some(order => order.claimedBy === (session.actor.role === 'worker' && session.actor.workerId) &&
        order.assignment?.robotId === robot.id)) : hotelFleet.fleet }),
    ...(hotelFleet && session.actor.role !== 'guest' && { workerRequests: workerRequests(state, workerAccounts(), hotelSimulation,
      session.actor.role === 'worker' ? session.actor.workerId : undefined) }),
    ...(state.serviceEnabled && session.actor.role === 'worker' && { department: workerDepartment(session.actor.workerId) }),
    ...(state.serviceEnabled && session.actor.role === 'staff' && { serviceAnalytics: serviceSummary(state), serviceWorkers: serviceWorkers(doc) }),
    ...(!localDemo && session.actor.role === 'staff' && { guestEmails: guestEmailStatuses(doc), emailConfigured: Boolean(guestMailSettings()) }),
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
    const access = hotelCommand.safeParse(payload);
    if (access.success) {
      try {
        const { status, token, maxAge, previous, ...data } = await withDatabase((doc) => applyHotelCommand(doc, access.data, request, key));
        const response = json(data, status);
        if (token !== undefined) response.headers.set('Set-Cookie', cookie(request, token, maxAge ?? 0));
        await endLive(previous);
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
      const interpreted = performance.now();
      if (request.signal.aborted) return json({ error: 'Request ended.' }, 499);
      const response = await withDatabase((doc) => {
        if (request.signal.aborted) return;
        const session = sessionForRequest(doc, key, request);
        if (!session) return;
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
        if (session.actor.role === 'worker') {
          const dashboard = view(doc, session);
          const turnId = command.turn.turnId;
          const previous = Object.hasOwn(session.conversation.turns, turnId) && session.conversation.turns[turnId];
          if (previous) return { body: { ...dashboard, result: previous }, role: session.actor.role };
          const workforce = workforceTurn(doc, session.actor, session.conversation, command.turn, interpretation);
          if (workforce) {
            session.conversation.turns[turnId] = workforce;
            session.conversation.last = workforce;
            return { body: { ...view(doc, session), result: workforce }, role: session.actor.role };
          }
          const service = !previous && doc.state.serviceEnabled && command.turn.transcript &&
            serviceVoiceCommand(interpretation ?? command.turn.transcript, dashboard.workerRequests ?? [], inventoryFor(doc.state));
          if (service) {
            const worker = session.actor.workerId;
            let spoken: string;
            let applied = false;
            if (service.availability) {
              if (shiftAvailabilityLocked(doc, worker)) spoken = 'Resume or start a shift to change availability.';
              else {
                doc.state = setWorkerAvailability(doc.state, worker, service.availability);
                applied = true;
                spoken = `Your availability is ${service.availability.toLowerCase()}.`;
              }
            } else {
              const candidates = service.candidates.filter(row => {
                const task = doc.state.orders.find(order => order.id === row.id);
                return !service.mentioned.length || service.mentioned.some(id => task?.items.includes(id));
              });
              const row = service.next && service.action === 'claim' ?
                candidates.find(task => task.status === 'Waiting' && task.service?.assignedTo === worker) :
                candidates.length === 1 ? candidates[0] : undefined;
              if (!row) spoken = candidates.length > 1 ? 'Which room or item should I use?' : 'I found no matching task in your department.';
              else if (!service.action) spoken = `Room ${row.room}, ${row.service?.pickup ?? 'no robot pickup'}, ${row.service?.robot?.replace('robot_', 'robot ') ?? 'no robot'}. ${row.service?.status}.`;
              else {
                const next = service.action === 'load' ? row.delivery && runWorkerDelivery(doc, session, {
                  type: 'CONFIRM_LOAD', id: row.id, missionId: row.delivery.id,
                }) : advanceServiceTask(doc.state, worker, row.id, service.action);
                applied = Boolean(next && next !== doc.state);
                if (next && applied) doc.state = next;
                const confirmation = { claim: 'Task accepted', prepare: 'Preparation started', prepared: 'Preparation marked complete',
                  handoff: 'Station handoff confirmed', load: 'Loading confirmed' };
                spoken = applied ? `${confirmation[service.action]} for Room ${row.room}.` :
                  `Room ${row.room} is ${row.service?.status.toLowerCase()}. That action is unavailable at this stage.`;
              }
            }
            if (applied) doc.revision++;
            const result = { spoken, status: applied ? 'completed' as const : 'reply' as const, receipts: [] };
            session.conversation.turns[turnId] = result;
            session.conversation.last = result;
            return { body: { ...view(doc, session), result }, role: session.actor.role };
          }
          const result = answerWorkerTurn({ workerId: session.actor.workerId, requests: dashboard.workerRequests ?? [],
            fleet: dashboard.fleet ?? [] }, session.conversation, command.turn, interpretation);
          return { body: { ...dashboard, last: session.conversation.last, result }, role: session.actor.role };
        }
        if (session.actor.role === 'guest' && command.turn.transcript &&
          !Object.hasOwn(session.conversation.turns, command.turn.turnId)) session.conversation.guestLocale = command.turn.locale;
        const activeLive = command.video && mode() === 'live' && session.live && session.live.expiresAt > Date.now()
          ? session.live : undefined;
        if (session.actor.role === 'staff' && doc.state.serviceEnabled && command.turn.transcript && !emergency) {
          const prior = Object.hasOwn(session.conversation.turns, command.turn.turnId) && session.conversation.turns[command.turn.turnId];
          const spoken = !prior && receptionServiceReply(doc, interpretation ?? command.turn.transcript);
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
        const retry = session.actor.role === 'guest' && Object.hasOwn(session.conversation.turns, turn.turnId);
        const hotelFleet = hotel ? projectHotelFleet(doc) : undefined;
        const current = hotelFleet?.state ?? doc.state;
        const { state, result } = applyTurn(current, session.actor, session.conversation, turn, {
          hint, interpretation, guestHint, dispatchHint, wrapUp, hotelFleet: hotelFleet?.fleet,
          pendingCatalog: session.actor.role === 'staff' ? pendingCatalogProducts(doc) : undefined,
        });
        if (current !== state) {
          if (hotel) commitStayChanges(doc, state);
          else { doc.state = state; doc.revision++; }
        }
        const live = result.spoken && activeLive && !activeLive.echoed.includes(turn.turnId) ? activeLive : undefined;
        if (live) live.echoed.push(command.turn.turnId);
        const replayedOrder = retry && result.status === 'completed' && result.receipts.some(({ tab }) => tab === 'orders');
        return { body: { result, ...view(doc, session), ...(replayedOrder && { replayedOrder: true as const }),
          ...(command.video && !activeLive && { videoFailed: true as const }) }, live, role: session.actor.role,
          mailDue: hotel && current !== state && guestMailDue(doc) };
      });
      if (!response) return request.signal.aborted ? json({ error: 'Request ended.' }, 499) : unauthorized();
      if ('mailDue' in response && response.mailDue) scheduleGuestEmails();
      const committed = performance.now();
      if (command.op === 'turn' && 'result' in response.body && response.body.result?.spoken) {
        const translated = await translateReply(response.body.result, command.turn.locale, request.signal, response.role === 'worker');
        if (translated !== response.body.result) {
          const original = response.body.result;
          response.body.result = translated;
          await withDatabase((doc) => {
            const conversation = sessionForRequest(doc, key, request)?.conversation;
            if (!conversation?.turns[command.turn.turnId]) return;
            conversation.turns[command.turn.turnId] = translated;
            if (JSON.stringify(conversation.last) === JSON.stringify(original)) conversation.last = translated;
          }).catch(() => undefined);
        }
      }
      if ('live' in response && response.live && response.role && response.body.result?.spoken) {
        try { await createTavusClient(response.role).speak(response.live.id, response.body.result.spoken); }
        catch { return json({ ...response.body, videoFailed: true }); }
      }
      const reply = json(response.body);
      reply.headers.set('Server-Timing', `interpretation;dur=${(interpreted - started).toFixed(1)}, business;dur=${(committed - interpreted).toFixed(1)}, localization;dur=${(performance.now() - committed).toFixed(1)}`);
      return reply;
    } catch {
      if (command.op === 'live-start') return liveAuthProblem(503, 'The hotel session is unavailable. Reload the app.');
      return json({ error: 'The hotel database or service is unavailable.' }, 503);
    }
  };
  return hotel ? handle() : inDemo(key, handle);
}
