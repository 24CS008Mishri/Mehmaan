import { z } from 'zod';
import { delayReasons, dutyStatuses, issueCategories, priorities } from '../workforce';

import { notificationLocales } from '../voice/notification-languages';

const id = z.string().min(1).max(450);
const text = z.string().trim().min(1).max(1500);
const title = text.max(180);
const department = z.enum(['FNB', 'HOUSEKEEPING']);
const dates = z.iso.datetime().nullable().optional();
const fields = { title, description: text.nullable().optional(), priority: z.enum(priorities),
  dueAt: dates, remindAt: dates, subtasks: z.array(title).max(20).optional() };
export const workforceCommand = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create'), ...fields, worker: id.optional(), department: department.optional(), reference: id.optional() }),
  z.object({ kind: z.literal('edit'), id, version: z.string(), ...fields }),
  z.object({ kind: z.literal('status'), id, version: z.string(), status: z.enum(dutyStatuses) }),
  z.object({ kind: z.literal('note'), id, version: z.string(), text }),
  z.object({ kind: z.literal('subtask'), id, version: z.string(), index: z.number().int().min(0).max(19), done: z.boolean() }),
  z.object({ kind: z.literal('shift'), action: z.enum(['start', 'break', 'resume', 'end', 'review']), note: text.optional() }),
  z.object({ kind: z.literal('notice'), action: z.enum(['read', 'read-all', 'delivered', 'ack', 'archive', 'lease', 'announced', 'release']),
    ids: z.array(id).max(100), client: id.optional() }),
  z.object({ kind: z.literal('preferences'), enabled: z.boolean().optional(), muted: z.boolean().optional(), routine: z.boolean().optional(),
    rate: z.number().min(0.5).max(2).optional(), volume: z.number().min(0).max(1).optional(),
    language: z.enum(notificationLocales).optional(), translatedText: z.boolean().optional(), voice: z.string().max(500).optional() }),
  z.object({ kind: z.literal('message'), worker: id.optional(), department: department.optional(), text,
    priority: z.enum(priorities), acknowledgement: z.boolean(), language: z.enum(notificationLocales).optional() }),
  z.object({ kind: z.literal('template'), id: id.optional(), title, department, description: text.optional(),
    priority: z.enum(priorities), enabled: z.boolean(), days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    dueTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u).optional(), subtasks: z.array(title).max(20) }),
  z.object({ kind: z.literal('issue'), text, category: z.enum(issueCategories), priority: z.enum(priorities) }),
  z.object({ kind: z.literal('review'), target: z.enum(['issue', 'handover', 'escalation']), id, resolve: z.boolean().optional() }),
  z.object({ kind: z.literal('delay'), id, reason: z.enum(delayReasons) }),
]);
export type WorkforceCommand = z.infer<typeof workforceCommand>;
export const workforceWrite = z.object({ requestId: z.uuid(), action: workforceCommand });
const date = z.iso.date();
export const workforceRange = z.object({ from: date, to: date, page: z.coerce.number().int().min(0).max(10_000).default(0) })
  .refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) <= 366 * 86_400_000);
