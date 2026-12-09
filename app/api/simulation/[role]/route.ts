import { snapshot } from '../../../../ROS2 Simulation/phase3/feed';

export async function GET(req: Request, { params }: { params: Promise<{ role: string }> }) {
  const query = new URL(req.url).searchParams;
  const data = await snapshot((await params).role, query.get('order'), query.get('robot'));
  return Response.json(data ?? { error: 'Simulation unavailable for this session.' }, {
    status: data ? 200 : 403, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  });
}
