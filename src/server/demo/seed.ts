import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { buildApp } from '../app.ts';
import type { Db } from '../db.ts';
import { addDays, todayIn } from '../../shared/dates.ts';
import { MIGRATIONS_TABLE } from '../migrate.ts';
import { createStaffUser } from '../seedAccounts.ts';
import { helga, werner, type Call } from './cases.ts';
import { DEMO_LOGIN, DEMO_SEED_KEY, DEMO_STAFF_LOGIN } from './login.ts';

export { DEMO_LOGIN };

const ORG = 'Betreuungen Albrecht';

/** Empties every table (demo instances only). Audit rows are append-only, so triggers are bypassed for this one statement. */
export async function wipe(db: Db) {
  const tables = await sql<{ t: string }>`select tablename as t from pg_tables where schemaname = 'public' and tablename <> ${MIGRATIONS_TABLE}`.execute(db);
  await db.transaction().execute(async (tx) => {
    await sql`set local session_replication_role = replica`.execute(tx);
    await sql.raw(`truncate ${tables.rows.map((r) => `"${r.t}"`).join(', ')} cascade`).execute(tx);
  });
}

/**
 * Seeds the demo organisation through the public API, so every record passes the same rules as manual entry: one
 * guardian with two guardianships (cases.ts), all days relative to today. Refuses when the instance holds a real organisation.
 */
export async function seedDemo(db: Db, opts: { reset?: boolean } = {}) {
  const org = await db.selectFrom('organization').select(['id', 'is_demo']).executeTakeFirst();
  if (org && !org.is_demo) throw new Error('Diese Instanz enthält echte Daten. Die Demo wird hier nicht geladen.');
  if (org && !opts.reset) throw new Error('Die Demo ist schon geladen. Zum Zurücksetzen: --reset');
  if (org) await wipe(db);

  const app = await buildApp(db, { serveWeb: false, authRateLimit: 1_000_000, demoSeed: true });
  await app.ready();
  try {
    // The key marks the organisation as demo inside the setup transaction; in demo mode nobody else may run setup.
    const setup = await app.inject({ method: 'POST', url: '/api/v1/setup', headers: { 'x-demo-seed': DEMO_SEED_KEY }, payload: { organizationName: ORG, name: 'Miriam Albrecht', ...DEMO_LOGIN } });
    if (setup.statusCode !== 201 && setup.statusCode !== 200) throw new Error(`Setup fehlgeschlagen: ${setup.body}`);
    const cookie = String(setup.headers['set-cookie']).split(';')[0]!;
    const call: Call = async (method, url, payload = {}, fileName) => {
      const headers = { cookie, ...(method === 'POST' && { 'idempotency-key': randomUUID() }), ...(method === 'PATCH' && { 'if-match': '*' }), ...(fileName && { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(fileName) }) };
      const r = await app.inject({ method, url: `/api/v1${url}`, headers, ...(method !== 'GET' && { payload }) });
      if (r.statusCode >= 400) throw new Error(`${method} ${url}: ${r.statusCode} ${r.body}`);
      return r.body ? r.json() : null;
    };
    const today = todayIn('Europe/Berlin');
    await call('PATCH', '/organization', { street: 'Lindenallee 12', postalCode: '12345', city: 'Musterstadt', email: 'miriam.albrecht@openbetreuung.example', mailFromName: ORG });
    await call('PATCH', '/betreuung-settings', { agentsEnabled: true });
    const guardianships = [await helga(call, today), await werner(call, today)];
    await call('POST', '/tasks', { title: 'Hausnotruf für Helga vergleichen', dueOn: addDays(today, 10) });
    // The second public account: a relative who helps, without the rights of the guardian.
    const organizationId = (await db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id;
    await db.transaction().execute((tx) => createStaffUser(tx, organizationId, { ...DEMO_STAFF_LOGIN, name: 'Jonas Albrecht' }));
    return { guardianships };
  } finally {
    await app.close();
  }
}
