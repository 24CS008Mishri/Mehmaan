import { keyNotSet, sarvamKey } from '../../../lib/voice/sarvam-server';

export const dynamic = 'force-dynamic';

export function GET() {
  return sarvamKey()
    ? Response.json({ sarvam: true }, { headers: { 'Cache-Control': 'no-store' } })
    : keyNotSet();
}
