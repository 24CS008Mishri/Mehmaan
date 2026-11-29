import FrontDesk from '../front-desk/FrontDesk';
import { StoreProvider } from '../lib/store';

export const dynamic = 'force-dynamic';

export default function Page() {
  const sarvamConfigured = Boolean(process.env.SARVAM_API_KEY?.trim());
  const offlineDemo = !sarvamConfigured && !process.env.OPENROUTER_API_KEY?.trim();
  return <StoreProvider><FrontDesk offlineDemo={offlineDemo} sarvamConfigured={sarvamConfigured} /></StoreProvider>;
}
