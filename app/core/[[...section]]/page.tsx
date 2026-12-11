import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import Dashboard from '../../../front-desk/intelligence/Dashboard';
import { authorizeDashboard } from '../../../lib/intelligence/auth';

export default async function CorePage({ params }: { params: Promise<{ section?: string[] }> }) {
  const request = new Request('http://localhost/core', { headers: await headers() });
  const auth = await authorizeDashboard(request).catch(() => ({ status: 503 }));
  if (auth.status !== 200) notFound();
  const { section } = await params;
  return <Dashboard section={section?.[0] ?? 'overview'} operations={section?.[0] === 'digital-twin' && section[1] === 'operations'}
    hotel={'scope' in auth && auth.scope?.kind === 'hotel'} />;
}
