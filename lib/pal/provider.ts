import { mode } from './access';
import { tavusLanguages, type ReplyLocale } from '../voice/languages';
import { naturalAssistantSpeech } from '../voice/spoken-names';
import type { Actor, LiveDiagnostic, LiveRoom } from './contracts';
import type { PalSession } from './database';

const base = 'https://tavusapi.com/v2';
const duration = 300;
function credentials(role: Actor['role']) {
  if (role === 'worker') return;
  const key = (role === 'staff' ? process.env.TAVUS_STAFF_API_KEY : process.env.TAVUS_GUEST_API_KEY)?.trim();
  const pal = (role === 'staff' ? process.env.TAVUS_STAFF_PAL_ID : process.env.TAVUS_GUEST_PAL_ID)?.trim();
  if (mode() === 'live' && key && pal && /^[a-zA-Z0-9_-]+$/u.test(pal)) return { key, pal };
}

export const liveAvailable = (role: Actor['role']) => Boolean(credentials(role));

export class TavusRequestError extends Error {
  constructor(readonly status?: number, readonly timedOut = false, readonly creditsExhausted = false) { super('Tavus request failed'); }
}

export class TavusStartError extends Error {
  constructor(readonly diagnostic: LiveDiagnostic, readonly unresolvedRoom?: PalSession) { super(diagnostic.message); }
}

function startError(stage: 'tavus-pal-lookup' | 'tavus-session-creation', error: unknown) {
  const status = error instanceof TavusRequestError ? error.status : undefined;
  let message = 'Check that the server can reach Tavus, then retry.';
  if (error instanceof TavusRequestError && error.timedOut) message = 'Tavus timed out. Wait briefly and retry.';
  else if (status === 401 || status === 403) message = 'Check this role’s Tavus API key and account permissions.';
  else if (status === 404) message = 'Verify this role’s PAL ID exists under its Tavus account.';
  else if (error instanceof TavusRequestError && error.creditsExhausted) message = 'This Tavus account is out of credits. Continue by voice or text.';
  else if (status === 402 || status === 429) message = 'Tavus could not start a call right now. Continue by voice or text.';
  else if (status === 400 || status === 422) message = 'Check the configured Echo PAL and its default face in Tavus.';
  else if (status) message = 'Tavus could not start the call. Retry after the provider recovers.';
  return new TavusStartError({ stage, status, message });
}

export function createTavusClient(role: Actor['role'], send: typeof fetch = fetch) {
  async function request(path: string, body?: object) {
    const configured = credentials(role);
    if (!configured) throw new TavusRequestError();
    let response: Response;
    try {
      response = await send(`${base}${path}`, {
        method: body ? 'POST' : 'GET', redirect: 'error',
        headers: { 'x-api-key': configured.key, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000),
      });
    } catch (error) {
      throw new TavusRequestError(undefined, error instanceof Error && error.name === 'TimeoutError');
    }
    if (!response.ok) {
      const body = response.status === 402 || response.status === 429 ? await response.json().catch(() => null) : null;
      const exhausted = [body?.code, body?.error?.code, body?.message, body?.detail, body?.error].some((value) =>
        typeof value === 'string' && /(?:insufficient[_ ]credits|out of credits|credits? (?:are )?exhausted|no credits remaining)/iu.test(value));
      throw new TavusRequestError(response.status, false, exhausted);
    }
    return response;
  }
  async function end(id: string) {
    try { await request(`/conversations/${encodeURIComponent(id)}/end`, {}); }
    catch (error) {
      if (!(error instanceof TavusRequestError) || error.status !== 404) throw error;
    }
  }
  return {
    async start(locale: ReplyLocale = 'en-IN'): Promise<{ session: PalSession; room: LiveRoom }> {
      const config = credentials(role);
      if (!config) throw new TavusStartError({
        stage: 'app-authorization', message: 'Check the live mode, key, and PAL ID for this role.',
      });
      let lookup: Response;
      try { lookup = await request(`/pals/${encodeURIComponent(config.pal)}`); }
      catch (error) { throw startError('tavus-pal-lookup', error); }
      const pal = await lookup.json().catch(() => null);
      if (pal?.pipeline_mode !== 'echo') throw new TavusStartError({
        stage: 'tavus-pal-lookup', status: lookup.status, message: 'Verify the configured PAL is set to Echo mode in Tavus.',
      });
      let created: Response;
      try {
        created = await request('/conversations', {
          pal_id: config.pal, require_auth: true, max_participants: 2,
          conversation_name: role === 'staff' ? 'MAYA · Mehmaan Staff Operations' : 'VAANI · Mehmaan Guest Front Desk',
          dynamic_greeting: false,
          properties: { max_call_duration: duration, participant_absent_timeout: 45, participant_left_timeout: 15,
            languages: tavusLanguages(locale) },
        });
      } catch (error) { throw startError('tavus-session-creation', error); }
      const data = await created.json().catch(() => null);
      const expiresAt = Date.now() + duration * 1000;
      const session = typeof data?.conversation_id === 'string' && /^[\w-]{1,128}$/u.test(data.conversation_id)
        ? { id: data.conversation_id as string, expiresAt, echoed: [] } : undefined;
      let url: URL | undefined;
      try { if (typeof data?.conversation_url === 'string') url = new URL(data.conversation_url); }
      catch { /* The room URL is validated below. */ }
      if (session && url?.protocol === 'https:' && url.hostname.endsWith('.daily.co') &&
          !url.username && !url.password && typeof data.meeting_token === 'string' && data.meeting_token.trim()) {
        url.searchParams.delete('t');
        return { session, room: { url: url.toString(), meetingToken: data.meeting_token, expiresAt } };
      }
      let unresolvedRoom: PalSession | undefined;
      if (session) {
        try { await end(session.id); }
        catch { unresolvedRoom = session; }
      }
      throw new TavusStartError({
        stage: 'tavus-session-creation', status: created.status,
        message: 'Tavus did not return usable private room details. Check private-room access in Tavus.',
      }, unresolvedRoom);
    },
    async speak(id: string, text: string) {
      await request(`/conversations/${encodeURIComponent(id)}/send-app-message`, {
        message_type: 'conversation', event_type: 'conversation.echo',
        properties: { modality: 'text', text: naturalAssistantSpeech(text), done: true },
      });
    },
    end,
  };
}
