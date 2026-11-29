import FrontDesk from '../front-desk/FrontDesk';
import { StoreProvider } from '../lib/store';

export default function Page() {
  return <StoreProvider><FrontDesk /></StoreProvider>;
}
