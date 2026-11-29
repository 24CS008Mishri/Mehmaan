'use client';

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { catalogId, robotRoster, roomEta, validRoom } from './order-details';
import { rooms } from '../workflows/guest-data/property-guide';
import type { Phase } from '../workflows/robotics/delivery-controller';
import {
  addOrderCharge, applyBilling, chargeForOrder, currentStay, voidUnpaidCharge,
  type BillLine, type Billing, type BillingAction,
} from './billing';
import { inventoryFor, isWhole, lineTotal, moveOrderStock, orderLines, sameLines, updateInventory, type Inventory, type InventoryAction } from './inventory';

export interface Assignment {
  id: string;
  robotId: string;
  phase: Phase;
  progress: number;
  binOpen?: boolean;
  loadConfirmed?: boolean;
  interrupted?: boolean;
}

export interface Order {
  id: string;
  room: string;
  items: string[];
  total: number;
  phase: string;
  eta: string;
  createdAt: string;
  assignment?: Assignment;
  stockReserved?: boolean;
  loaded?: boolean;
  collected?: boolean;
  stayId?: string;
  stayRoom?: string;
  lines?: BillLine[];
}

export interface Escalation {
  originalText: string;
  englishTranslation: string;
  room: string;
  urgency: string;
  status: string;
  createdAt: string;
}

export type Stock = Record<string, number>;

export interface StoreState {
  orders: Order[];
  escalations: Escalation[];
  stock: Stock; // Legacy saved counts used only when migrating.
  inventory?: Inventory;
  billing?: Billing;
}

export type StoreAction =
  | { type: 'PLACE_ORDER'; order: Order; expectedLines?: BillLine[] }
  | { type: 'INVENTORY'; action: InventoryAction }
  | { type: 'BILLING'; action: BillingAction }
  | { type: 'ASSIGN_ORDER'; id: string; robotId: string; missionId: string }
  | { type: 'CONFIRM_LOAD' | 'RELEASE_ORDER' | 'INTERRUPT_MISSION'; id: string; missionId: string }
  | { type: 'SYNC_MISSION'; id: string; missionId: string; robotId: string; phase: Phase; progress: number; atDesk: boolean; binOpen: boolean; collected?: boolean }
  | { type: 'RECOVER_ORDER'; id: string; delivered?: boolean }
  | { type: 'CANCEL_ORDER'; id: string; at?: string }
  | { type: 'CHANGE_ROOM'; id: string; room: string }
  | { type: 'ADD_ESCALATION'; escalation: Escalation }
  | { type: 'UPDATE_ESCALATION'; index: number; changes: Partial<Escalation> }
  | { type: 'RESET_DEMO' };

interface StoreContextValue {
  state: StoreState;
  dispatch: (action: StoreAction) => boolean;
  getState: () => StoreState;
  hydrated: boolean;
  storageIssue?: StorageIssue;
}

type StorageIssue = 'unavailable' | 'recovered';

interface ProviderState {
  data: StoreState;
  hydrated: boolean;
  storageIssue?: StorageIssue;
}

const STORAGE_KEY = 'mehmaan.store.v1';
const LEGACY_STORAGE_KEY = 'mehmaan.front-desk.v1';

export const StoreContext = createContext<StoreContextValue | null>(null);

function createDemoState(): StoreState {
  return {
    orders: [
      {
        id: 'demo-order-1',
        room: '1002',
        items: ['Chai', 'Water bottle'],
        total: 45,
        phase: 'Queued',
        eta: '8 min',
        createdAt: '2026-01-01T04:30:00.000Z',
      },
      {
        id: 'demo-order-2',
        room: '2013',
        items: ['Paneer sandwich'],
        total: 110,
        phase: 'En route',
        eta: '3 min',
        createdAt: '2026-01-01T04:25:00.000Z',
      },
      {
        id: 'demo-order-3',
        room: '3014',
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
        room: '3005',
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isOrder(value: unknown): value is Order {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.room === 'string' &&
    Array.isArray(value.items) &&
    value.items.every((item: unknown) => typeof item === 'string') &&
    typeof value.total === 'number' &&
    Number.isFinite(value.total) &&
    value.total >= 0 &&
    typeof value.phase === 'string' &&
    typeof value.eta === 'string' &&
    typeof value.createdAt === 'string' &&
    (value.stockReserved === undefined || typeof value.stockReserved === 'boolean') &&
    (value.loaded === undefined || typeof value.loaded === 'boolean') &&
    (value.collected === undefined || typeof value.collected === 'boolean') &&
    (value.stayId === undefined || typeof value.stayId === 'string') &&
    (value.stayRoom === undefined || typeof value.stayRoom === 'string') &&
    (value.assignment === undefined || (
      isRecord(value.assignment) &&
      typeof value.assignment.id === 'string' &&
      typeof value.assignment.robotId === 'string' &&
      typeof value.assignment.phase === 'string' &&
      typeof value.assignment.progress === 'number'
    ))
  );
}

function isEscalation(value: unknown): value is Escalation {
  return (
    isRecord(value) &&
    typeof value.originalText === 'string' &&
    typeof value.englishTranslation === 'string' &&
    typeof value.room === 'string' &&
    typeof value.urgency === 'string' &&
    typeof value.status === 'string' &&
    typeof value.createdAt === 'string'
  );
}

function isStoreState(value: unknown): value is StoreState {
  return (
    isRecord(value) &&
    Array.isArray(value.orders) &&
    value.orders.every(isOrder) &&
    Array.isArray(value.escalations) &&
    value.escalations.every(isEscalation) &&
    isRecord(value.stock) &&
    Object.values(value.stock).every(isQuantity) &&
    (value.inventory === undefined || (isRecord(value.inventory) && isRecord(value.inventory.items) && Array.isArray(value.inventory.activity))) &&
    (value.billing === undefined || (isRecord(value.billing) && isRecord(value.billing.stays) &&
      isRecord(value.billing.charges) && isRecord(value.billing.attempts) &&
      (value.billing.archivedStays === undefined || isRecord(value.billing.archivedStays))))
  );
}

export function orderPhase(phase: string) {
  const key = phase.toUpperCase().replaceAll(' ', '_');
  return key === 'DELIVERED' ? 'DONE' : key === 'RECALLED' || key === 'AT_DESK' ? 'CANCELLED' : key;
}

export function needsRecovery(order: Order) {
  return order.assignment ? Boolean(order.assignment.interrupted) :
    ['COLLECTING', 'EN_ROUTE', 'ARRIVED', 'RETURNING', 'PARKING'].includes(orderPhase(order.phase));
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

function loadState(): Pick<ProviderState, 'data' | 'storageIssue'> {
  let stored: string | null;
  let legacyStored: string | null = null;
  try {
    stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) legacyStored = window.localStorage.getItem(LEGACY_STORAGE_KEY);
  } catch {
    return { data: restoreOrders(createDemoState()), storageIssue: 'unavailable' };
  }
  try {
    if (stored) {
      const data: unknown = JSON.parse(stored);
      if (isStoreState(data)) return { data: restoreOrders(data) };
    } else if (legacyStored) {
      const legacy: unknown = JSON.parse(legacyStored);
      if (isRecord(legacy) && Array.isArray(legacy.deliveries) && Array.isArray(legacy.escalations)) {
        const createdAt = new Date().toISOString();
        const orders = legacy.deliveries.filter(isRecord).flatMap((row): Order[] => {
          if (typeof row.id !== 'string' || typeof row.phase !== 'string' || !Array.isArray(row.items)) return [];
          const room = rooms.find((value) => value === row.room);
          if (!room) return [];
          const items = row.items.filter((item): item is string => typeof item === 'string').map((item) =>
            item === 'water' ? 'water-bottle' : item === 'blanket' ? 'extra-blanket' : item,
          );
          return [{ id: row.id, room, items, phase: row.phase, total: 0, eta: '—', createdAt }];
        });
        const escalations = legacy.escalations.filter(isRecord).flatMap((row): Escalation[] => {
          if (typeof row.text !== 'string') return [];
          return [{
            originalText: row.text, englishTranslation: '', room: rooms.find((room) => room === row.room) ?? '',
            urgency: 'normal', status: row.resolved ? 'Resolved' : 'Open', createdAt,
          }];
        });
        return { data: restoreOrders({ ...createDemoState(), orders, escalations }) };
      }
    }
  } catch {
    return { data: restoreOrders(createDemoState()), storageIssue: 'recovered' };
  }
  return { data: restoreOrders(createDemoState()), storageIssue: stored || legacyStored ? 'recovered' : undefined };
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
      if (!validRoom(action.order.room) || !action.order.items.length) return state;
      const stay = currentStay(state.billing, action.order.room);
      if (stay.checkedOutAt || (action.order.stayId && action.order.stayId !== stay.id)) return state;
      const inventory = inventoryFor(state);
      const lines = orderLines(inventory, action.order.items);
      if (!lines || (action.expectedLines && !sameLines(lines, action.expectedLines))) return state;
      const total = lineTotal(lines);
      if (!isWhole(total)) return state;
      const waiting = {
        ...action.order, phase: 'QUEUED', eta: '—', stayId: stay.id, stayRoom: stay.room,
        total: total / 100, lines,
        assignment: undefined, stockReserved: true, loaded: false, collected: false,
      };
      const billing = addOrderCharge(state.billing, waiting, lines);
      return {
        ...state, inventory: moveOrderStock(inventory, waiting.id, waiting.createdAt, waiting.items, 'order'),
        orders: [...state.orders, waiting], ...(billing && { billing }),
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
      if (!order || orderPhase(order.phase) !== 'QUEUED' || assignment || !action.missionId ||
          chargeForOrder(state.billing, order.id)?.status === 'choice' ||
          !robotRoster.some(({ id }) => id === action.robotId) ||
          state.orders.some(({ assignment }) => assignment?.robotId === action.robotId || assignment?.id === action.missionId)) return state;
      const room = validRoom(order.room);
      if (!room) return state;
      return replace({
        ...order, phase: 'COLLECTING', eta: roomEta(room),
        assignment: { id: action.missionId, robotId: action.robotId, phase: 'COLLECTING', progress: 0 },
      });
    }

    case 'CONFIRM_LOAD':
    case 'RELEASE_ORDER':
      if (!order || !assignment || !sameMission || assignment.interrupted || order.phase !== 'COLLECTING') return state;
      if (action.type === 'CONFIRM_LOAD' && (assignment.loadConfirmed || !assignment.binOpen)) return state;
      return action.type === 'CONFIRM_LOAD'
        ? replace({ ...order, assignment: { ...assignment, loadConfirmed: true } })
        : replace({ ...order, phase: 'QUEUED', eta: '—', assignment: undefined });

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
          collected === Boolean(order.collected)) return state;
      return replace({
        ...order, phase, eta: phase === 'EN_ROUTE' || phase === 'COLLECTING' ? order.eta : '—',
        loaded: order.loaded || phase === 'EN_ROUTE', collected,
        assignment: parked ? undefined : { ...assignment, phase: action.phase, progress: action.progress, binOpen: action.binOpen },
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
      if (!order || order.collected || !['QUEUED', 'COLLECTING', 'EN_ROUTE', 'ARRIVED'].includes(orderPhase(order.phase))) return state;
      const inventory = order.stockReserved && !order.loaded && !assignment?.loadConfirmed
        ? moveOrderStock(inventoryFor(state), order.id, action.at ?? order.createdAt, order.items, 'return')
        : state.inventory;
      const updated = { ...replace({ ...order, phase: 'CANCELLED', eta: '—' }), ...(inventory && { inventory }) };
      const billing = voidUnpaidCharge(state.billing, order.id);
      return billing === state.billing ? updated : { ...updated, billing };
    }

    case 'CHANGE_ROOM': {
      const room = validRoom(action.room);
      if (!order || !room || !['QUEUED', 'COLLECTING', 'EN_ROUTE'].includes(orderPhase(order.phase))) return state;
      return replace({ ...order, room, eta: assignment ? roomEta(room) : '—' });
    }

    case 'ADD_ESCALATION':
      return { ...state, escalations: [...state.escalations, action.escalation] };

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

function persist(data: StoreState, reset = false) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    if (reset) window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

function usePersistentStore(): StoreContextValue {
  const [state, setState] = useState<ProviderState>(() => ({ data: restoreOrders(createDemoState()), hydrated: false }));
  const current = useRef(state);

  useEffect(() => {
    if (current.current.hydrated) return;
    const { data, storageIssue } = loadState();
    current.current = { data, hydrated: true, storageIssue: persist(data) ? storageIssue : 'unavailable' };
    setState(current.current);
  }, []);

  const getState = useCallback(() => current.current.data, []);
  const dispatch = useCallback((action: StoreAction) => {
    const previous = current.current;
    if (!previous.hydrated) return false;
    const data = storeReducer(previous.data, action);
    if (data === previous.data) return false;
    const stored = persist(data, action.type === 'RESET_DEMO');
    current.current = { ...previous, data, storageIssue: stored ? previous.storageIssue : 'unavailable' };
    setState(current.current);
    return true;
  }, []);

  return { state: state.data, dispatch, getState, hydrated: state.hydrated, storageIssue: state.storageIssue };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  return createElement(StoreContext.Provider, { value: usePersistentStore() }, children);
}

export function useStore(): StoreContextValue {
  const context = useContext(StoreContext);
  if (context === null) {
    throw new Error('useStore must be used within a StoreProvider.');
  }
  return context;
}
