import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { guardianshipTables } from '../../../src/server/betreuung/purge.ts';
import { config } from '../../../src/server/config.ts';
import { replayErasures } from '../../../src/server/gdpr/service.ts';
import { processJobs } from '../../../src/server/jobs/worker.ts';
import { reset, testApp } from '../../helpers.ts';
import { addFile, addGuardianship, addReceipt, betreuungOrg, correctPaper, filePaper, finalisePaper, workedYear, YEAR_1, type Worked } from '../fixtures.ts';

config.filesDir = await mkdtemp(join(tmpdir(), 'ob-export-'));
const ctx = await testApp();
const db = ctx.db;
afterAll(() => ctx.close());

let o: Awaited<ReturnType<typeof betreuungOrg>>;
let w: Worked;
beforeEach(async () => {
  await reset(db);
  o = await betreuungOrg(ctx);
  w = await workedYear(db, o.organizationId);
});
const me = () => o.as('owner');
const base = () => `/guardianships/${w.g.id}`;
const problem = (name: string) => expect.stringMatching(new RegExp(`/${name}$`));
const staleFactor = () => db.updateTable('session').set({ mfa_at: new Date(Date.now() - 3_600_000) }).execute();
const close = () => db.updateTable('guardianship').set({ status: 'closed', end_reason: 'death', end_on: '2026-12-01' }).where('id', '=', w.g.id).execute();
const events = async (action: string) => (await db.selectFrom('audit_event').select('id').where('action', '=', action).execute()).length;

/** Every entry of a ZIP, read from its central directory. */
function unzip(z: Buffer) {
  const end = z.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const out: Record<string, Buffer> = {};
  for (let at = z.readUInt32LE(end + 16), n = z.readUInt16LE(end + 10); n > 0; n--) {
    const [size, nameLength, local] = [z.readUInt32LE(at + 20), z.readUInt16LE(at + 28), z.readUInt32LE(at + 42)];
    const start = local + 30 + z.readUInt16LE(local + 26) + z.readUInt16LE(local + 28);
    out[z.subarray(at + 46, at + 46 + nameLength).toString()] = inflateRawSync(z.subarray(start, start + size));
    at += 46 + nameLength;
  }
  return out;
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
async function exported() {
  const started = await me().post(`${base()}/export`);
  expect([started.status, started.body.kind, started.body.resultPath]).toEqual([202, 'guardianship_export', `/b/${w.g.id}/daten`]);
  await processJobs(db);
  const job = (await me().get(`/jobs/${started.body.id}`)).body;
  expect(job, JSON.stringify(job)).toMatchObject({ status: 'done' });
  return job.resultFileId as string;
}
const download = (fileId: string, role: 'owner' | 'staff' | 'reader' = 'owner') => ctx.app.inject({ url: `/api/v1${base()}/export/${fileId}`, headers: { cookie: o.cookies[role] } });

describe('export of one guardianship', () => {
  it('holds every file with its hash, every version of every paper and all bookings', async () => {
    await addReceipt(db, w.g, 'Schuhe/Quittung', [w.entries.shoes]);
    await addReceipt(db, w.g, 'Schuhe/Quittung');
    await addFile(db, w.g, 'import', 'umsaetze.csv', Buffer.from('Buchungstag;Betrag'));
    const first = await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    const second = await correctPaper(db, w.g, first);
    await db.updateTable('ledger_entry').set({ status: 'voided', void_reason: 'Zahlendreher', voided_at: new Date() }).where('id', '=', w.entries.shoes).execute();
    await finalisePaper(db, w.g, second);

    const res = await download(await exported());
    expect([res.statusCode, res.headers['content-disposition']]).toEqual([200, expect.stringMatching(/^attachment; filename\*=UTF-8''OpenBetreuung-Betreuung-\d{4}-\d\d-\d\d\.zip$/)]);
    const z = unzip(res.rawPayload);
    const data = JSON.parse(z['daten.json']!.toString());

    const files = await db.selectFrom('file').select(['name', 'sha256']).where('guardianship_id', '=', w.g.id).where('purpose', '<>', 'export').execute();
    expect(files.length).toBeGreaterThanOrEqual(5);
    expect(data.Dateien.map((f: { 'SHA-256': string }) => f['SHA-256']).sort()).toEqual(files.map((f) => f.sha256).sort());
    for (const f of data.Dateien as { Pfad: string; 'SHA-256': string }[]) expect(sha(z[f.Pfad]!), f.Pfad).toBe(f['SHA-256']);

    expect(Object.keys(z)).toEqual(expect.arrayContaining(['LIESMICH.txt', 'daten.json', 'papiere/2026-10-31 Rechnungslegung, Fassung 1.pdf', 'papiere/2026-10-31 Rechnungslegung, Fassung 2.pdf', 'belege/Schuhe_Quittung.pdf', 'belege/Schuhe_Quittung (2).pdf', 'bankdateien/umsaetze.csv', 'konten/1 Girokonto.xlsx']));
    expect(data['Papiere für das Gericht'].map((p: { version: number }) => p.version)).toEqual([1, 2]);
    expect(data.Stammdaten[0].Nachname).toBe('Brinkmann');

    const { n } = await db.selectFrom('ledger_entry').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
    expect(data.Buchungen).toHaveLength(Number(n));
    const sheets = Object.entries(z).filter(([name]) => name.startsWith('konten/')).map(([, b]) => unzip(b)['xl/worksheets/sheet1.xml']!.toString());
    expect(sheets.reduce((sum, s) => sum + (s.match(/<row /g)?.length ?? 0) - 1, 0)).toBe(Number(n));
    expect(sheets.join('')).toContain('Zahlendreher');
    expect(z['LIESMICH.txt']!.toString()).toContain('2 fertige Papiere');
    for (const word of ['gerichtsfest', 'rechtssicher', 'amtlich']) expect(z['LIESMICH.txt']!.toString()).not.toContain(word);
  });

  it('works for a closed guardianship, one at a time, and is audited at every download', async () => {
    await close();
    await me().post(`${base()}/export`);
    expect((await me().post(`${base()}/export`)).status).toBe(409);
    await processJobs(db);
    const { fileId } = (await me().get(`${base()}/deletion-check`)).body.lastExport;
    expect((await me().get(`${base()}/export/${fileId}?check=true`)).body).toEqual({ ready: true });
    expect(await events('export.guardianship_downloaded')).toBe(0);
    await download(fileId);
    await download(fileId);
    expect([await events('export.guardianship'), await events('export.guardianship_downloaded')]).toEqual([1, 2]);
    // It is no document of the case: the general file routes do not know it.
    expect((await me().get(`/files/${fileId}`)).status).toBe(404);
  });

  it('needs the right, a fresh second factor and an export younger than eight days', async () => {
    const fileId = await exported();
    for (const role of ['staff', 'reader'] as const) {
      expect((await o.as(role).post(`${base()}/export`)).status, role).toBe(403);
      expect((await download(fileId, role)).statusCode, role).toBe(403);
    }
    await db.updateTable('file').set({ created_at: new Date(Date.now() - 8 * 86_400_000) }).where('id', '=', fileId).execute();
    expect((await download(fileId)).statusCode).toBe(404);
    expect((await me().get(`${base()}/deletion-check`)).body.lastExport).toBeNull();
    await staleFactor();
    for (const r of [await me().post(`${base()}/export`), await me().get(`${base()}/export/${fileId}`), await me().post(`${base()}/delete`, { confirmName: 'x' })]) expect([r.status, r.body.type]).toEqual([403, problem('step-up-required')]);
  });

  it('writes the note and the headings in the language of the person who asks', async () => {
    await db.updateTable('app_user').set({ ui_language: 'en' }).where('id', '=', o.users.owner).execute();
    const z = unzip((await download(await exported())).rawPayload);
    expect(z['LIESMICH.txt']!.toString()).toContain('Export of a guardianship');
    expect(unzip(z['konten/1 Girokonto.xlsx']!)['xl/worksheets/sheet1.xml']!.toString()).toContain('Balance after');
  });

  it('stops when the guardianship is deleted meanwhile, and leaves no file', async () => {
    await me().post(`${base()}/export`);
    expect((await me().post(`${base()}/delete`, { confirmName: 'Helga Brinkmann' })).status).toBe(204);
    await processJobs(db);
    expect((await me().get('/jobs')).body[0]).toMatchObject({ status: 'failed', error: 'Die Betreuung wurde inzwischen gelöscht.' });
    expect(await db.selectFrom('file').select('id').execute()).toEqual([]);
  });
});

describe('deletion', () => {
  it('says what goes and what still stands against it', async () => {
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    const body = (await me().get(`${base()}/deletion-check`)).body;
    expect(body).toMatchObject({ personName: 'Helga Brinkmann', blockers: ['Betreuung ist nicht abgeschlossen (Aktenzeichen 12 XVII 345/25).'], lastExport: null, counts: { accounts: 3, entries: 35, papers: 1 } });
    const r = await me().post(`${base()}/delete`, { confirmName: 'Helga Brinkmann' });
    expect(r.body).toMatchObject({ status: 409, type: problem('deletion-blocked'), detail: 'Betreuung ist nicht abgeschlossen (Aktenzeichen 12 XVII 345/25).' });
    expect(await db.selectFrom('guardianship').select('id').execute()).toHaveLength(1);
  });

  it('is refused for the wrong name and for anyone but an admin', async () => {
    await close();
    for (const confirmName of ['Helga', 'helga brinkmann', 'Miriam Brinkmann']) expect((await me().post(`${base()}/delete`, { confirmName })).body).toMatchObject({ status: 400, errors: [{ field: 'confirmName' }] });
    for (const role of ['staff', 'reader'] as const) expect((await o.as(role).post(`${base()}/delete`, { confirmName: 'Helga Brinkmann' })).status, role).toBe(403);
    expect(await db.selectFrom('ledger_entry').select('id').execute()).toHaveLength(35);
  });

  it('does not take a second guardianship of the same person along', async () => {
    await close();
    const other = await addGuardianship(db, o.organizationId);
    await db.updateTable('guardianship').set({ person_id: w.g.personId }).where('id', '=', other.id).execute();
    expect((await me().post(`${base()}/delete`, { confirmName: 'Helga Brinkmann' })).body).toMatchObject({ status: 409, blockers: [expect.stringContaining('zweite Betreuung')] });
  });

  it('leaves nothing: no rows, no files, no audit values, and again after a restore', async () => {
    await addReceipt(db, w.g, 'Schuhe', [w.entries.shoes]);
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    await close();
    await exported();
    const before = await db.selectFrom('guardianship').selectAll().where('id', '=', w.g.id).executeTakeFirstOrThrow();
    const r = await me().post(`${base()}/delete`, { confirmName: ' Helga  Brinkmann ' });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    for (const { t } of await guardianshipTables(db)) expect((await sql<{ n: number }>`select count(*)::int as n from ${sql.table(t)} where guardianship_id is not null`.execute(db)).rows[0]!.n, t).toBe(0);
    expect(await db.selectFrom('guardianship').select('id').execute()).toEqual([]);
    expect(await db.selectFrom('file').select('id').execute()).toEqual([]);
    expect((await db.selectFrom('person').select('last_name').where('id', '=', w.g.personId).executeTakeFirstOrThrow()).last_name).toBe('Anonymisiert');
    expect(JSON.stringify(await db.selectFrom('audit_event').selectAll().execute())).not.toMatch(/Helga|Brinkmann|XVII/);
    expect(await events('guardianship.deleted')).toBe(1);
    expect((await me().get(`${base()}/deletion-check`)).status).toBe(404);

    // An older backup comes back: the start takes the guardianship away before the first request.
    await db.updateTable('person').set({ last_name: 'Brinkmann', anonymised_at: null }).where('id', '=', w.g.personId).execute();
    await db.insertInto('guardianship').values({ id: before.id, organization_id: before.organization_id, person_id: before.person_id, status: 'closed', effective_on: before.effective_on, books_from: before.books_from, relationship: 'none', includes_assets: true, end_reason: 'death', end_on: '2026-12-01' }).execute();
    expect(await replayErasures(db, { warn: () => undefined })).toBe(1);
    expect(await db.selectFrom('guardianship').select('id').execute()).toEqual([]);
  });

  it('gives the reasons in English on an English page', async () => {
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    await db.updateTable('app_user').set({ ui_language: 'en' }).where('id', '=', o.users.owner).execute();
    expect((await me().get(`${base()}/deletion-check`)).body.blockers).toEqual(['The guardianship is not closed (file number 12 XVII 345/25).']);
  });
});
