import { authorizeDashboard } from './auth';
import { coreService } from './client';

export function activityStream(request: Request, scope: { kind: string; id: string }) {
  const cancel = new AbortController();
  const signal = AbortSignal.any([cancel.signal, request.signal]);
  const writer = new TextEncoder();
  const requested = request.headers.get('last-event-id') ?? new URL(request.url).searchParams.get('after');
  let cursor = requested && /^\d{1,18}$/.test(requested) ? requested : '0';
  const stream = new ReadableStream({
    start(controller) {
      void pump();
      async function pump() {
        const deadline = Date.now() + 25_000;
        let checked = Date.now();
        try {
          controller.enqueue(writer.encode('retry: 1800\n\n'));
          while (!signal.aborted && Date.now() < deadline) {
            if (Date.now() - checked > 10_000) {
              const auth = await authorizeDashboard(request);
              if (auth.status !== 200 || auth.scope.kind !== scope.kind || auth.scope.id !== scope.id) break;
              checked = Date.now();
            }
            if ((controller.desiredSize ?? 0) > 0) {
              const response = await coreService('/activity?after=' + cursor, scope, signal);
              if (!response.ok) break;
              const rows = await response.json() as { cursor: string }[];
              if (signal.aborted) break;
              for (const event of rows) {
                if ((controller.desiredSize ?? 0) <= 0) break;
                if (!/^\d{1,18}$/.test(event.cursor)) break;
                cursor = event.cursor;
                controller.enqueue(writer.encode(`id: ${cursor}\ndata: ${JSON.stringify(event)}\n\n`));
              }
              if (!rows.length) controller.enqueue(writer.encode(': idle\n\n'));
            }
            await new Promise(resolve => setTimeout(resolve, 1200));
          }
        } catch {
          // EventSource reconnects with the last acknowledged cursor.
        } finally {
          if (!cancel.signal.aborted) controller.close();
        }
      }
    },
    cancel() { cancel.abort(); },
  }, { highWaterMark: 8 });
  return new Response(stream, { headers: {
    'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no',
  } });
}
