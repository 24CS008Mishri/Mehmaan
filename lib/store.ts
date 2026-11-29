'use client';

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  type Dispatch,
  type ReactNode,
} from 'react';
import { rooms } from '../workflows/guest-data/property-guide';

export interface Order {
  id: string;
  room: string;
  items: string[];
  total: number;
  phase: string;
  eta: string;
  createdAt: string;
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
  stock: Stock;
}

export type StoreAction =
  | { type: 'ADD_ORDER'; order: Order }
  | { type: 'PLACE_ORDER'; order: Order; remainingStock: Stock }
  | { type: 'UPDATE_ORDER'; id: string; changes: Partial<Omit<Order, 'id'>> }
  | { type: 'ADD_ESCALATION'; escalation: Escalation }
  | { type: 'UPDATE_ESCALATION'; index: number; changes: Partial<Escalation> }
  | { type: 'SET_STOCK'; itemId: string; quantity: number }
  | { type: 'RESET_DEMO' };

interface StoreContextValue {
  state: StoreState;
  dispatch: Dispatch<StoreAction>;
  hydrated: boolean;
  storageIssue?: StorageIssue;
}

type StorageIssue = 'unavailable' | 'recovered';

interface ProviderState {
  data: StoreState;
  hydrated: boolean;
  storageIssue?: StorageIssue;
}

type ProviderAction = StoreAction |
  { type: 'HYDRATE'; data: StoreState; storageIssue?: StorageIssue } |
  { type: 'STORAGE_UNAVAILABLE' };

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
    typeof value.createdAt === 'string'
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
    Object.values(value.stock).every(isQuantity)
  );
}

function loadState(): Pick<ProviderState, 'data' | 'storageIssue'> {
  let stored: string | null;
  let legacyStored: string | null = null;
  try {
    stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) legacyStored = window.localStorage.getItem(LEGACY_STORAGE_KEY);
  } catch {
    return { data: createDemoState(), storageIssue: 'unavailable' };
  }
  try {
    if (stored) {
      const data: unknown = JSON.parse(stored);
      if (isStoreState(data)) return { data };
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
        return { data: { ...createDemoState(), orders, escalations } };
      }
    }
  } catch {
    return { data: createDemoState(), storageIssue: 'recovered' };
  }
  return { data: createDemoState(), storageIssue: stored || legacyStored ? 'recovered' : undefined };
}

export function storeReducer(state: StoreState, action: StoreAction): StoreState {
  switch (action.type) {
    case 'ADD_ORDER':
      if (state.orders.some((order) => order.id === action.order.id)) return state;
      return { ...state, orders: [...state.orders, action.order] };

    case 'PLACE_ORDER':
      if (state.orders.some((order) => order.id === action.order.id)) return state;
      return {
        ...state,
        orders: [...state.orders, action.order],
        stock: { ...state.stock, ...action.remainingStock },
      };

    case 'UPDATE_ORDER':
      return {
        ...state,
        orders: state.orders.map((order) =>
          order.id === action.id ? { ...order, ...action.changes } : order,
        ),
      };

    case 'ADD_ESCALATION':
      return { ...state, escalations: [...state.escalations, action.escalation] };

    case 'UPDATE_ESCALATION':
      return {
        ...state,
        escalations: state.escalations.map((escalation, index) =>
          index === action.index ? { ...escalation, ...action.changes } : escalation,
        ),
      };

    case 'SET_STOCK':
      if (!action.itemId.trim() || !isQuantity(action.quantity)) return state;
      return { ...state, stock: { ...state.stock, [action.itemId]: action.quantity } };

    case 'RESET_DEMO':
      return createDemoState();
  }
}

function providerReducer(state: ProviderState, action: ProviderAction): ProviderState {
  if (action.type === 'HYDRATE') {
    return state.hydrated ? state : { data: action.data, hydrated: true, storageIssue: action.storageIssue };
  }
  if (action.type === 'STORAGE_UNAVAILABLE') {
    return state.storageIssue === 'unavailable' ? state : { ...state, storageIssue: 'unavailable' };
  }
  return { ...state, data: storeReducer(state.data, action) };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [{ data, hydrated, storageIssue }, dispatchInternal] = useReducer(
    providerReducer,
    undefined,
    (): ProviderState => ({ data: createDemoState(), hydrated: false }),
  );

  useEffect(() => {
    dispatchInternal({ type: 'HYDRATE', ...loadState() });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      dispatchInternal({ type: 'STORAGE_UNAVAILABLE' });
    }
  }, [data, hydrated]);

  const dispatch = useCallback<Dispatch<StoreAction>>((action) => {
    if (action.type === 'RESET_DEMO') {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        dispatchInternal({ type: 'STORAGE_UNAVAILABLE' });
      }
    }
    dispatchInternal(action);
  }, [dispatchInternal]);

  return createElement(StoreContext.Provider, { value: { state: data, dispatch, hydrated, storageIssue } }, children);
}

export function useStore(): StoreContextValue {
  const context = useContext(StoreContext);
  if (context === null) {
    throw new Error('useStore must be used within a StoreProvider.');
  }
  return context;
}
