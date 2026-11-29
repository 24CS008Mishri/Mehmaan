import FrontDesk from '../front-desk/FrontDesk';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <FrontDesk optionalKeySet={Boolean(process.env.OPENROUTER_API_KEY?.trim())} />;
}
