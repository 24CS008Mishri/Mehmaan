import { rooms } from '../../workflows/guest-data/property-guide';
import { menu } from '../../workflows/guest-data/room-service-menu';
import type { ParsedRequest } from './parse';

const intents = [
  'order', 'cancel', 'change_room', 'status', 'hotel_info', 'complaint',
  'staff_delivered', 'staff_pending', 'staff_stock', 'unknown',
] as const satisfies readonly ParsedRequest['intent'][];
const languages = ['english', 'hindi', 'hinglish', 'gujarati', 'unknown'] as const;
const urgencies = ['normal', 'high'] as const;
const roomValues = ['', ...rooms];
const ids = menu.map(({ id }) => id);
const fields = ['intent', 'room', 'items', 'urgency', 'language', 'confidence'];

export const requestSchema = {
  type: 'object', additionalProperties: false, required: fields,
  properties: {
    intent: { type: 'string', enum: intents },
    room: { type: 'string', enum: roomValues },
    items: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['id', 'qty'],
        properties: { id: { type: 'string', enum: ids }, qty: { type: 'integer', minimum: 1, maximum: 99 } },
      },
    },
    urgency: { type: 'string', enum: urgencies },
    language: { type: 'string', enum: languages },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isParsedRequest(value: unknown): value is ParsedRequest {
  if (!record(value) || Object.keys(value).length !== fields.length || !fields.every((field) => Object.hasOwn(value, field))) return false;
  const { intent, room, items, urgency, language, confidence } = value;
  if (!intents.some((item) => item === intent) || !roomValues.some((item) => item === room) ||
      !urgencies.some((item) => item === urgency) || !languages.some((item) => item === language) ||
      typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1 ||
      !Array.isArray(items) || items.length > ids.length ||
      (intent === 'order' && !items.length) || (intent === 'unknown' && items.length > 0)) return false;
  const seen = new Set<string>();
  return items.every((item: unknown) => {
    if (!record(item) || Object.keys(item).length !== 2 || typeof item.id !== 'string' || !ids.includes(item.id) ||
        seen.has(item.id) || typeof item.qty !== 'number' || !Number.isSafeInteger(item.qty) || item.qty < 1 || item.qty > 99) return false;
    seen.add(item.id);
    return true;
  });
}
