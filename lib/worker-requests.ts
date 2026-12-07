import { chargeForOrder } from './billing';
import { catalog, hasRobotRoute, itemQuantities } from './order-details';
import { fleetStatus, orderPhase, type Assignment, type Order, type StoreState } from './operations';

type RequestStatus = 'Waiting' | 'Claimed' | 'On hold' | 'In progress' | 'Completed' | 'Cancelled';
type RequestDetails = { id: string; room: string; createdAt: string; status: RequestStatus; claimedBy?: string };
export type WorkerRequest = RequestDetails & (
  { type: 'order'; items: { name: string; quantity: number }[]; hasRoute: boolean; issue?: Order['fulfillmentIssue'];
    preferences?: Order['preferences'];
    delivery?: Pick<Assignment, 'id' | 'robotId' | 'phase' | 'binOpen' | 'loadConfirmed' | 'interrupted'> & { label: string } } |
  { type: 'service'; description: string; urgency: string; relatedOrderId?: string }
);
export type WorkerUpdate = { kind: 'claim' | 'release' | 'complete' | 'report-missing' | 'clear-issue'; type: WorkerRequest['type']; id: string };

export function workerRequestNeedsAttention(row: WorkerRequest) {
  return row.type === 'order' ? Boolean(row.issue || row.delivery?.interrupted || row.status === 'Claimed' && !row.hasRoute) :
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

export function workerRequests(state: StoreState, accounts: ReadonlyMap<string, string>): WorkerRequest[] {
  const currentOwner = (owner?: string) => owner && accounts.has(owner) ? owner : undefined;
  const orders: WorkerRequest[] = state.orders.flatMap((order) => {
    const claimedBy = order.assignment || orderPhase(order.phase) !== 'QUEUED' ? order.claimedBy : currentOwner(order.claimedBy);
    const status = orderRequestStatus(state, order, claimedBy);
    if (!status) return [];
    const { id, room, createdAt } = order;
    const items = order.lines?.map(({ name, quantity }) => ({ name, quantity })) ??
      Array.from(itemQuantities(order.items), ([item, quantity]) => ({ name: catalog.get(item)?.englishName ?? item, quantity }));
    const assignment = order.assignment;
    return [{ type: 'order', id, room, createdAt, claimedBy, status, items, hasRoute: hasRobotRoute(room),
      ...(order.preferences?.length && { preferences: order.preferences }),
      issue: order.fulfillmentIssue, delivery: assignment && {
        id: assignment.id, robotId: assignment.robotId, phase: assignment.phase, binOpen: assignment.binOpen,
        loadConfirmed: assignment.loadConfirmed, interrupted: assignment.interrupted, label: fleetStatus(order),
      } }];
  });
  const services: WorkerRequest[] = state.escalations.flatMap((row) => {
    const { id, room, createdAt, urgency } = row;
    if (!id || (row.status !== 'Resolved' && !activeStay(state, room, row.stayId))) return [];
    const claimedBy = row.status === 'Resolved' ? row.claimedBy : currentOwner(row.claimedBy);
    const status = row.status === 'Resolved' ? 'Completed' : claimedBy ? 'Claimed' : 'Waiting';
    return [{ type: 'service', id, room, createdAt, claimedBy, status, urgency,
      description: row.englishTranslation || row.originalText,
      ...(row.fulfillment && { relatedOrderId: row.fulfillment.orderId }) }];
  });
  const sorted = [...orders, ...services].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const history = sorted.filter(({ status }) => status === 'Completed' || status === 'Cancelled').slice(-50);
  const emergency = (row: WorkerRequest) => row.type === 'service' && row.urgency === 'emergency';
  const active = sorted.filter(({ status }) => status !== 'Completed' && status !== 'Cancelled');
  active.sort((a, b) => Number(emergency(b)) - Number(emergency(a)));
  return [...active, ...history];
}

export function updateWorkerRequest(state: StoreState, accounts: ReadonlyMap<string, string>, workerId: string,
  { kind, type, id }: WorkerUpdate): StoreState {
  if (kind === 'report-missing' || kind === 'clear-issue') {
    const order = type === 'order' && state.orders.find((row) => row.id === id);
    if (!order || order.claimedBy !== workerId || !activeStay(state, order.stayRoom ?? order.room, order.stayId) ||
        !['QUEUED', 'COLLECTING'].includes(orderPhase(order.phase)) || order.assignment?.loadConfirmed) return state;
    const fulfillmentIssue = kind === 'report-missing' ? 'missing-items' : undefined;
    if (order.fulfillmentIssue === fulfillmentIssue) return state;
    return { ...state, orders: state.orders.map((row) => row === order ? { ...order, fulfillmentIssue } : row) };
  }
  const request = workerRequests(state, accounts).find((row) => row.type === type && row.id === id);
  if (!request || (kind === 'complete' && type !== 'service')) return state;
  if (kind === 'claim' ? request.status !== 'Waiting' : request.status !== 'Claimed' || request.claimedBy !== workerId) return state;
  const claimedBy = kind === 'release' ? undefined : workerId;
  if (type === 'order') return { ...state, orders: state.orders.map((order) => order.id === id ? { ...order, claimedBy } : order) };
  return { ...state, escalations: state.escalations.map((row) => row.id === id
    ? { ...row, claimedBy, status: kind === 'complete' ? 'Resolved' : row.status } : row) };
}
