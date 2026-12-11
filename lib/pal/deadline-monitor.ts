import { withDatabase } from './database';
import { hotelAccess } from './hotel-mode';

let timer: NodeJS.Timeout | undefined;

export function startDeadlineMonitor() {
  if (!hotelAccess() || timer) return;

  let running = false;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await withDatabase(() => undefined);
    } catch {
      console.error('[Mehmaan] Hotel deadline monitor could not access the database.');
    } finally {
      running = false;
    }
  }, 10_000);
  timer.unref();
}
