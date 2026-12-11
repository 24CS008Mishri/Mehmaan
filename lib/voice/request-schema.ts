import { rooms } from '../../workflows/guest-data/property-guide';
import { defaultCatalog, type CatalogName } from '../inventory';
import type { ParsedRequest } from './parse';

const intents = [
  'order', 'availability', 'cancel', 'change_room', 'status', 'hotel_info', 'complaint',
  'staff_delivered', 'staff_pending', 'staff_stock', 'unknown',
] as const satisfies readonly ParsedRequest['intent'][];
const languages = ['english', 'hindi', 'hinglish', 'gujarati', 'unknown'] as const;
const urgencies = ['normal', 'high'] as const;
const fields = ['intent', 'room', 'items', 'urgency', 'language', 'confidence'];

export const requestSchema = (catalog: readonly CatalogName[] = defaultCatalog, availableRooms: readonly string[] = rooms) => ({
  type: 'object', additionalProperties: false, required: fields,
  properties: {
    intent: { type: 'string', enum: intents },
    room: { type: 'string', enum: ['', ...availableRooms] },
    items: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['id', 'qty'],
        properties: { id: { type: 'string', enum: catalog.map(({ id }) => id) }, qty: { type: 'integer', minimum: 1, maximum: 99 } },
      },
    },
    urgency: { type: 'string', enum: urgencies },
    language: { type: 'string', enum: languages },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
});

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isParsedRequest(value: unknown, catalog: readonly CatalogName[] = defaultCatalog, availableRooms: readonly string[] = rooms): value is ParsedRequest {
  if (!record(value) || Object.keys(value).length !== fields.length || !fields.every((field) => Object.hasOwn(value, field))) return false;
  const { intent, room, items, urgency, language, confidence } = value;
  const ids = new Set(catalog.map(({ id }) => id));
  if (!intents.some((item) => item === intent) || (room !== '' && !availableRooms.some((item) => item === room)) ||
      !urgencies.some((item) => item === urgency) || !languages.some((item) => item === language) ||
      typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1 ||
      !Array.isArray(items) || items.length > ids.size ||
      (intent === 'order' && !items.length) || (intent === 'unknown' && items.length > 0)) return false;
  const seen = new Set<string>();
  return items.every((item: unknown) => {
    if (!record(item) || Object.keys(item).length !== 2 || typeof item.id !== 'string' || !ids.has(item.id) ||
        seen.has(item.id) || typeof item.qty !== 'number' || !Number.isSafeInteger(item.qty) || item.qty < 1 || item.qty > 99) return false;
    seen.add(item.id);
    return true;
  });
}

export function readCatalog(value: unknown): CatalogName[] | undefined {
  if (!Array.isArray(value) || value.length > 200) return;
  const names: CatalogName[] = [];
  const seen = new Set<string>();
  const short = (value: unknown): value is string => typeof value === 'string' && value.length <= 80;
  for (const row of value) {
    if (!record(row) || typeof row.id !== 'string' || !/^[a-z0-9-]{1,80}$/u.test(row.id) || seen.has(row.id) ||
        !short(row.englishName) || !row.englishName.trim() || (row.hindiName !== undefined && !short(row.hindiName)) ||
        (row.unit !== undefined && !short(row.unit)) || !Array.isArray(row.aliases) ||
        row.aliases.length > 30 || !row.aliases.every(short)) return;
    seen.add(row.id);
    names.push({ id: row.id, englishName: row.englishName, hindiName: row.hindiName, unit: row.unit, aliases: row.aliases });
  }
  return names;
}
