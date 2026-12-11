import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import nextEnv from '@next/env';
import pg from 'pg';
import { verifyDevelopmentTarget } from '../lib/database-config.ts';

const layout = JSON.parse(readFileSync(new URL('../config/hotel/mehmaan-layout.json', import.meta.url)));
const canonical = new Set(layout.floors.flatMap(floor => floor.rooms));
const [host, sqlitePath = '.mehmaan/pal.sqlite'] = process.argv.slice(2);

function audit(records) {
  const result = { documents: records.length, activeLegacy: {}, historicalLegacy: {}, invalid: 0,
    duplicateActiveIdentities: 0, legacyMissions: 0, availableCanonical: canonical.size };
  const occupied = new Set();
  for (const { payload } of records) {
    const { state = {} } = JSON.parse(payload);
    const active = new Set();
    const count = (room, bucket) => {
      if (typeof room !== 'string' || !/^\d{1,6}$/.test(room)) { result.invalid++; return; }
      if (!canonical.has(room)) bucket[room] = (bucket[room] ?? 0) + 1;
    };
    for (const [key, stay] of Object.entries(state.billing?.stays ?? {})) {
      if (key !== stay.room) result.invalid++;
      count(stay.room, stay.checkedOutAt ? result.historicalLegacy : result.activeLegacy);
      if (!stay.checkedOutAt) {
        if (canonical.has(stay.room)) occupied.add(stay.room);
        if (active.has(stay.id)) result.duplicateActiveIdentities++;
        active.add(stay.id);
      }
    }
    for (const stay of Object.values(state.billing?.archivedStays ?? {})) count(stay.room, result.historicalLegacy);
    for (const item of [...(state.orders ?? []), ...(state.escalations ?? []), ...Object.values(state.billing?.attempts ?? {})]) {
      if (item.room) count(item.room, result.historicalLegacy);
      if ((item.assignment || item.ros) && !canonical.has(item.room)) result.legacyMissions++;
    }
  }
  result.availableCanonical -= occupied.size;
  return result;
}

if (existsSync(sqlitePath)) {
  const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const tables = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    const read = (table, where = '') => tables.has(table) ? sqlite.prepare('SELECT payload FROM ' + table + where).all() : [];
    console.log(JSON.stringify({ sqliteHotel: audit(read('pal_state', ' WHERE id=2')),
      sqliteLegacyDemo: audit(read('pal_state', ' WHERE id=1')), sqliteBrowserDemos: audit(read('mehmaan_demo')) }, null, 2));
  } finally { sqlite.close(); }
}

if (host && host !== '--local-only') {
  nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
  const { direct } = verifyDevelopmentTarget(process.env, host);
  const client = new pg.Client({
    host: direct.hostname, user: decodeURIComponent(direct.username), password: decodeURIComponent(direct.password),
    database: 'neondb', ssl: { rejectUnauthorized: true, servername: direct.hostname }, connectionTimeoutMillis: 8000,
  });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout='8s'");
    const hotel = await client.query('SELECT payload FROM public.mehmaan_pal_state WHERE id=2');
    const legacy = await client.query('SELECT payload FROM public.mehmaan_pal_state WHERE id=1');
    const demos = await client.query('SELECT payload FROM public.mehmaan_demo');
    console.log(JSON.stringify({ neonHotel: audit(hotel.rows), neonLegacyDemo: audit(legacy.rows), neonBrowserDemos: audit(demos.rows) }, null, 2));
  } catch (error) {
    console.error('Neon read-only audit failed (' + (error.code ?? error.name) + ').');
    process.exitCode = 1;
  } finally { await client.end(); }
}
