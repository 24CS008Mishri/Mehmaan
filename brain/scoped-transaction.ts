import type { Pool, PoolClient } from 'pg';

export type CoreScope = { kind: 'hotel' | 'demo'; id: string };

// Internal primitive. The application wrapper derives scope from PAL authorization.
export async function withScopedCoreTransaction<T>(
  pool: Pick<Pool, 'connect'>,
  scope: CoreScope,
  work: (client: PoolClient) => Promise<T>,
) {
  if (!['hotel', 'demo'].includes(scope.kind) || !scope.id.trim() || scope.id.length > 200) {
    throw new Error('Invalid CORE scope.');
  }
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('mehmaan.scope_kind',$1,true), set_config('mehmaan.scope_id',$2,true)",
      [scope.kind, scope.id]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}
