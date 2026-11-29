import FrontDesk from '../front-desk/FrontDesk';
import { StoreProvider } from '../lib/store';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <StoreProvider><FrontDesk /></StoreProvider>;
}
