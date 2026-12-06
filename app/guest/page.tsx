import { GuestInviteSignIn } from '../../front-desk/StayAccess';
import { hotelAccess } from '../../lib/pal/hotel-mode';

export const dynamic = 'force-dynamic';

export default function GuestPage() {
  return <GuestInviteSignIn hotel={hotelAccess()} />;
}
