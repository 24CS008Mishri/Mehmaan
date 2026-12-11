import { hasDeliveryRoute } from '../ROS2 Simulation/phase4b/routes';
import { chargeForOrder } from './billing';
import { inventoryFor } from './inventory';
import { catalog, itemQuantities } from './order-details';
import { fleetStatus, orderPhase, type Assignment, type Escalation, type Order, type StoreState } from './operations';
import { serviceCompletionError, type ServiceCompletion } from './service-resolution';
import { pickupFor } from './service-departments';
import { advanceServiceTask, taskStatus, workerMayViewOrder } from './pal/service-orchestration';

type RequestStatus = 'Waiting' | 'Claimed' | 'On hold' | 'In progress' | 'Completed' | 'Cancelled';
type RequestDetails = { id: string; room: string; createdAt: string; status: RequestStatus; claimedBy?: string };
export type WorkerRequest = RequestDetails & (
  { type: 'order'; items: { name: string; quantity: number }[]; hasRoute: boolean; paymentPending: boolean; issue?: Order['fulfillmentIssue'];
    service?: NonNullable<Order['serviceTask']> & { status: string; pickup?: string; robot?: string };
    preferences?: Order['preferences']; packingUnverified?: true;
    delivery?: Pick<Assignment, 'id' | 'robotId' | 'phase' | 'binOpen' | 'loadConfirmed' | 'interrupted'> & { label: string } } |
  { type: 'service'; description: string; urgency: string; relatedOrderId?: string; access?: Escalation['access'];
    resolution?: { note: string; resolvedAt: string } }
);
export function dispatchStatus(row: Extract<WorkerRequest, { type: 'order' }>, robot?: { available: boolean; unavailableReason?: string }) {
  if (row.service) return row.service.status;
  if (row.paymentPending) return 'Pending payment choice.';
  if (row.issue) return 'Missing items reported.';
  if (!row.hasRoute) return 'No verified robot route.';
  if (row.status === 'Waiting') return 'Needs Worker claim';
  if (row.status === 'Claimed') return robot?.available ? 'Ready for assignment' :
    robot?.unavailableReason ?? 'ROS offline.';
  return row.delivery?.label ?? row.status;
}

export type WorkerUpdate = { kind: 'claim' | 'prepare' | 'prepared' | 'handoff' | 'release' | 'complete' | 'report-missing' | 'clear-issue'; type: WorkerRequest['type']; id: string;
  completion?: ServiceCompletion };

export function workerRequestNeedsAttention(row: WorkerRequest) {
  return row.type === 'order' ? Boolean(row.issue || row.service?.warnedAt || row.delivery?.interrupted || row.status === 'Claimed' && !row.hasRoute) :
    ['high', 'emergency'].includes(row.urgency.toLowerCase());
}

export function activeStay(state: StoreState, room: string, stayId?: string) {
  const stay = state.billing?.stays[room];
  return Boolean(stay && stay.id === stayId && !stay.checkedOutAt);
}

function orderRequestStatus(state: StoreState, order: Order, claimedBy?: string): RequestStatus | undefined {
  const phase = orderPhase(order.phase);
  if (order.assignment) return 'In progress';
  if (phase === 'DONE') return 'Completed';
  if (phase === 'CANCELLED') return 'Cancelled';
  if (!activeStay(state, order.stayRoom ?? order.room, order.stayId)) return;
  if (phase !== 'QUEUED') return 'In progress';
  if (chargeForOrder(state.billing, order.id)?.status === 'choice') return 'On hold';
  return claimedBy ? 'Claimed' : 'Waiting';
}

export function workerRequests(state: StoreState, accounts: ReadonlyMap<string, string>, hotelSimulation = false, worker?: string): WorkerRequest[] {
  const currentOwner = (owner?: string) => owner && accounts.has(owner) ? owner : undefined;
  const inventory = inventoryFor(state);
  const packingName = (itemId: string, name: string) => {
    const volume = inventory.items[itemId]?.volumeMl ?? catalog.get(itemId)?.volumeMl;
    return volume && !/\d+(?:\.\d+)?\s*(?:ml|l|litres?|liters?)\b/iu.test(name) ? `${name} ${volume} ml` : name;
  };
  const orders: WorkerRequest[] = state.orders.flatMap((order) => {
    if (order.serviceParent || worker && !workerMayViewOrder(order, worker)) return [];
    const claimedBy = order.assignment || orderPhase(order.phase) !== 'QUEUED' ? order.claimedBy : currentOwner(order.claimedBy);
    const status = orderRequestStatus(state, order, claimedBy);
    if (!status) return [];
    const { id, room, createdAt } = order;
    const lines = order.lines?.length ? order.lines : chargeForOrder(state.billing, order.id)?.lines;
    const items = lines?.length ? lines.map(({ itemId, name, quantity }) => ({ name: packingName(itemId, name), quantity })) :
      Array.from(itemQuantities(order.items), ([item, quantity]) => ({ name: packingName(item, catalog.get(item)?.englishName ?? item), quantity }));
    const assignment = order.assignment;
    const service = order.serviceTask;
    const pickup = service && pickupFor(room, service.department);
    return [{ type: 'order', id, room, createdAt, claimedBy, status, items, hasRoute: hotelSimulation && hasDeliveryRoute(room),
      ...(service && { service: { ...service, status: taskStatus(order), pickup: pickup?.id, robot: pickup?.robot } }),
      ...(order.preferences?.length && { preferences: order.preferences }),
      ...(!lines?.length && { packingUnverified: true as const }),
      paymentPending: chargeForOrder(state.billing, id)?.status === 'choice', issue: order.fulfillmentIssue, delivery: assignment && {
        id: assignment.id, robotId: assignment.robotId, phase: assignment.phase, binOpen: assignment.binOpen,
        loadConfirmed: assignment.loadConfirmed, interrupted: assignment.interrupted, label: fleetStatus(order),
      } }];
  });
  const services: WorkerRequest[] = state.escalations.flatMap((row) => {
    if (row.serviceDeadline) return [];
    const { id, room, createdAt, urgency } = row;
    if (!id || (row.status !== 'Resolved' && !activeStay(state, room, row.stayId))) return [];
    const claimedBy = row.status === 'Resolved' ? row.claimedBy : currentOwner(row.claimedBy);
    const status = row.status === 'Resolved' ? 'Completed' : row.access?.mode === 'awaiting-guest' ? 'On hold' : claimedBy ? 'Claimed' : 'Waiting';
    return [{ type: 'service', id, room, createdAt, claimedBy, status, urgency,
      description: row.englishTranslation || row.originalText,
      ...(row.access && { access: row.access }),
      ...(row.fulfillment && { relatedOrderId: row.fulfillment.orderId }),
      ...(status === 'Completed' && row.resolution && { resolution: { note: row.resolution.note, resolvedAt: row.resolution.resolvedAt } }) }];
  });
  const sorted = [...orders, ...services].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const history = sorted.filter(({ status }) => status === 'Completed' || status === 'Cancelled').slice(-50);
  const emergency = (row: WorkerRequest) => row.type === 'service' && row.urgency === 'emergency';
  const active = sorted.filter(({ status }) => status !== 'Completed' && status !== 'Cancelled');
  active.sort((a, b) => Number(emergency(b)) - Number(emergency(a)));
  return [...active, ...history];
}

export function preparationQueue(requests: readonly WorkerRequest[], workerId: string) {
  return requests.filter((row): row is Extract<WorkerRequest, { type: 'order' }> =>
    row.type === 'order' && !row.issue && !row.paymentPending &&
    (row.status === 'Waiting' || row.status === 'Claimed' && row.claimedBy === workerId));
}

export function updateWorkerRequest(state: StoreState, accounts: ReadonlyMap<string, string>, workerId: string,
  { kind, type, id, completion }: WorkerUpdate, now = new Date().toISOString()): StoreState {
  const orderTarget = type === 'order' && state.orders.find(row => row.id === id);
  if (orderTarget && !workerMayViewOrder(orderTarget, workerId)) return state;
  if (kind === 'prepare' || kind === 'prepared' || kind === 'handoff' || orderTarget && orderTarget.serviceTask && kind === 'claim')
    return orderTarget ? advanceServiceTask(state, workerId, id, kind, now) : state;
  if (orderTarget && orderTarget.serviceTask && kind === 'release') return state;
  if (kind === 'report-missing' || kind === 'clear-issue') {
    const order = type === 'order' && state.orders.find((row) => row.id === id);
    if (!order || order.claimedBy !== workerId || !activeStay(state, order.stayRoom ?? order.room, order.stayId) ||
        !['QUEUED', 'COLLECTING'].includes(orderPhase(order.phase)) || order.assignment?.loadConfirmed) return state;
    const fulfillmentIssue = kind === 'report-missing' ? 'missing-items' : undefined;
    if (order.fulfillmentIssue === fulfillmentIssue) return state;
    return { ...state, orders: state.orders.map((row) => row === order ? { ...order, fulfillmentIssue } : row) };
  }
  const request = workerRequests(state, accounts, false, workerId).find((row) => row.type === type && row.id === id);
  if (!request || (kind === 'complete' && type !== 'service')) return state;
  if (kind === 'claim' ? request.status !== 'Waiting' : request.status !== 'Claimed' || request.claimedBy !== workerId) return state;
  if (kind === 'complete') {
    if (!completion || serviceCompletionError(completion)) return state;
    const resolution = { note: completion.note.trim(), resolvedBy: workerId, resolvedAt: now };
    return { ...state, escalations: state.escalations.map((row) => row.id === id
      ? { ...row, status: 'Resolved', resolution } : row) };
  }
  const claimedBy = kind === 'release' ? undefined : workerId;
  if (type === 'order') return { ...state, orders: state.orders.map((order) => order.id === id ? { ...order, claimedBy } : order) };
  return { ...state, escalations: state.escalations.map((row) => row.id === id
    ? { ...row, claimedBy } : row) };
}
