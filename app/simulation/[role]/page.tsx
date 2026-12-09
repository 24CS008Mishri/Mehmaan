import { notFound } from 'next/navigation';
import { snapshot } from '../../../ROS2 Simulation/phase3/feed';
import Simulation from '../../../ROS2 Simulation/phase3/Simulation';

export const dynamic = 'force-dynamic';
export default async function Page({ params, searchParams }: {
  params: Promise<{ role: string }>; searchParams: Promise<{ order?: string | string[] }>;
}) {
  const { order } = await searchParams;
  const selected = typeof order === 'string' ? order : null;
  const data = await snapshot((await params).role, selected);
  if (!data) notFound();
  return <Simulation initial={data} selected={selected} />;
}
