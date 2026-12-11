import { hasDeliveryRoute, robotForRoom } from '../ROS2 Simulation/phase4b/routes';
import { catalogId, hasRobotRoute, robotRoster, validRoom } from './order-details';
import type { Phase } from '../workflows/robotics/delivery-controller';
import type { SimulatorPose } from '../workflows/robotics/simulation-protocol';
import {
  addOrderCharge, applyBilling, chargeForOrder, currentStay, voidUnpaidCharge,
  type BillLine, type Billing, type BillingAction, type Stay,
} from './billing';
import { amendOrderStock, inventoryFor, isWhole, lineTotal, moveOrderStock, orderLines, sameLines, updateInventory, type Inventory, type InventoryAction } from './inventory';

import { room as deliveryRoom, type Delivery, type Connection } from '../ROS2 Simulation/phase2/profile';
import { serviceCategory, type Department } from './service-departments';

export type WorkerAvailability = 'AVAILABLE' | 'BUSY' | 'OFFLINE';
export type ServiceTask = {
  parentId: string; department: Department; assignedTo?: string; assignedAt?: string; acceptedAt?: string;
  preparingAt?: string; preparedAt?: string; readyAt?: string; acceptanceDueAt: string; dueAt: string;
  warnedAt?: string; breachedAt?: string; completedAt?: string;
};

export interface Assignment {
  id: string;
  robotId: string;
  phase: Phase;
  progress: number;
  binOpen?: boolean;
  loadConfirmed?: boolean;
  interrupted?: boolean;
  owner?: string;
  loadedBy?: string;
  handedOverBy?: string;
  position?: { x: number; y: number; yawDeg: number };
  scene?: SimulatorPose;
}

export interface Order {
  serviceParent?: true;
  serviceCategories?: Record<string, NonNullable<ReturnType<typeof serviceCategory>>>;
  serviceTask?: ServiceTask;
  serviceProgress?: { id: string; department: Department; status: string; delayed: boolean }[];
  id: string;
  room: string;
  items: string[];
  total: number;
  phase: string;
  eta: string;
  createdAt: string;
  assignment?: Assignment;
  ros?: Delivery;
  stockReserved?: boolean;
  loaded?: boolean;
  collected?: boolean;
  stayId?: string;
  stayRoom?: string;
  lines?: BillLine[];
  preferences?: { itemId: string; text: string }[];
  loadedBy?: string;
  handedOverBy?: string;
  claimedBy?: string;
  fulfillmentIssue?: 'missing-items';
}

export interface Escalation {
  serviceDeadline?: true;
  serviceAlert?: {
    parentId: string; taskId: string; department: Department; type: 'acceptance' | 'service' | 'recovery';
    worker?: string; robot?: string; pickup?: string; deadline: string; stage: string;
  };
  acknowledged?: { by: string; at: string };
  issue?: import('./pal/guest-service').RoomIssue;
  access?: import('./pal/guest-service').RoomAccess;
  emergency?: import('./pal/guest-emergency').EmergencyKind;
  fulfillment?: FulfillmentReport;
  id?: string;
  stayId?: string;
  originalText: string;
  englishTranslation: string;
  room: string;
  urgency: string;
  status: string;
  createdAt: string;
  claimedBy?: string;
  resolution?: { note: string; resolvedBy: string; resolvedAt: string };
}

export type FulfillmentReport = { kind: 'missing-items' | 'wrong-items' | 'damaged-items' | 'incomplete-delivery' | 'delivery-delay';
  orderId: string; itemId?: string; expected?: number; received?: number };

export type Stock = Record<string, number>;

export interface StoreState {
  serviceEnabled?: boolean;
  workerAvailability?: Record<string, WorkerAvailability>;
  simulation?: 'ros102';
  hotelSimulation?: boolean;
  roomDirectory?: { rooms: Stay[]; formerRooms: Stay[] };
  connection?: Connection;
  orders: Order[];
  escalations: Escalation[];
  stock: Stock; // Legacy saved counts used only when migrating.
  inventory?: Inventory;
  billing?: Billing;
}

export type StoreAction =
  | { type: 'PLACE_ORDER'; order: Order; expectedLines?: BillLine[] }
  | { type: 'AMEND_ORDER'; id: string; items: string[]; expectedLines: BillLine[]; at: string }
  | { type: 'INVENTORY'; action: InventoryAction }
  | { type: 'BILLING'; action: BillingAction }
  | { type: 'ASSIGN_ORDER'; id: string; robotId: string; missionId: string; owner?: string }
  | { type: 'CONFIRM_LOAD' | 'RELEASE_ORDER' | 'INTERRUPT_MISSION' | 'CONFIRM_HANDOVER'; id: string; missionId: string; actor?: string }
  | { type: 'SYNC_MISSION'; id: string; missionId: string; robotId: string; phase: Phase; progress: number; atDesk: boolean; binOpen: boolean; collected?: boolean;
    position?: Assignment['position']; scene?: SimulatorPose }
  | { type: 'RECOVER_ORDER'; id: string; missionId?: string; delivered?: boolean }
  | { type: 'CANCEL_ORDER'; id: string; at?: string }
  | { type: 'CHANGE_ROOM'; id: string; room: string }
  | { type: 'ADD_ESCALATION'; escalation: Escalation }
  | { type: 'SET_SERVICE_ACCESS'; id: string; access: NonNullable<Escalation['access']> }
  | { type: 'UPDATE_ESCALATION'; index: number; changes: Partial<Escalation> }
  | { type: 'RESET_DEMO' };

export function createDemoState(): StoreState {
  return {
    orders: [
      {
        id: 'demo-order-1',
        room: deliveryRoom,
        items: ['Chai', 'Water bottle'],
        total: 45,
        phase: 'Queued',
        eta: '8 min',
        createdAt: '2026-01-01T04:30:00.000Z',
      },
      {
        id: 'demo-order-2',
        room: '203',
        items: ['Paneer sandwich'],
        total: 110,
        phase: 'En route',
        eta: '3 min',
        createdAt: '2026-01-01T04:25:00.000Z',
      },
      {
        id: 'demo-order-3',
        room: '304',
        items: ['Extra blanket', 'Towel'],
        total: 0,
        phase: 'Delivered',
        eta: '—',
        createdAt: '2026-01-01T04:15:00.000Z',
      },
    ],
    escalations: [
      {
        originalText: 'कमरे का एसी काम नहीं कर रहा है।',
        englishTranslation: 'The air conditioner in the room is not working.',
        room: '305',
        urgency: 'High',
        status: 'Open',
        createdAt: '2026-01-01T04:35:00.000Z',
      },
    ],
    stock: {
      chai: 40,
      'water-bottle': 60,
      'paneer-sandwich': 12,
      'extra-blanket': 8,
      towel: 24,
    },
  };
}

export function orderPhase(phase: string) {
  const key = phase.toUpperCase().replaceAll(' ', '_');
  return key === 'DELIVERED' ? 'DONE' : key === 'RECALLED' || key === 'AT_DESK' ? 'CANCELLED' : key;
}

export function canDispatch(state: StoreState, order: Order, groundFloor = Boolean(state.simulation)) {
  const stay = state.billing?.stays[order.stayRoom ?? order.room];
  return !order.serviceParent && (!order.serviceTask || Boolean(order.serviceTask.readyAt)) &&
    orderPhase(order.phase) === 'QUEUED' && !order.assignment &&
    (!stay || (!stay.checkedOutAt && (!order.stayId || order.stayId === stay.id))) &&
    (groundFloor ? hasDeliveryRoute(order.room) : hasRobotRoute(order.room)) && !order.fulfillmentIssue && chargeForOrder(state.billing, order.id)?.status !== 'choice';
}

export function dispatchQueue(state: StoreState, room?: string) {
  return state.orders.filter((order) => (!room || order.room === room) && canDispatch(state, order))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export function needsRecovery(order: Order) {
  return order.assignment ? Boolean(order.assignment.interrupted) :
    ['COLLECTING', 'EN_ROUTE', 'ARRIVED', 'RETURNING', 'PARKING'].includes(orderPhase(order.phase));
}

const phaseLabels: Record<string, string> = {
  QUEUED: 'Waiting for assignment', COLLECTING: 'Waiting for staff to load', EN_ROUTE: 'En route',
  ARRIVED: 'At room', RETURNING: 'Returning to desk', RECALLED: 'Recalled · returning to desk',
  PARKING: 'Parking at desk', DONE: 'Delivered', AT_DESK: 'At desk', CANCELLED: 'Cancelled',
};

function phaseLabel(phase: string) {
  return phaseLabels[phase] ?? phaseLabels[orderPhase(phase)] ?? phase;
}

export function orderStatus(order: Order) {
  const last = order.assignment?.loadConfirmed && order.phase === 'COLLECTING'
    ? 'Load confirmed · preparing departure' : phaseLabel(order.phase);
  return needsRecovery(order) ? `Recovery needed · last status ${last.toLowerCase()}` : last;
}

export function fleetStatus(order?: Order) {
  const assignment = order?.assignment;
  if (!order || !assignment) return 'Unassigned';
  return assignment.interrupted || order.phase === 'COLLECTING' ? orderStatus(order) : phaseLabel(assignment.phase);
}

export function holdStayDeliveries(state: StoreState, stayId: string): StoreState {
  const orders = state.orders.map((order) => order.stayId === stayId && !order.collected && order.assignment && !order.assignment.interrupted
    ? { ...order, assignment: { ...order.assignment, interrupted: true } } : order);
  return orders.some((order, index) => order !== state.orders[index]) ? { ...state, orders } : state;
}

export function restoreOrders(state: StoreState): StoreState {
  return {
    ...state,
    inventory: inventoryFor(state),
    orders: state.orders.map((order) => {
      const phase = orderPhase(order.phase);
      return {
        ...order, phase, eta: phase === 'QUEUED' ? '—' : order.eta,
        items: order.items.map(catalogId),
        lines: order.lines ?? chargeForOrder(state.billing, order.id)?.lines,
        assignment: order.assignment && { ...order.assignment, interrupted: true },
      };
    }),
  };
}

export function storeReducer(state: StoreState, action: StoreAction): StoreState {
  const order = 'id' in action ? state.orders.find((row) => row.id === action.id) : undefined;
  const assignment = order?.assignment;
  const sameMission = assignment && 'missionId' in action && assignment.id === action.missionId;
  const replace = (next: Order) => ({
    ...state, orders: state.orders.map((row) => row === order ? next : row),
  });

  switch (action.type) {
    case 'PLACE_ORDER': {
      if (state.orders.some((order) => order.id === action.order.id)) return state;
      if ((!validRoom(action.order.room) && !Object.hasOwn(state.billing?.stays ?? {}, action.order.room)) || !action.order.items.length) return state;
      const stay = currentStay(state.billing, action.order.room);
      if (stay.checkedOutAt || (action.order.stayId && action.order.stayId !== stay.id)) return state;
      const inventory = inventoryFor(state);
      const lines = orderLines(inventory, action.order.items);
      if (!lines || (action.expectedLines && !sameLines(lines, action.expectedLines))) return state;
      const total = lineTotal(lines);
      if (!isWhole(total)) return state;
      const categories = state.serviceEnabled ? lines.map(line => [line.itemId, serviceCategory(inventory.items[line.itemId]?.category ?? '')] as const) : [];
      const serviceParent = categories.length > 0 && categories.every(([, category]) => category);
      if (state.serviceEnabled && /-(fnb|housekeeping)$/u.test(action.order.id) ||
          serviceParent && (action.order.id.length > 77 ||
            state.orders.some(order => ['fnb', 'housekeeping'].some(department => order.id === `${action.order.id}-${department}`)))) return state;
      const waiting = {
        ...action.order, phase: 'QUEUED', eta: '—', stayId: stay.id, stayRoom: stay.room,
        serviceParent: serviceParent ? true as const : undefined,
        serviceCategories: serviceParent ? Object.fromEntries(categories) as Order['serviceCategories'] : undefined,
        serviceTask: undefined, serviceProgress: undefined,
        total: total / 100, lines,
        assignment: undefined, stockReserved: true, loaded: false, collected: false,
      };
      const billing = addOrderCharge(state.billing, waiting, lines);
      return {
        ...state, inventory: moveOrderStock(inventory, waiting.id, waiting.createdAt, waiting.items, 'order'),
        orders: [...state.orders, waiting], ...(billing && { billing }),
      };
    }

    case 'AMEND_ORDER': {
      const charge = order && chargeForOrder(state.billing, order.id);
      if (!order?.stayId || !order.stockReserved || order.assignment || orderPhase(order.phase) !== 'QUEUED' ||
          charge?.status !== 'choice' || currentStay(state.billing, order.stayRoom ?? order.room).checkedOutAt) return state;
      const revised = amendOrderStock(inventoryFor(state), order.id, action.at, order.items, action.items);
      if (!revised || !sameLines(revised.lines, action.expectedLines) || !isWhole(lineTotal(revised.lines)) ||
          order.lines && sameLines(revised.lines, order.lines)) return state;
      const updated = { ...order, items: action.items, lines: revised.lines, total: lineTotal(revised.lines) / 100,
        ...(order.preferences && { preferences: order.preferences.filter(({ itemId }) => action.items.includes(itemId)) }) };
      if (order.serviceParent) {
        const categories = revised.lines.map(line => [line.itemId,
          serviceCategory(revised.inventory.items[line.itemId]?.category ?? '')] as const);
        if (categories.some(([, category]) => !category)) return state;
        updated.serviceCategories = Object.fromEntries(categories) as Order['serviceCategories'];
      }
      const billing = voidUnpaidCharge(state.billing, order.id)!;
      if (!updated.total) delete billing.charges[charge.id];
      return {
        ...replace(updated), inventory: revised.inventory,
        billing: updated.total ? addOrderCharge(billing, { ...updated, stayId: order.stayId }, revised.lines) : billing,
      };
    }

    case 'INVENTORY': {
      const inventory = inventoryFor(state);
      const referenced = action.action.kind === 'delete' ? new Set(state.orders.flatMap(({ items }) => items)) : new Set<string>();
      const updated = updateInventory(inventory, action.action, referenced);
      return updated === inventory ? state : { ...state, inventory: updated };
    }

    case 'BILLING': {
      const billing = applyBilling(state.billing, action.action);
      return billing === state.billing ? state : { ...state, billing };
    }

    case 'ASSIGN_ORDER': {
      const groundFloor = Boolean(state.simulation) || action.owner === 'ros102';
      if (!order || !canDispatch(state, order, groundFloor) || !action.missionId ||
          (!groundFloor && !robotRoster.some(({ id }) => id === action.robotId)) ||
          state.orders.some(({ assignment }) => assignment?.robotId === action.robotId || assignment?.id === action.missionId)) return state;
      const room = order.room;
      if (groundFloor ? !hasDeliveryRoute(room) || action.robotId !== robotForRoom(room) : !hasRobotRoute(room)) return state;
      return replace({
        ...order, phase: 'COLLECTING', eta: '—',
        assignment: { id: action.missionId, robotId: action.robotId, phase: 'COLLECTING', progress: 0, owner: action.owner },
      });
    }

    case 'CONFIRM_LOAD':
    case 'RELEASE_ORDER':
      if (!order || !assignment || !sameMission || assignment.interrupted || order.phase !== 'COLLECTING') return state;
      if (action.type === 'CONFIRM_LOAD' && (assignment.loadConfirmed || !assignment.binOpen)) return state;
      return action.type === 'CONFIRM_LOAD'
        ? replace({ ...order, loadedBy: action.actor, assignment: { ...assignment, loadConfirmed: true, loadedBy: action.actor } })
        : replace({ ...order, phase: 'QUEUED', eta: '—', assignment: undefined });

    case 'CONFIRM_HANDOVER':
      if (!order || !assignment || !sameMission || order.phase !== 'ARRIVED' || order.collected || assignment.handedOverBy) return state;
      return replace({ ...order, handedOverBy: action.actor, assignment: { ...assignment, handedOverBy: action.actor } });

    case 'INTERRUPT_MISSION':
      if (!order || !assignment || !sameMission || assignment.interrupted) return state;
      return replace({ ...order, assignment: { ...assignment, interrupted: true } });

    case 'SYNC_MISSION': {
      if (!order || !assignment || !sameMission || assignment.interrupted || assignment.robotId !== action.robotId ||
          action.phase === 'QUEUED') return state;
      const phase = order.phase === 'CANCELLED' ? 'CANCELLED' : action.phase;
      const parked = action.atDesk && (action.phase === 'DONE' || action.phase === 'AT_DESK');
      const collected = Boolean(order.collected || action.collected);
      if (!parked && phase === order.phase && action.phase === assignment.phase &&
          action.progress === assignment.progress && action.binOpen === assignment.binOpen &&
          collected === Boolean(order.collected) &&
          (!action.position || JSON.stringify(action.position) === JSON.stringify(assignment.position)) &&
          (!action.scene || JSON.stringify(action.scene) === JSON.stringify(assignment.scene))) return state;
      return replace({
        ...order, phase, eta: phase === 'EN_ROUTE' || phase === 'COLLECTING' ? order.eta : '—',
        loaded: order.loaded || phase === 'EN_ROUTE', collected,
        assignment: parked ? undefined : { ...assignment, phase: action.phase, progress: action.progress, binOpen: action.binOpen,
          position: action.position ?? assignment.position, scene: action.scene ?? assignment.scene },
      });
    }

    case 'RECOVER_ORDER': {
      if (!order || !needsRecovery(order)) return state;
      const phase = orderPhase(order.phase);
      const delivered = order.collected || phase === 'DONE' || phase === 'RETURNING' || phase === 'PARKING' ||
        (action.delivered && phase === 'ARRIVED');
      return replace({
        ...order, phase: phase === 'CANCELLED' ? phase : delivered ? 'DONE' : 'QUEUED',
        eta: '—', assignment: undefined, loaded: order.loaded || order.assignment?.loadConfirmed,
      });
    }

    case 'CANCEL_ORDER': {
      if (order?.serviceTask || order?.serviceParent && order.loaded) return state;
      if (!order || order.collected || !['QUEUED', 'COLLECTING', 'EN_ROUTE', 'ARRIVED'].includes(orderPhase(order.phase))) return state;
      const inventory = order.stockReserved && !order.loaded && !assignment?.loadConfirmed
        ? moveOrderStock(inventoryFor(state), order.id, action.at ?? order.createdAt, order.items, 'return')
        : state.inventory;
      const updated = { ...replace({ ...order, phase: 'CANCELLED', eta: '—' }), ...(inventory && { inventory }) };
      const billing = voidUnpaidCharge(state.billing, order.id);
      return billing === state.billing ? updated : { ...updated, billing };
    }

    case 'CHANGE_ROOM': {
      const room = action.room;
      if (!order || assignment || orderPhase(order.phase) !== 'QUEUED' ||
          (!validRoom(room) && !Object.hasOwn(state.billing?.stays ?? {}, room))) return state;
      return replace({ ...order, room, eta: '—' });
    }

    case 'ADD_ESCALATION':
      return { ...state, escalations: [...state.escalations, action.escalation] };

    case 'SET_SERVICE_ACCESS': {
      const index = state.escalations.findIndex(({ id }) => id === action.id);
      if (index < 0) return state;
      return storeReducer(state, { type: 'UPDATE_ESCALATION', index, changes: { access: action.access, claimedBy: undefined } });
    }

    case 'UPDATE_ESCALATION':
      return {
        ...state,
        escalations: state.escalations.map((escalation, index) =>
          index === action.index ? { ...escalation, ...action.changes } : escalation,
        ),
      };

    case 'RESET_DEMO':
      return restoreOrders(createDemoState());
  }
}
