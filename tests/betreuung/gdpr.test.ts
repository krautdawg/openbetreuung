import { mkdtemp, readdir, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { audit } from '../../src/server/audit.ts';
import { ART15_CASE } from '../../src/server/betreuung/art15.ts';
import { guardianshipTables } from '../../src/server/betreuung/purge.ts';
import { config } from '../../src/server/config.ts';
import { sweepFiles } from '../../src/server/files/store.ts';
import { replayErasures } from '../../src/server/gdpr/service.ts';
import { client, reset, setupOrganization, testApp, userWithRole } from '../helpers.ts';
import { addReceipt, filePaper, workedYear, YEAR_1, type Worked } from './fixtures.ts';

config.filesDir = await mkdtemp(join(tmpdir(), 'ob-gdpr-'));
const ctx = await testApp();
const db = ctx.db;
afterAll(() => ctx.close());

let admin: ReturnType<typeof client>;
let cookie: string;
let org: string;
let w: Worked;
beforeEach(async () => {
  await reset(db);
  cookie = (await setupOrganization(ctx.app)).cookie;
  admin = client(ctx.app, { cookie });
  org = (await db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id;
  w = await workedYear(db, org);
  await audit(db, org, null, { action: 'entry.created', entityType: 'ledger_entry', entityId: w.entries.shoes, guardianshipId: w.g.id, diff: { purpose: [null, 'Schuhe für Helga'] } });
  await audit(db, org, null, { action: 'guardianship.updated', entityType: 'guardianship', entityId: w.g.id, guardianshipId: w.g.id, diff: { courtName: [null, 'Amtsgericht Musterstadt'] } });
});
const count = async (table: string) => (await sql<{ n: number }>`select count(*)::int as n from ${sql.table(table)}`.execute(db)).rows[0]!.n;
const remove = () => admin.post(`/guardianships/${w.g.id}/delete`, { confirmName: 'Helga Brinkmann' });
async function art15() {
  const res = await ctx.app.inject({ url: `/api/v1/persons/${w.g.personId}/export`, headers: { cookie } });
  expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
  const z = res.rawPayload;
  const n = z.readUInt16LE(26);
  return { z, json: JSON.parse(inflateRawSync(z.subarray(30 + n, 30 + n + z.readUInt32LE(18))).toString()) };
}
const close = () => db.updateTable('guardianship').set({ status: 'closed', end_reason: 'death', end_on: '2026-12-01' }).where('id', '=', w.g.id).execute();

describe('erasure of a guardianship', () => {
  it('is refused while a guardianship with a finished paper is not closed, and names it', async () => {
    // Nothing finished yet: a case entered by mistake may go at once.
    expect((await admin.get(`/guardianships/${w.g.id}/deletion-check`)).body.blockers).toEqual([]);
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    const r = await remove();
    expect(r.status).toBe(409);
    expect(r.body.blockers).toEqual(['Betreuung ist nicht abgeschlossen (Aktenzeichen 12 XVII 345/25).']);
    expect(await count('ledger_entry')).toBeGreaterThan(30);
  });

  it('never goes through the person: the case is deleted with its own route, by a guardian, by name', async () => {
    const url = `/persons/${w.g.personId}`;
    const staff = client(ctx.app, { cookie: await userWithRole(ctx.app, cookie, 'Mithilfe', 'mithilfe@example.org') });
    await staff.put(`${url}/legal-hold`, { reason: 'Rechtsstreit' });
    expect((await staff.put(`${url}/legal-hold`, { reason: null })).status).toBe(403);
    expect((await admin.put(`${url}/legal-hold`, { reason: null })).status).toBe(200);
    for (const api of [staff, admin]) expect(await api.post(`${url}/anonymise`, {})).toMatchObject({ status: 409, body: { blockers: [expect.stringContaining('Lösche die Betreuung')] } });
    expect(await count('guardianship')).toBe(1);
    // Nor does the person's page tell the file number to someone who reads persons only.
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    expect(JSON.stringify((await staff.get(`${url}/privacy`)).body)).not.toContain('XVII');
  });

  it('empties the audit values of rows that were deleted long before', async () => {
    const base = `/guardianships/${w.g.id}`;
    const made = async (path: string, body: object) => { const r = await admin.post(`${base}/${path}`, body); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body.id as string; };
    const gone = {
      accounts: await made('accounts', { kind: 'savings', label: 'Geheimes Sparbuch', openingCents: 100 }),
      assets: await made('assets', { kind: 'other', label: 'Geheimer Schmuck', value: { valuedOn: '2026-05-01', valueCents: 1, basis: 'estimate' } }),
      'regular-items': await made('regular-items', { direction: 'income', category: 'pension', label: 'Geheime Rente', amountCents: 1, intervalMonths: 1, validFrom: '2026-05-01' }),
      contacts: await made('contacts', { happenedOn: '2026-05-01', kind: 'visit', note: 'Geheim' }),
      receipts: (await addReceipt(db, w.g, 'Geheime Quittung')).id,
    };
    for (const [path, id] of Object.entries(gone)) expect((await admin.del(`${base}/${path}/${id}`)).status, path).toBe(204);
    const task = (await admin.post('/tasks', { title: 'Geheimes klären', personId: w.g.personId })).body.id;
    expect((await admin.del(`/tasks/${task}`)).status).toBe(204);
    const log = async () => JSON.stringify(await db.selectFrom('audit_event').selectAll().execute());
    expect(await log()).toContain('Geheime Quittung');
    // Art. 15 hands them out as long as they are there.
    expect((await art15()).json.Protokoll.map((e: { Aktion: string }) => e.Aktion)).toEqual(expect.arrayContaining(['asset.deleted', 'task.deleted']));
    expect((await remove()).status).toBe(204);
    expect(await log()).not.toMatch(/Geheim|Schuhe|Musterstadt/);
  });

  it('takes every row, the audit values and the bytes, and does so again after a restore', async () => {
    await addReceipt(db, w.g, 'Schuhe Quittung', [w.entries.shoes]);
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    await close();
    const r = await remove();
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    for (const { t } of await guardianshipTables(db)) expect((await sql<{ n: number }>`select count(*)::int as n from ${sql.table(t)} where guardianship_id is not null`.execute(db)).rows[0]!.n, t).toBe(0);
    expect(await count('guardianship')).toBe(0);
    const events = await db.selectFrom('audit_event').select(['action', 'diff']).where('entity_id', 'in', [w.g.id, w.entries.shoes]).execute();
    expect(events).toHaveLength(3);
    expect(events.every((e) => e.diff === null)).toBe(true);

    // The bytes go with the sweep, once they are older than an hour.
    const blobs = async () => (await readdir(config.filesDir, { recursive: true })).filter((f) => /[0-9a-f]{64}$/.test(f));
    const before = await blobs();
    expect(before.length).toBeGreaterThan(0);
    const old = new Date(Date.now() - 2 * 3_600_000);
    for (const f of before) await utimes(join(config.filesDir, f), old, old);
    await sweepFiles(db);
    expect(await blobs()).toEqual([]);

    // An older backup comes back: person and guardianship are there again, until the server starts.
    await db.updateTable('person').set({ last_name: 'Brinkmann', anonymised_at: null }).where('id', '=', w.g.personId).execute();
    await db.insertInto('guardianship').values({ organization_id: org, person_id: w.g.personId, status: 'closed', effective_on: YEAR_1.from, books_from: YEAR_1.from, relationship: 'none', includes_assets: true, end_reason: 'death', end_on: '2026-12-01' }).execute();
    expect(await replayErasures(db, { warn: () => undefined })).toBe(1);
    expect(await count('guardianship')).toBe(0);
  });
});

describe('Art. 15', () => {
  it('covers every table of a guardianship', async () => {
    const tables = (await guardianshipTables(db)).map((r) => r.t).filter((t) => t !== 'file');
    expect(tables.sort()).toEqual(ART15_CASE.map((c) => c.table).sort());
  });

  it('hands out the case with its files and audit entries', async () => {
    await addReceipt(db, w.g, 'Schuhe Quittung', [w.entries.shoes]);
    const { z, json } = await art15();
    expect(json.Betreuungen).toHaveLength(1);
    expect(json.Buchungen).toHaveLength(35);
    expect(json.Konten).toHaveLength(3);
    expect(json.Protokoll.map((e: { Aktion: string }) => e.Aktion)).toEqual(['entry.created', 'guardianship.updated']);
    expect(z.includes(Buffer.from('dateien/Schuhe Quittung.pdf'))).toBe(true);
    expect(JSON.stringify(json)).not.toContain('created_by');
  });
});
