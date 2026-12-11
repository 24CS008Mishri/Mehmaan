import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { inventoryFor, orderCatalog } from '../../inventory';
import { createDemoState } from '../../operations';
import { noStore, type Turn } from '../../pal/contracts';
import { spokenAvailability } from '../../pal/guest-stock';
import { authorizeMemory, memoryService, optionalMemory, type MemoryScope } from './gateway';
import { guestMemoryCommand, itemId, memoryList, memoryRow, teachingCommand } from './contracts';
import { applyCorrection, canonicalText, hotelGuideTopic, intentAssistance, previewFingerprint, runPreview } from './interpretation';

const json = (body: object, status = 200) => Response.json(body, { status, headers: noStore });
const fail = (error: string, status: number) => json({ error }, status);
const correctionResponse = z.object({ status: z.enum(['validated', 'amendment', 'confirmed']),
  eligible: z.boolean(), memory: memoryRow.optional() });

export async function memoryHttp(request: Request, audience: MemoryScope['audience']) {
  const write = request.method === 'POST';
  if (write && (request.headers.get('origin') !== new URL(request.url).origin &&
      request.headers.get('origin') !== `${new URL(request.url).protocol}//${request.headers.get('host')}` ||
      request.headers.get('sec-fetch-site') === 'cross-site' ||
      !request.headers.get('content-type')?.startsWith('application/json'))) return fail('Invalid memory request.', 403);
  try {
    const access = await authorizeMemory(request, audience);
    if (access.status !== 200) return fail('Memory unavailable for this session.', access.status);
    const { auth } = access;
    async function sessionStillActive() {
      const current = await authorizeMemory(request, audience);
      return current.status === 200 && access.status === 200 && current.actor === access.actor &&
        current.auth.subject === auth.subject && current.auth.context === auth.context;
    }
    const state = audience === 'teaching' ? createDemoState() : access.state;
    const menu = orderCatalog(inventoryFor(state));
    const catalog = menu.filter(item => itemId.safeParse(item.id).success && !spokenAvailability(item))
      .map(({ id, englishName }) => ({ id, name: englishName }));
    if (!write) {
      const response = await memoryService(auth, { op: 'list' }, request.signal);
      const result = await response.json();
      if (response.status === 401 || !await sessionStillActive()) return fail('This guest session has ended.', 401);
      if (!response.ok) return fail('Memory is temporarily unavailable.', 503);
      return json({ ...memoryList.parse(result), catalog });
    }
    const raw = await request.text();
    if (raw.length > 4096) return fail('Memory request is too large.', 413);
    const body = (audience === 'teaching' ? teachingCommand : guestMemoryCommand).safeParse(
      await Promise.resolve().then(() => JSON.parse(raw)).catch(() => null));
    if (!body.success) return fail('Invalid memory request.', 422);
    const command = body.data;
    if (command.op === 'preference' && command.key === 'item' && !catalog.some(item => item.id === command.value)) {
      return fail('Choose an available catalog item.', 422);
    }
    if (command.op === 'preview') {
      const phrase = previewFingerprint(command.text, auth);
      if (!phrase) return fail('Use a short hotel request without personal details.', 422);
      const turn: Turn = { transcript: command.text, locale: command.locale, turnId: randomUUID() };
      const [retrieval, intent] = await Promise.all([
        optionalMemory(auth, { op: 'retrieve', phrase, locale: turn.locale, id: turn.turnId },
          z.object({ correction: memoryRow.nullish() }), request.signal, 2500),
        intentAssistance(auth, command.text, state, request.signal),
      ]);
      const interpretation = applyCorrection(command.text, retrieval?.correction?.content.canonical, state);
      const baseline = runPreview(turn, undefined, state);
      const preview = interpretation ? runPreview(turn, interpretation, state) : baseline;
      const recorded = await optionalMemory(auth, { op: 'preview', id: turn.turnId, phrase,
        locale: turn.locale, initial: preview.canonical, model_version: 'version' in intent ? intent.version : undefined },
      memoryRow, request.signal, 4500);
      if (!recorded) return fail('The preview could not be recorded.', 503);
      const topic = preview.result.status === 'reply' && hotelGuideTopic(command.text, state);
      if (topic) await optionalMemory(auth, { op: 'knowledge', key: topic, id: turn.turnId }, memoryRow, request.signal);
      return json({ id: turn.turnId, status: preview.result.status, spoken: preview.result.spoken, canonical: preview.canonical,
        baseline: baseline.canonical, influence: Boolean(interpretation && baseline.canonical !== preview.canonical),
        summary: preview.result.actionSummary, intent, retrieved: interpretation ? retrieval?.correction : undefined });
    }
    let input: object = command;
    if (command.op === 'teach') {
      const canonical = command.item + ':' + command.quantity;
      const transcript = canonicalText(canonical, menu);
      if (!transcript || runPreview({ turnId: randomUUID(), locale: 'en-IN', transcript }).canonical !== canonical &&
          audience === 'teaching') return fail('PAL could not validate that item and quantity.', 422);
      input = { op: 'teach', id: command.id, canonical, disposition: command.disposition };
    }
    const response = await memoryService(auth, input, request.signal);
    const result = await response.json();
    if (response.status === 401 || !await sessionStillActive()) return fail('This guest session has ended.', 401);
    if (!response.ok) return fail(typeof result.detail === 'string' ? result.detail : 'Memory request failed.', response.status);
    if (command.op === 'teach') return json(correctionResponse.parse(result));
    if (command.op === 'consent' || command.op === 'delete') return json(memoryList.parse(result));
    if (command.op === 'delivered') return json(z.object({ delivered: z.literal(true) }).parse(result));
    return json(memoryRow.parse(result));
  } catch {
    return fail('Memory is temporarily unavailable.', 503);
  }
}
