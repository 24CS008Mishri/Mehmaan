import { z } from 'zod';

export const itemId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/u);
export const locale = z.enum(['en-IN', 'hi-IN', 'gu-IN', 'hi-IN-x-hinglish']);
const id = z.uuid();
export const memoryRow = z.object({
  id, type: z.string(), key: z.string(), content: z.record(z.string(), z.unknown()),
  evidence: z.record(z.string(), z.unknown()), source: z.string(), consent_basis: z.string(),
  review_status: z.string(), version: z.number(), created_at: z.string(), updated_at: z.string(),
  expires_at: z.string(), last_retrieved_at: z.string().nullable(), retrieval_reason: z.string().nullable(),
  related_event: id.nullable(),
});
export const memoryList = z.object({ memories: z.array(memoryRow).max(80), enabled: z.boolean(), sandbox: z.boolean() });
export type MemoryRow = z.infer<typeof memoryRow>;
export type MemoryList = z.infer<typeof memoryList>;
export const preference = z.discriminatedUnion('key', [
  z.object({ key: z.literal('item'), value: itemId }),
  z.object({ key: z.literal('language'), value: locale }),
]);
const canonical = { item: itemId, quantity: z.number().int().min(1).max(99) };
export const guestMemoryCommand = z.union([
  z.object({ op: z.literal('consent'), enabled: z.boolean() }).strict(),
  z.object({ op: z.literal('preference'), key: z.literal('item'), value: itemId }).strict(),
  z.object({ op: z.literal('preference'), key: z.literal('language'), value: locale }).strict(),
  z.object({ op: z.literal('delete'), id }).strict(),
  z.object({ op: z.literal('delivered'), id }).strict(),
  z.object({ op: z.literal('feedback'), id, value: itemId, disposition: z.enum(['accepted', 'rejected']) }).strict(),
  z.object({ op: z.literal('teach'), id, disposition: z.enum(['misunderstood', 'amended']), ...canonical }).strict(),
]);
export const teachingCommand = z.union([
  z.object({ op: z.literal('preview'), text: z.string().trim().min(2).max(160), locale }).strict(),
  z.object({ op: z.literal('teach'), id, disposition: z.enum(['misunderstood', 'amended', 'confirmed']), ...canonical }).strict(),
  z.object({ op: z.literal('delete'), id }).strict(),
  z.object({ op: z.literal('preference'), key: z.literal('item'), value: itemId }).strict(),
]);
export const prediction = z.object({
  id: id.optional(), version: z.number().int().positive().optional(), model_id: id.optional(),
  schema: z.literal(1), prediction: z.union([z.string(), z.number()]), fallback: z.string().optional(),
  uncalibrated_score: z.number().nullable().optional(),
});
