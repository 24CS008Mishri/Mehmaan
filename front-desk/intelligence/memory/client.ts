import type { MemoryList } from '../../../lib/intelligence/memory/contracts';

export type CatalogOption = { id: string; name: string };
export type MemoryView = MemoryList & { catalog: CatalogOption[] };

export async function memoryRequest<T>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    cache: 'no-store', signal,
    ...(data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'Memory is unavailable.');
  return result;
}
