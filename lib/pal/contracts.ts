import type { Assignment, StoreState } from '../operations';
import type { ReplyLocale, VoiceLocale } from '../voice/languages';
import type { WorkerRequest } from '../worker-requests';
import type { GuestEmailStatus } from './guest-mail-outbox';
import type { PlanStep } from '../agents/plan';

export type AssistantActor = { id: string; role: 'guest' | 'staff'; room?: string; stayId?: string };
export type Actor = AssistantActor | { id: string; role: 'worker'; workerId: string };
export const assistantName = (role?: Actor['role']) => role === 'worker' ? 'Worker Assistant' : role === 'staff' ? 'MAYA' : 'VAANI';
export type GuestPaymentMethod = 'online' | 'room' | 'cash';
export type Turn = {
  turnId: string; locale: ReplyLocale; inputLocale?: VoiceLocale;
  transcript?: string; alternativeTranscript?: string; confirm?: string; cancel?: boolean; recap?: boolean; welcome?: true;
  voiceConfidence?: number;
  voiceMode?: 'automatic' | 'manual';
  confirmationTarget?: string | null;
  newConversation?: true;
  payment?: { orderId: string; method: GuestPaymentMethod };
  paymentComplete?: string;
};
export type ActionReceipt = { reference: string; title: string; detail: string; tab: string; itemId?: string };
export type ActionSummary = { title: string; fields: { label: string; value: string }[] };
export type TurnResult = {
  spoken: string; status: 'reply' | 'missing' | 'pending' | 'completed' | 'cancelled' | 'failed';
  speechLocale?: Turn['locale'];
  englishSpeech?: string;
  detail?: string;
  actionSummary?: ActionSummary;
  actionPreviews?: ActionSummary[];
  paymentChoice?: { orderId: string; amountPaise: number; cash?: true };
  onlinePayment?: { orderId: string; attemptId: string };
  endConversation?: true;
  repeated?: true;
  pending?: { id: string; description: string }; missing?: string;
  planSteps?: PlanStep[];
  memory?: { correction?: true; review?: string; recommendation?: {
    id: string; options: { id: string; name: string }[]; reason?: string;
  } };
  receipts: ActionReceipt[]; link?: { tab: string; label: string; room?: string; reference?: string };
};
export type View = { state: StoreState; revision: number; actor: Actor; live: boolean; localDemo: boolean; last?: TurnResult; guestLocale?: Turn['locale'];
  guestMemory?: true;
  department?: import('../service-departments').Department;
  serviceAnalytics?: ReturnType<typeof import('./service-orchestration').serviceSummary>;
  serviceWorkers?: ReturnType<typeof import('./service-orchestration').serviceWorkers>;
  workerRequests?: WorkerRequest[]; fleet?: RobotStatus[]; guestEmails?: GuestEmailStatus[]; emailConfigured?: boolean; roomOperations?: RoomOperationsView };
export type LiveStage = 'app-authorization' | 'tavus-pal-lookup' | 'tavus-session-creation' | 'browser-join' | 'room-cleanup';
export type LiveDiagnostic = { stage: LiveStage; status?: number; message: string };
export type LiveRoom = { url: string; meetingToken: string; expiresAt: number };
const liveStages: Record<LiveStage, string> = {
  'app-authorization': 'App authorization', 'tavus-pal-lookup': 'Tavus PAL lookup',
  'tavus-session-creation': 'Tavus session creation', 'browser-join': 'Browser join', 'room-cleanup': 'Room cleanup',
};
export const liveDiagnosticText = ({ stage, status, message }: LiveDiagnostic) =>
  `${liveStages[stage]}${status ? ` (HTTP ${status})` : ''}. ${message}`;
export type RobotStatus = { id: string; name: string; available: boolean; unavailableReason?: string; label: string; room?: string; progress?: number; battery?: number; scene?: Assignment['scene']; motion?: 'waiting-for-path' | 'stationary' | 'unverified' };
export const noStore = { 'Cache-Control': 'no-store' };
import type { RoomOperationsView } from '../intelligence/operations';
