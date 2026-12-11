import { digest, SESSION_COOKIE, sessionForRequest } from '../../../lib/pal/access';
import { withDatabase, type RecordState } from '../../../lib/pal/database';
import { hotelAccess } from '../../../lib/pal/hotel-mode';
import { workerAccounts } from '../../../lib/pal/worker-accounts';
import { noStore } from '../../../lib/pal/contracts';
import { applyWorkforce, history, notificationPreferences, receptionSnapshot, visibleWorkerNotices, workerSnapshot } from '../../../lib/pal/workforce';
import { workforceRange, workforceWrite } from '../../../lib/pal/workforce-validation';
import { workforceCalendar } from '../../../lib/pal/workforce-calendar';
import { z } from 'zod';
import { defaultNotificationLocale, notificationLocales, notificationSample } from '../../../lib/voice/notification-languages';
import { isVoiceLocale } from '../../../lib/voice/languages';
import { translate } from '../../../lib/pal/language';
import { renderWorkerNotice } from '../../../lib/pal/worker-notifications';
import { enabled, localRequest } from '../../../ROS2 Simulation/phase2/server';

export const runtime = 'nodejs';
const json = (data: object, status = 200) => Response.json(data, { status, headers: noStore });
const calendarQuery = z.object({
  date: z.iso.date().refine(value => value >= '1900-01-01' && value < '9999-01-01').optional(),
  page: z.coerce.number().int().min(0).max(10_000).default(0),
});

function authorize(doc: RecordState, request: Request) {
  const cookie = request.headers.get('cookie')?.split(';').find(value => value.trim().startsWith(SESSION_COOKIE + '='));
  const token = cookie?.trim().slice(SESSION_COOKIE.length + 1);
  if (!hotelAccess() || !token || !/^[A-Za-z0-9_-]{43}$/u.test(token)) return;
  const actor = sessionForRequest(doc, digest(token), request)?.actor;
  return actor?.role === 'staff' || actor?.role === 'worker' ? actor : undefined;
}

export async function GET(request: Request) {
  if (enabled() && !localRequest(request)) return json({ error: 'Loopback only.' }, 403);
  const params = new URL(request.url).searchParams;
  try {
    const preview = params.get('preview');
    if (preview) {
      if (!isVoiceLocale(preview) || !notificationLocales.includes(preview)) return json({ error: 'Unsupported language.' }, 400);
      const worker = await withDatabase(doc => authorize(doc, request)?.role === 'worker', false);
      if (!worker) return json({ error: 'Worker sign-in required.' }, 403);
      const text = notificationSample[preview] ?? await translate(notificationSample['en-IN']!, 'en-IN', preview, request.signal);
      return text ? json({ text }) : json({ error: 'Preview translation is unavailable.' }, 503);
    }
    const speech = params.get('speech');
    const ids = speech ? [speech] : params.getAll('localize');
    if (ids.length) {
      if (ids.length > 8 || ids.some(id => id.length > 450)) return json({ error: 'Invalid notifications.' }, 400);
      const selection = await withDatabase(doc => {
        const actor = authorize(doc, request);
        if (actor?.role !== 'worker') return;
        const preferences = notificationPreferences(doc, actor.workerId);
        const entries = visibleWorkerNotices(doc, actor.workerId).filter(notice => ids.includes(notice.id));
        return { entries, preferences };
      }, false);
      if (!selection) return json({ error: 'Worker sign-in required.' }, 403);
      const { entries, preferences } = selection;
      if (speech) {
        if (!entries[0]) return json({ error: 'Notification unavailable.' }, 404);
        const client = params.get('client');
        if (client && (!preferences.enabled || preferences.muted || entries[0].lease?.client !== client ||
          entries[0].lease.until <= Date.now() || entries[0].resolvedAt || entries[0].archivedAt))
          return json({ error: 'Automatic playback is unavailable.' }, 409);
        return json({ ...await renderWorkerNotice(entries[0], preferences.language, request.signal),
          preferredLocale: preferences.language, volume: preferences.volume, rate: preferences.rate, voice: preferences.voice });
      }
      const language = preferences.translatedText ? preferences.language : defaultNotificationLocale;
      const localized = await Promise.all(entries.map(async entry => ({ id: entry.id,
        presentation: await renderWorkerNotice(entry, language, request.signal) })));
      return json({ entries: localized, language });
    }
    return await withDatabase(doc => {
      const actor = authorize(doc, request);
      if (!actor) return json({ error: 'Worker or Reception sign-in required.' }, 403);
      if (params.has('calendar')) {
        if (actor.role !== 'worker') return json({ error: 'Worker sign-in required.' }, 403);
        const query = calendarQuery.safeParse(Object.fromEntries(params));
        if (!query.success) return json({ error: 'Invalid calendar date or page.' }, 400);
        return json({ ...workerSnapshot(doc, actor.workerId),
          calendar: workforceCalendar(doc, actor.workerId, query.data.date, query.data.page) });
      }
      if (params.has('from') || params.has('to')) {
        const range = workforceRange.safeParse(Object.fromEntries(params));
        const worker = actor.role === 'worker' ? actor.workerId : params.get('worker');
        if (!range.success || !worker || !workerAccounts().has(worker)) return json({ error: 'Invalid history range.' }, 400);
        return json(history(doc, worker, range.data.from, range.data.to, range.data.page));
      }
      return json(actor.role === 'worker' ? workerSnapshot(doc, actor.workerId) : receptionSnapshot(doc));
    }, false);
  } catch { return json({ error: 'Workforce storage is unavailable.' }, 503); }
}

export async function POST(request: Request) {
  if (enabled() && !localRequest(request)) return json({ error: 'Loopback only.' }, 403);
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  if (!request.headers.get('content-type')?.startsWith('application/json') ||
      request.headers.get('sec-fetch-site') === 'cross-site' ||
      (origin && origin !== url.origin && origin !== url.protocol + '//' + request.headers.get('host')))
    return json({ error: 'Invalid request.' }, 400);
  try {
    const raw = await request.text();
    const parsed = workforceWrite.safeParse(raw.length <= 50_000 ? JSON.parse(raw) : null);
    if (!parsed.success) return json({ error: 'Invalid workforce command.' }, 400);
    return await withDatabase(doc => {
      const actor = authorize(doc, request);
      if (!actor) return json({ error: 'Worker or Reception sign-in required.' }, 403);
      const result = applyWorkforce(doc, actor, parsed.data.action, parsed.data.requestId);
      return json(result, 'error' in result ? 409 : 200);
    });
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: 'Invalid JSON.' }, 400);
    return json({ error: 'Workforce storage is unavailable.' }, 503);
  }
}
