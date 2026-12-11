import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Pool } from 'pg';
import { applicationDatabase, sqlitePath } from '../database-config';
import { coreEnabled, verifiedCoreDatabase } from '../intelligence/config';
import { appendCommittedEvents, snapshotPal } from '../intelligence/events';
import { appendRequiredClosures } from '../intelligence/memory/lifecycle';
import { hotelAccess } from './hotel-mode';
import { reconcileService } from './service-orchestration';
import { reconcileWorkforce } from './workforce';
import { createDemoState, restoreOrders, type StoreAction, type StoreState } from '../operations';
import type { CreationQuestion, StockPlan } from '../voice/inventory-command';
import type { ActionReceipt, ActionSummary, Actor, Turn, TurnResult } from './contracts';
import type { GuestEmailJob } from './guest-mail-outbox';
import type { CheckoutInquiry } from './guest-information';
import type { DraftOrderLine } from './guest-order';
import type { GuestBudget, GuestOffer } from './guest-recommendations';
import type { OrderCondition } from './guest-dietary';
import type { FoodAllergen } from '../food-facts';
import type { GuestLifecycleFocus } from './guest-order-lifecycle';
import type { PaymentOptions } from './guest-payment';
import type { MayaInventoryDraft } from './maya-inventory';
import type { CashChoice, WastageDraft } from './maya-operations';
import type { HotelLifecycle } from '../hotel/lifecycle';
import type { AlertReview, DemandSignals } from '../intelligence/operations';
import type { AgentContext } from '../agents/context';
import type { CleaningPlan } from '../agents/worker';
import type { PlanStep } from '../agents/plan';
import type { ServiceDraft } from './guest-service';
import type { OrderPaymentPreference } from './guest-language';

export type Pending = {
  requireExplicitApproval?: true;
  id: string; description: string; actions: StoreAction[]; receipts: ActionReceipt[]; success: string;
  fingerprint?: string; expiresAt: number; clarification?: CreationQuestion; intent?: string; cashSnapshot?: string[]; blocked?: string;
  createdAt?: number;
  budget?: GuestBudget;
  recommendation?: { exposureId: string; item: string };
  orderPaymentPreference?: OrderPaymentPreference;
  orderCondition?: OrderCondition;
  guestOrderVersions?: Record<string, string>;
  mayaInventorySummary?: ActionSummary;
  mayaCashVersion?: string;
};
export type Conversation = {
  guestLocale?: Turn['locale'];
  workforceChoice?: { ids: string[]; status: 'Completed' | 'In progress'; expiresAt: number };
  agentContext?: AgentContext;
  cleaningPlan?: CleaningPlan;
  planConfirmation?: { id: string; steps: PlanStep[]; order?: string };
  pending?: Pending; question?: CreationQuestion; askedAt?: number; last?: TurnResult; receipts: ActionReceipt[];
  lastQuote?: TurnResult;
  orderConfirmations?: Record<string, string>;
  paymentOrderId?: string; lastOrderPaymentId?: string; greeted?: boolean; offeredHelp?: boolean;
  checkoutInquiry?: CheckoutInquiry;
  paymentOptions?: PaymentOptions;
  mayaInventoryDraft?: MayaInventoryDraft;
  mayaStockChoice?: { ids: string[]; plan: StockPlan; expiresAt: number };
  mayaWastage?: WastageDraft;
  mayaCashChoice?: CashChoice;
  workerPackingChoice?: { ids: string[]; expiresAt: number; discrepancy: boolean; transcript: string };
  dispatchDraft?: { room?: string; robot?: number; orderId?: string; choices?: string[]; expiresAt: number };
  queueFocus?: { room?: string; choices: string[]; expiresAt: number };
  orderChoice?: { ids: string[]; quantity: number; expiresAt: number; draft?: DraftOrderLine[]; index?: number; condition?: OrderCondition;
    paymentPreference?: OrderPaymentPreference };
  guestOffer?: GuestOffer & { expiresAt: number; paymentPreference?: OrderPaymentPreference };
  partialOrder?: { lines: DraftOrderLine[]; unresolved: import('./guest-order').UnresolvedOrderLine[]; expiresAt: number };
  allergyContext?: { allergens: FoodAllergen[]; expiresAt: number };
  guestOrderFocus?: GuestLifecycleFocus;
  serviceDraft?: ServiceDraft & { expiresAt: number };
  lastConfirmed?: { id: string; result: TurnResult }; turns: Record<string, TurnResult>;
};
export type PalSession = { id: string; expiresAt: number; echoed: string[]; welcomeTurnId?: string };
export type Session = { actor: Actor; expiresAt: number; conversation: Conversation; localDemo?: true; live?: PalSession; liveStarting?: number; lastStart?: number;
  memoryContext?: string;
  writes: Record<string, boolean>; workerCredential?: string };
export type RecordState = {
  state: StoreState; revision: number; sessions: Record<string, Session>; rates: Record<string, { attempts: number; until: number }>;
  invites?: Record<string, { room: string; stayId: string; expiresAt: number }>;
  guestEmails?: Record<string, GuestEmailJob>;
  workforce?: import('../workforce').Workforce;
  hotel?: HotelLifecycle;
  operationReviews?: Record<string, AlertReview[]>;
  observedDemand?: Record<string, { item: string; day: string; allocated: number; revision: number }>;
  demandSignals?: DemandSignals;
};
type Work<T> = (record: RecordState) => T;
function transact<T>(doc: RecordState, work: Work<T>, write: boolean) {
  if (!write || !hotelAccess()) return work(doc);
  if (process.env.PAL_SERVICE_ORCHESTRATION === '1' && !doc.state.serviceEnabled)
    doc.state = { ...doc.state, serviceEnabled: true };
  reconcileService(doc);
  reconcileWorkforce(doc);
  const result = work(doc);
  reconcileService(doc);
  reconcileWorkforce(doc);
  return result;
}
const demoScope = new AsyncLocalStorage<{ key: string; create: boolean }>();
export const demoKey = () => demoScope.getStore()?.key;
export const inDemo = <T>(key: string, work: () => T, create = false) => demoScope.run({ key, create }, work);

const initial = (): RecordState => ({ state: restoreOrders(createDemoState()), revision: 0, sessions: {}, rates: {} });
const initialHotel = (): RecordState => ({
  state: { orders: [], escalations: [], stock: {}, billing: {
    stays: {},
    charges: {}, attempts: {},
  } },
  revision: 0, sessions: {}, rates: {},
});
let sqlite: { path: string; db: DatabaseSync } | undefined;
let remote: { connection: string; pool: Pool; initialized: Promise<void> } | undefined;

export async function closeDatabase() {
  const pool = remote?.pool;
  remote = undefined;
  sqlite?.db.close();
  sqlite = undefined;
  await pool?.end();
}

function postgresPool(connection: string) {
  if (remote?.connection === connection) return remote;
  const previous = remote?.pool;
  const pool = new Pool({ connectionString: connection, max: 4, connectionTimeoutMillis: 5000 });
  pool.on('error', () => console.error('PAL PostgreSQL lost an idle connection.'));
  const initialized = (async () => {
    const client = await pool.connect();
    try {
      if (process.env.PAL_PREINITIALIZED === '1') {
        const { rowCount } = await client.query('SELECT id FROM public.mehmaan_pal_state WHERE id IN (1,2)');
        if (rowCount !== 2) throw new Error('Initialize PAL state before running with restricted credentials.');
        await client.query('SELECT id FROM public.mehmaan_demo LIMIT 0');
        return;
      }
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(711632832)');
      await client.query('CREATE TABLE IF NOT EXISTS mehmaan_pal_state (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)');
      await client.query('INSERT INTO mehmaan_pal_state VALUES (1, $1) ON CONFLICT DO NOTHING', [JSON.stringify(initial())]);
      await client.query('INSERT INTO mehmaan_pal_state VALUES (2, $1) ON CONFLICT DO NOTHING', [JSON.stringify(initialHotel())]);
      await client.query('CREATE TABLE IF NOT EXISTS mehmaan_demo (id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  })();
  remote = { connection, pool, initialized };
  void initialized.catch(() => {
    if (remote?.pool === pool) {
      remote = undefined;
      void pool.end().catch(() => {});
    }
  });
  if (previous) void previous.end().catch(() => {});
  return remote;
}

export function fileDatabase() {
  if (process.env.VERCEL) throw new Error('PAL_DATABASE_URL is required for serverless deployment.');
  const path = sqlitePath(process.env);
  if (sqlite?.path === path) return sqlite.db;
  sqlite?.db.close();
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS pal_state (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)');
  db.prepare('INSERT OR IGNORE INTO pal_state(id, payload) VALUES (1, ?)').run(JSON.stringify(initial()));
  db.prepare('INSERT OR IGNORE INTO pal_state(id, payload) VALUES (2, ?)').run(JSON.stringify(initialHotel()));
  db.exec('CREATE TABLE IF NOT EXISTS mehmaan_demo (id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
  sqlite = { path, db };
  return db;
}

async function postgres<T>(connection: string, work: Work<T>, write: boolean) {
  const { pool, initialized } = postgresPool(connection);
  await initialized;
  const scope = demoScope.getStore();
  const stateId = hotelAccess() ? 2 : 1;
  const query = scope ? 'SELECT payload FROM mehmaan_demo WHERE id=$1' : 'SELECT payload FROM mehmaan_pal_state WHERE id=$1';
  const key = scope?.key ?? stateId;
  if (!write && !scope?.create) {
    const { rows: [row] } = await pool.query(query, [key]);
    return work(row ? JSON.parse(row.payload) : initial());
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (scope?.create) await client.query('INSERT INTO mehmaan_demo VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [scope.key, JSON.stringify(initial())]);
    const result = await client.query(query + (write ? ' FOR UPDATE' : ''), [key]);
    const row = result.rows[0];
    const doc: RecordState = row ? JSON.parse(row.payload) : initial();
    const observing = write && row && (scope || hotelAccess()) && coreEnabled();
    if (observing && !verifiedCoreDatabase(connection)) throw new Error('CORE development database does not match.');
    const observation = observing ? snapshotPal(doc) : undefined;
    const priorHotel = write && row && !scope && hotelAccess() && !observation ? doc.state : undefined;
    const returned = transact(doc, work, write);
    if (write && row) {
      await client.query(scope ? 'UPDATE mehmaan_demo SET payload=$1 WHERE id=$2' : 'UPDATE mehmaan_pal_state SET payload=$1 WHERE id=$2',
        [JSON.stringify(doc), key]);
      if (observation) await appendCommittedEvents(client, observation, doc, scope?.key);
      else if (priorHotel) await appendRequiredClosures(client, priorHotel, doc.state, randomUUID());
    }
    await client.query('COMMIT');
    return returned;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

export async function withDatabase<T>(work: Work<T>, write = true): Promise<T> {
  const adapter = applicationDatabase(process.env);
  if (adapter.kind === 'postgres') return postgres(adapter.connection, work, write);
  const db = fileDatabase();
  if (write) db.exec('BEGIN IMMEDIATE');
  try {
    const scope = demoScope.getStore();
    if (scope?.create) db.prepare('INSERT OR IGNORE INTO mehmaan_demo VALUES (?, ?)').run(scope.key, JSON.stringify(initial()));
    const stateId = hotelAccess() ? 2 : 1;
    const row = scope ? db.prepare('SELECT payload FROM mehmaan_demo WHERE id=?').get(scope.key) :
      db.prepare('SELECT payload FROM pal_state WHERE id=?').get(stateId);
    const doc: RecordState = row ? JSON.parse(String(row.payload)) : initial();
    const result = transact(doc, work, write);
    if (write) {
      if (row) {
        if (scope) db.prepare('UPDATE mehmaan_demo SET payload=? WHERE id=?').run(JSON.stringify(doc), scope.key);
        else db.prepare('UPDATE pal_state SET payload=? WHERE id=?').run(JSON.stringify(doc), stateId);
      }
      db.exec('COMMIT');
    }
    return result;
  } catch (err) {
    if (write) db.exec('ROLLBACK');
    throw err;
  }
}
