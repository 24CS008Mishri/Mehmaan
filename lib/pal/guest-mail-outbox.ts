import { randomUUID } from 'node:crypto';
import { stayCharges, type Charge, type PaymentAttempt, type Stay } from '../billing';
import type { StoreState } from '../operations';
import type { RecordState } from './database';
import { revokeStayAccess } from '../intelligence/memory/lifecycle';
import { queueCleaning } from '../hotel/lifecycle';

export type GuestBill = { stay: Omit<Stay, 'guestEmail'>; charges: Charge[]; payments: PaymentAttempt[] };
export type WelcomeDetails = { code: string; link: string; inviteHash: string; expiresAt: number };
type EmailStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'cancelled';
type JobFields = { id: string; stayId: string; room: string; to: string; createdAt: number; status: EmailStatus;
  attempts: number; nextAttemptAt: number; lease?: { id: string; expiresAt: number }; failure?: string };
export type GuestEmailJob = JobFields & ({ kind: 'welcome'; welcome?: WelcomeDetails } | { kind: 'checkout'; bill?: GuestBill });
export type GuestEmailStatus = Pick<GuestEmailJob, 'id' | 'kind' | 'room' | 'to' | 'status' | 'failure' | 'createdAt'>;

function baseJob(stay: Stay, to: string, now: number): JobFields {
  return { id: randomUUID(), stayId: stay.id, room: stay.room, to, createdAt: now, status: 'queued', attempts: 0, nextAttemptAt: now };
}

function save(doc: RecordState, job: GuestEmailJob) {
  (doc.guestEmails ??= {})[job.id] = job;
  doc.revision++;
}

export function retireWelcomeEmails(doc: RecordState, stayId: string) {
  for (const job of Object.values(doc.guestEmails ?? {})) {
    if (job.kind === 'welcome' && job.stayId === stayId && job.welcome) {
      save(doc, { ...job, status: 'cancelled', welcome: undefined, lease: undefined, failure: undefined });
    }
  }
}

export function queueWelcomeEmail(doc: RecordState, stay: Stay, details: WelcomeDetails, now: number) {
  retireWelcomeEmails(doc, stay.id);
  if (stay.guestEmail) save(doc, { ...baseJob(stay, stay.guestEmail, now), kind: 'welcome', welcome: details });
}

export function commitStayChanges(doc: RecordState, next: StoreState) {
  const previousStays = doc.state.billing?.stays;
  doc.state = next;
  doc.revision++;
  const billing = next.billing;
  if (!billing || billing.stays === previousStays) return;
  for (const stay of Object.values(billing.stays)) {
    const prior = previousStays?.[stay.room];
    if (!stay.checkedOutAt || prior?.id !== stay.id || prior.checkedOutAt) continue;
    revokeStayAccess(doc, stay.id);
    queueCleaning(doc, stay.room, stay.id, Date.parse(stay.checkedOutAt));
    retireWelcomeEmails(doc, stay.id);
    const { guestEmail, ...billStay } = stay;
    if (!guestEmail) continue;
    const bill: GuestBill = {
      stay: billStay,
      charges: stayCharges(billing, stay.id).filter(({ status }) => status === 'room' || status === 'paid'),
      payments: Object.values(billing.attempts).filter(({ stayId, status }) => stayId === stay.id && status === 'paid')
        .map((payment) => ({ ...payment, confirmedBy: undefined })),
    };
    save(doc, { ...baseJob(stay, guestEmail, Date.now()), kind: 'checkout', bill });
  }
}

export function guestEmailStatuses(doc: RecordState): GuestEmailStatus[] {
  return Object.values(doc.guestEmails ?? {}).sort((a, b) => b.createdAt - a.createdAt).slice(0, 30)
    .map(({ id, kind, room, to, status, failure, createdAt }) => ({ id, kind, room, to, status, failure, createdAt }));
}

function welcomeStillValid(doc: RecordState, job: GuestEmailJob, now: number) {
  if (job.kind !== 'welcome') return true;
  return Boolean(job.welcome && job.welcome.expiresAt > now && doc.invites?.[job.welcome.inviteHash]?.stayId === job.stayId);
}

export function retryGuestEmail(doc: RecordState, id: string, now: number) {
  const job = doc.guestEmails?.[id];
  if (job?.status !== 'failed' || !welcomeStillValid(doc, job, now)) return false;
  save(doc, { ...job, status: 'queued', attempts: 0, nextAttemptAt: now, failure: undefined });
  return true;
}

function due(job: GuestEmailJob, now: number) {
  return job.status === 'queued' && job.nextAttemptAt <= now || job.status === 'sending' && (job.lease?.expiresAt ?? 0) <= now;
}

export function guestMailDue(doc: RecordState, now = Date.now()) {
  return Object.values(doc.guestEmails ?? {}).some((job) => due(job, now));
}

export function claimGuestEmail(doc: RecordState, now = Date.now()) {
  for (const job of Object.values(doc.guestEmails ?? {})) {
    if (!due(job, now)) continue;
    if (job.kind === 'welcome' && !welcomeStillValid(doc, job, now)) {
      save(doc, { ...job, welcome: undefined, status: 'cancelled', lease: undefined });
      continue;
    }
    const claimed: GuestEmailJob = { ...job, status: 'sending', attempts: job.attempts + 1,
      lease: { id: randomUUID(), expiresAt: now + 60_000 } };
    save(doc, claimed);
    return claimed;
  }
}

export function finishGuestEmail(doc: RecordState, claim: GuestEmailJob, failure?: { message: string; retryable: boolean }) {
  const current = doc.guestEmails?.[claim.id];
  if (current?.status !== 'sending' || current.lease?.id !== claim.lease?.id) return;
  if (!failure) {
    const sent = { ...current, status: 'sent' as const, lease: undefined, failure: undefined };
    save(doc, sent.kind === 'welcome' ? { ...sent, welcome: undefined } : { ...sent, bill: undefined });
  } else {
    const status = failure.retryable && current.attempts < 3 ? 'queued' : 'failed';
    save(doc, { ...current, status, failure: failure.message, lease: undefined,
      nextAttemptAt: Date.now() + current.attempts * 30_000 });
  }
}
