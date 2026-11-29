import type { DailyCall } from '@daily-co/daily-js';
import type { LiveDiagnostic, LiveRoom } from '../lib/pal/contracts';

export function dailyJoinDiagnostic(error?: unknown): LiveDiagnostic {
  type Status = { status?: unknown; statusCode?: unknown };
  const details = typeof error === 'object' && error !== null ? error as Status & { error?: Status } : {};
  const candidate = details.status ?? details.statusCode ?? details.error?.status ?? details.error?.statusCode;
  const status = typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 400 && candidate <= 599 ? candidate : undefined;
  const message = status === 401 || status === 403 ? 'Daily rejected access to the private room. Start a fresh session after cleanup.' :
    error instanceof Error && error.name === 'TimeoutError' ? 'Daily timed out. Check browser access to Daily before retrying.' :
      'Check that this browser can reach Daily before retrying.';
  return { stage: 'browser-join', status, message };
}

export async function joinDailyRoom(call: Pick<DailyCall, 'join'>, room: LiveRoom, timeoutMs = 20_000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new DOMException('Join timed out', 'TimeoutError')), timeoutMs);
    });
    return await Promise.race([call.join({
      url: room.url, token: room.meetingToken, startAudioOff: true, startVideoOff: true,
    }), timeout]);
  } finally { clearTimeout(timer); }
}
