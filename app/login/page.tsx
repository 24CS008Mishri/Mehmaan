import FrontDesk from '../../front-desk/FrontDesk';
import { hotelAccess } from '../../lib/pal/hotel-mode';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return <FrontDesk hotel={hotelAccess()} />;
}
