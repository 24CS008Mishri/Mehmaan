import { projectHotelFleet } from '../../lib/pal/worker-fleet';
import { cookies, headers } from 'next/headers';
import { activeSession, digest, SESSION_COOKIE } from '../../lib/pal/access';
import { inDemo, withDatabase } from '../../lib/pal/database';
import { belongsToStay } from '../../lib/billing';
import { catalog, catalogId, displayOrderItems } from '../../lib/order-details';
import { corridorPeople, queueOverview, inspectionAvailable, staffLidar, robotConnection, enabled, hotelEnabled, hotelScope, localRequest, scopedPose, unreservedRobot } from '../phase2/server';
import { hasDeliveryRoute, robots, robotForRoom } from '../phase4b/routes';
import { workerMayViewOrder } from '../../lib/pal/service-orchestration';
import type { Snapshot } from './types';

export async function snapshot(role: string, selected: string | null, requestedRobot?: string | null): Promise<Snapshot | null> {
  if (!enabled() || (role !== 'staff' && role !== 'guest')) return null;
  const h = await headers();
  const host = h.get('host');
  if (!host || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ||
      !localRequest(new Request('http://' + host, { headers: h }))) return null;
  const hotel = hotelEnabled();
  const token = (await cookies()).get(hotel ? SESSION_COOKIE : 'mehmaan_ros')?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const key = digest(token);
  const scope = hotel ? hotelScope : key;
  const load = () => withDatabase<Snapshot | null>(doc => {
    const actor = activeSession(doc, key)?.actor;
    if (!actor || (!hotel && doc.state.simulation !== 'ros102')) return null;
    if (role === 'guest' ? actor.role !== 'guest' || !hasDeliveryRoute(actor.room) : actor.role === 'guest') return null;
    const visible = doc.state.orders.filter(o => hasDeliveryRoute(o.room) &&
      (actor.role === 'worker' ? o.claimedBy === actor.workerId && workerMayViewOrder(o, actor.workerId) :
        actor.role === 'staff' || (actor.room === o.room && belongsToStay(doc.state.billing, o, actor.room))));
    const orders = visible.filter(o=>o.phase!=='CANCELLED' && !o.serviceParent);
    const selectedOrder = selected ? visible.find(o => o.id === selected) : undefined;
    if (selected && !selectedOrder && actor.role === 'guest') return null;
    const selectedTask = selectedOrder?.serviceParent ? orders.find(o => o.serviceTask?.parentId === selectedOrder.id && o.assignment) ??
      orders.find(o => o.serviceTask?.parentId === selectedOrder.id) : selectedOrder;
    const personal = selectedTask ?? orders.find(o => o.assignment) ?? orders.at(-1);
    const id = actor.role === 'guest' ? robotForRoom(actor.room)! :
      robotForRoom(selectedOrder?.room) ?? (actor.role === 'staff' ? robots.find(r => r === requestedRobot) : undefined) ??
      robotForRoom(personal?.room) ?? robots[0];
    const floorOrders = orders.filter(o => robotForRoom(o.room) === id);
    const order = selectedTask ?? floorOrders.find(o => o.assignment) ?? floorOrders.findLast(o => !o.ros) ?? floorOrders.at(-1);
    const standalone = hotel && (actor.role === 'staff' || !doc.state.serviceEnabled && actor.role === 'worker') ? unreservedRobot(true, id) : null;
    const trackedOrder = hotel && actor.role === 'staff' ? floorOrders.find(o => o.assignment && o.ros) : order;
    const missionPose = trackedOrder ? scopedPose(scope, trackedOrder) : null;
    const link = standalone ? 'ready' : robotConnection(scope, id);
    const destination = actor.role === 'guest' ? actor.room :
      standalone ? standalone.destination : trackedOrder?.assignment ? trackedOrder.room : undefined;
    const diagnostics = actor.role === 'staff' || missionPose ? staffLidar(scope, id) : undefined;
    const fleetById=hotel && actor.role === 'staff' ? projectHotelFleet(doc).fleet : [];
    const kitchen=actor.role==='staff' && orders.some(o=>o.claimedBy && !o.fulfillmentIssue &&
      (o.phase==='QUEUED'||['loading','dispatch','load'].includes(o.ros?.stage ?? '')) &&
      o.items.some(item=>['Meal','Snack','Beverage'].includes(catalog.get(catalogId(item))?.category ?? '')));
    const pending = hotel ? queueOverview(doc.state,id).pending : [];
    const journeys = visible.filter(o=>robotForRoom(o.room)===id && o.phase!=='DONE' && o.ros?.stage!=='docked').map(o=>{
      const stage=o.ros?.stage;
      const reason=pending.find(row=>row.id===o.id)?.reason;
      let status='Order confirmed · Queued';
      if(o.phase==='CANCELLED')status='Cancelled';
      else if(stage==='recovery'||o.fulfillmentIssue)status=o.ros?.reason || 'Fulfillment on hold';
      else if(stage==='returning'||stage==='securing')status='Delivered';
      else if(stage==='collection')status='At your door';
      else if(stage==='outbound')status='On the way';
      else if(stage==='departing')status='Loading tray';
      else if(stage==='load')status='Ready to load';
      else if(reason && !['Queued','Needs Worker claim'].includes(reason))status=reason;
      else if(o.claimedBy && !stage && trackedOrder?.assignment)status='Waiting for robot';
      else if(o.claimedBy || stage)status='Preparing';
      return {id:o.id,room:o.room,items:displayOrderItems(o),created:Date.parse(o.createdAt),arrived:o.ros?.arrivedAt,status,collected:o.ros?.collectedAt};
    });
    return { journeys, kitchen, people: hotel && (actor.role==='staff'||missionPose) ? corridorPeople(scope,id) : [], fleet: hotel && actor.role === 'staff' ? robots.map(id=>{
      const station=fleetById.find(r=>r.id===id)!;
      return {id,label:station.label,room:station.room,...queueOverview(doc.state,id)};
    }) : undefined,
      inspection: actor.role === 'worker' && order && inspectionAvailable(scope,order) ?
        (order.ros?.requestedCollection ? 'collected' : 'undelivered') : undefined, floorRobot: id, lidarAllowed: actor.role === 'staff', lidar: actor.role === 'staff' ? diagnostics : undefined,
      corridorWait: !!missionPose && diagnostics?.behavior === 'Waiting for the corridor to clear', actor: actor.id, role, link, destination, standalone: standalone ? (standalone.docked ? 'docked' : 'running') : undefined, canLoad: (!hotel || actor.role === 'worker') && !order?.fulfillmentIssue, order: order ? { id: order.id, room: order.room, items: displayOrderItems(order),
      stage: order.ros?.stage ?? 'queued', mission: order.ros?.mission ?? null, pickup: order.ros?.pickup } : null,
      robot: standalone?.robot ?? missionPose };
  }, false);
  return hotel ? load() : inDemo(key, load);
}
