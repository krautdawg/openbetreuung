import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PDFDocument as PdfLib } from 'pdf-lib';
import { sql } from 'kysely';
import { client, testApp } from '../../helpers.ts';
import { sha256Of } from '../../../src/server/files/store.ts';
import { processJobs } from '../../../src/server/jobs/worker.ts';
import { renderPaper } from '../../../src/server/pdf/papers/index.ts';
import type { FilingDetail } from '../../../src/shared/betreuung/filings.ts';
import { addAccount, addEntry, addGuardianship, addPeriod, addReceipt, addStatement, addTransfer, agentTokens, betreuungOrg, eur, filePaper, secondYear, setAgents, workedYear, YEAR_1, YEAR_1_TOTALS, YEAR_2, type Worked } from '../fixtures.ts';
import { pdfPages, pdfText, popplerText, protectedPdf, unzip } from './read.ts';

/** Papers for the court through the API: finish, hand in, correct, folder (tasks 6.3 to 6.6). Every person is invented. */
const ctx = await testApp();
afterAll(() => ctx.close());

let o: Awaited<ReturnType<typeof betreuungOrg>>;
let w: Worked;
let api: ReturnType<typeof client>;
beforeEach(async () => {
  const { reset } = await import('../../helpers.ts');
  await reset(ctx.db);
  o = await betreuungOrg(ctx);
  api = o.as('owner');
  w = await workedYear(ctx.db, o.organizationId);
  await filePaper(ctx.db, w.g, 'inventory', { from: YEAR_1.from, to: YEAR_1.from }, '2025-12-01');
});

const base = () => `/guardianships/${w.g.id}/filings`;
const raw = (path: string, cookie = o.cookies.owner) => ctx.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
async function begin(body: Record<string, unknown>): Promise<FilingDetail> {
  const r = await api.post(base(), body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as FilingDetail;
}
const warnings = async (id: string) => ((await api.get(`${base()}/${id}`)).body as FilingDetail).checks.filter((c) => c.severity === 'warning').map((c) => c.key);
async function finish(id: string): Promise<FilingDetail> {
  const r = await api.post(`${base()}/${id}/finalise`, { confirmedChecks: [...new Set(await warnings(id))] });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as FilingDetail;
}
const submit = (id: string, on = '2026-11-20') => api.post(`${base()}/${id}/submit`, { submittedOn: on, via: 'post' });

describe('an account', () => {
  it('is blocked by one cent, names account and amount, and passes once it is explained', async () => {
    await ctx.db.updateTable('account_statement').set({ closing_cents: eur(199.91) }).where('account_id', '=', w.accounts.cash).execute();
    const f = await begin({ kind: 'account', periodId: w.periods[0] });
    const no = await api.post(`${base()}/${f.id}/finalise`, { confirmedChecks: [] });
    expect(no.status).toBe(409);
    expect(no.body.type).toMatch(/paper-blocked$/);
    expect(no.body.detail).toContain('Barkasse weicht am 31.10.2026 um 0,01 € ab.');
    expect(no.body.checks).toMatchObject([{ key: 'balance-differs', accountId: w.accounts.cash, amountCents: 1 }]);
    await ctx.db.updateTable('account_statement').set({ closing_cents: eur(199.9) }).where('account_id', '=', w.accounts.cash).execute();
    // Warnings do not block, but each has to be ticked.
    const open = await api.post(`${base()}/${f.id}/finalise`, { confirmedChecks: [] });
    expect(open.body.type).toMatch(/warnings-open$/);
    const done = await finish(f.id);
    expect(done).toMatchObject({ status: 'final', edition: 1, figures: { totals: YEAR_1_TOTALS } });
    expect((await ctx.db.selectFrom('guardianship').select('locked_through').where('id', '=', w.g.id).executeTakeFirstOrThrow()).locked_through).toBe(YEAR_1.to);
  });

  it('prints title sheet, account sheets, index and fixed sentences, and the same text again from the snapshot', async () => {
    await addReceipt(ctx.db, w.g, 'Rechnung Apotheke', [w.entries.pharmacy]);
    await ctx.db.updateTable('ledger_entry').set({ receipt_mode: 'none', no_receipt_reason: 'Automat gab keinen Beleg' }).where('id', '=', w.entries.magazines).execute();
    const f = await begin({ kind: 'account', periodId: w.periods[0] });
    const draft = await raw(`${base()}/${f.id}/draft.pdf`);
    expect(draft.headers['content-type']).toBe('application/pdf');
    for (const page of pdfPages(draft.rawPayload)) expect(page).toContain('ENTWURF');

    await finish(f.id);
    const file = await raw(`${base()}/${f.id}/file`);
    const row = await ctx.db.selectFrom('filing').select(['snapshot', 'pdf_sha256']).where('id', '=', f.id).executeTakeFirstOrThrow();
    expect(sha256Of(file.rawPayload)).toBe(row.pdf_sha256);
    const pages = pdfPages(file.rawPayload);
    for (const [i, page] of pages.entries()) {
      expect(page).not.toContain('ENTWURF');
      expect(page).toContain(`Seite ${i + 1} von ${pages.length}`);
      expect(page.replace(/\s+/g, ' ')).toContain('Geordnete Zusammenstellung nach § 1865 Abs. 3 BGB. Kein Beleg. Kontoauszüge der Bank und Belege sind beizufügen.');
    }
    for (const part of ['Rechnungslegung', '12 XVII 345/25', 'Amtsgericht Musterstadt', 'Miriam Brinkmann', '6.175,51 €', '+ 17.849,90 €', '− 12.930,00 €', '11.395,41 €']) expect(pages[0]).toContain(part);
    const all = pages.join(' ').replace(/\s+/g, ' ');
    for (const part of ['geboren am 09.03.1941', '01.11.2025 bis 31.10.2026', 'Kontrollrechnung: 6.175,51 + 17.849,90 − 12.930,00 + 300,00 = 11.395,41 €', 'Ich versichere die Richtigkeit und Vollständigkeit der vorstehenden Angaben und der nachstehenden Aufstellung über die Einnahmen und Ausgaben.', 'Unterschrift Miriam Brinkmann', 'Kontoblatt: Girokonto', 'Kontoblatt: Barkasse', 'Belegverzeichnis', 'Rechnung Apotheke', 'Kein Beleg: Automat gab keinen Beleg', 'Anlagen']) expect(all).toContain(part);
    // A transfer stands on both sheets: as an expense here, as income there.
    expect(pages.find((p) => p.includes('Kontoblatt: Girokonto'))).toContain('Abhebung am Automaten');
    expect(pages.find((p) => p.includes('Kontoblatt: Barkasse'))).toContain('Abhebung vom Girokonto');
    for (const word of ['gerichtsfest', 'rechtssicher', 'amtlich', 'anerkannt']) expect(all.toLowerCase()).not.toContain(word);

    const again = await renderPaper({ kind: 'account', snapshot: row.snapshot, draft: false, demo: false });
    expect(pdfText(again)).toBe(pages.join('\n'));
  });

  it('carries the sum over many pages with 400 bookings', async () => {
    const g = await addGuardianship(ctx.db, o.organizationId, { person: { first_name: 'Werner', last_name: 'Wałęsa' } });
    const giro = await addAccount(ctx.db, g, 'current', 'Girokonto', eur(1000));
    await ctx.db.insertInto('ledger_entry').values(Array.from({ length: 400 }, (_, i) => ({ organization_id: g.organizationId, guardianship_id: g.id, account_id: giro, booked_on: `2026-${String(1 + Math.floor(i / 40)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, amount_cents: i % 4 ? -100 : 300, purpose: `Einkauf Nummer ${i}`, counterparty: 'Laden Ulmenweg' }))).execute();
    await addStatement(ctx.db, g, giro, YEAR_1.to, eur(1000));
    await filePaper(ctx.db, g, 'inventory', { from: YEAR_1.from, to: YEAR_1.from }, '2025-12-01');
    const period = await addPeriod(ctx.db, g, YEAR_1.to);
    const url = `/guardianships/${g.id}/filings`;
    const f = (await api.post(url, { kind: 'account', periodId: period })).body as FilingDetail;
    const done = await api.post(`${url}/${f.id}/finalise`, { confirmedChecks: f.checks.map((c) => c.key) });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const pages = pdfPages((await raw(`${url}/${f.id}/file`)).rawPayload);
    expect(pages[0]).toContain('Werner Wałęsa');
    const sheets = pages.filter((p) => p.includes('Einkauf Nummer'));
    expect(sheets.length).toBeGreaterThan(8);
    // Foot of a page and head of the next show the same carry-over.
    const carries = sheets.map((p) => [...p.matchAll(/Übertrag\n([\d.,]+)\n([\d.,]+)/g)].map((m) => `${m[1]} ${m[2]}`));
    for (let i = 1; i < carries.length; i++) expect(carries[i]![0]).toBe(carries[i - 1]!.at(-1));
    expect(sheets.at(-1)).toMatch(/Summe\n300,00\n300,00/);
    expect(sheets.join('\n').match(/Einkauf Nummer \d+/g)).toHaveLength(400);
  });

  it('keeps the order of the periods: a later one waits for the earlier, reopening goes backwards', async () => {
    await secondYear(ctx.db, w);
    for (const [id, cents] of [[w.accounts.current, eur(6305.5)], [w.accounts.savings, eur(5820.02)]] as const) await addStatement(ctx.db, w.g, id, YEAR_2.to, cents);
    await addStatement(ctx.db, w.g, w.accounts.cash, YEAR_2.to, eur(199.9), 'count');
    const second = await begin({ kind: 'account', periodId: w.periods[1] });
    expect(second.checks.filter((c) => c.severity === 'blocker').map((c) => c.key)).toEqual(expect.arrayContaining(['previous-open', 'period-running']));
    const first = await begin({ kind: 'account', periodId: w.periods[0] });
    await finish(first.id);
    expect(((await api.get(`${base()}/${second.id}`)).body as FilingDetail).checks.map((c) => c.key)).not.toContain('previous-open');
    // The second year finished directly, because its last day is still ahead: the first cannot be opened any more.
    const { finalisePaper } = await import('../fixtures.ts');
    await finalisePaper(ctx.db, w.g, second.id);
    expect((await api.post(`${base()}/${first.id}/reopen`)).body.type).toMatch(/later-paper$/);
    expect((await api.post(`${base()}/${second.id}/reopen`)).status).toBe(200);
    expect((await api.post(`${base()}/${first.id}/reopen`)).body).toMatchObject({ status: 'draft', pdfSha256: null });
  });

  it('is corrected in a second version, keeps the first, and marks the next year as outdated', async () => {
    await secondYear(ctx.db, w);
    const f = await begin({ kind: 'account', periodId: w.periods[0] });
    await finish(f.id);
    expect((await submit(f.id, '2099-01-01')).status).toBe(400);
    expect((await submit(f.id)).body).toMatchObject({ status: 'submitted', submittedOn: '2026-11-20', submittedVia: 'post' });
    expect((await submit(f.id, '2026-11-21')).body.submittedOn).toBe('2026-11-21');
    const next = await filePaper(ctx.db, w.g, 'account', YEAR_2, '2026-12-01');
    const one = (await raw(`${base()}/${f.id}/file`)).rawPayload;

    const second = await api.post(`${base()}/${f.id}/correct`, { reason: 'Beleg vergessen' });
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ edition: 2, status: 'draft', correctionReason: 'Beleg vergessen' });
    expect((await api.post(`${base()}/${f.id}/correct`, { reason: 'Noch einmal' })).body.type).toMatch(/correction-open$/);
    expect((await api.post(`${base()}/${next}/correct`, { reason: 'Noch einmal' })).body.type).toMatch(/correction-open$/);

    await ctx.db.transaction().execute(async (tx) => {
      await tx.updateTable('ledger_entry').set({ status: 'voided', void_reason: 'Zahlendreher', voided_at: new Date() }).where('id', '=', w.entries.pharmacy).execute();
      await addEntry(tx, w.g, w.accounts.current, '2026-07-20', eur(-54), 'Apotheke', { replaces_id: w.entries.pharmacy });
    });
    await ctx.db.updateTable('account_statement').set({ closing_cents: eur(5826.5) }).where('account_id', '=', w.accounts.current).where('covers_to', '=', YEAR_1.to).execute();
    expect((await api.del(`${base()}/${second.body.id}`)).body.type).toMatch(/correction-changed$/);
    expect((await finish(second.body.id)).figures!.totals.closingCents).toBe(eur(11_386.41));
    const text = pdfText((await raw(`${base()}/${second.body.id}/file`)).rawPayload).replace(/\s+/g, ' ');
    expect(text).toContain('Fassung 2. Sie ersetzt die Fassung 1. Grund: Beleg vergessen');

    expect((await raw(`${base()}/${f.id}/file`)).rawPayload.equals(one)).toBe(true);
    const list = (await api.get(base())).body as (FilingDetail & { older: FilingDetail[] })[];
    expect(list.find((x) => x.coversTo === YEAR_1.to)).toMatchObject({ id: second.body.id, edition: 2, older: [{ id: f.id, edition: 1 }] });
    expect(list.find((x) => x.id === next)).toMatchObject({ outdated: true });
    expect(list.filter((x) => x.outdated)).toHaveLength(1);
  });

  it('gives up a correction without changes, and leaves a submitted paper alone', async () => {
    const f = await begin({ kind: 'account', periodId: w.periods[0] });
    expect((await submit(f.id)).body.type).toMatch(/paper-open$/);
    await finish(f.id);
    expect((await api.post(`${base()}/${f.id}/correct`, { reason: 'Zu früh' })).body.type).toMatch(/not-submitted$/);
    await submit(f.id);
    for (const r of [await api.del(`${base()}/${f.id}`), await api.post(`${base()}/${f.id}/reopen`), await api.patch(`${base()}/${f.id}`, { content: { remarks: 'x' } })]) expect(r.body.type).toMatch(/paper-fixed$/);
    const c = (await api.post(`${base()}/${f.id}/correct`, { reason: 'Doch nicht' })).body as FilingDetail;
    expect((await api.del(`${base()}/${c.id}`)).status).toBe(204);
    expect((await api.get(base())).body.find((x: FilingDetail) => x.id === f.id)).toMatchObject({ status: 'submitted' });
  });
});

describe('the final account', () => {
  it('begins the day after the last account that was handed in, over several cut-offs', async () => {
    await filePaper(ctx.db, w.g, 'account', YEAR_1, '2026-11-20');
    await ctx.db.updateTable('guardianship').set({ status: 'ended', end_reason: 'guardian_change', end_on: '2028-02-15' }).where('id', '=', w.g.id).execute();
    expect(await begin({ kind: 'final_account' })).toMatchObject({ coversFrom: '2026-11-01', coversTo: '2028-02-15' });
    expect(await begin({ kind: 'final_report' })).toMatchObject({ coversFrom: '2025-11-01', coversTo: '2028-02-15' });
    expect((await api.post(base(), { kind: 'end_notice' })).body.type).toMatch(/not-owed$/);
    // The office ended inside a year that is already handed in: that cut-off stands.
    await ctx.db.updateTable('guardianship').set({ end_on: '2026-08-15' }).where('id', '=', w.g.id).execute();
    await ctx.db.deleteFrom('filing').where('kind', '=', 'final_account').execute();
    const f = await begin({ kind: 'final_account' });
    expect(f).toMatchObject({ coversFrom: YEAR_1.to, coversTo: YEAR_1.to });
    expect(pdfText((await raw(`${base()}/${f.id}/draft.pdf`)).rawPayload)).toContain('Ende des Amtes: 15.08.2026');
  });
});

describe('beginning a paper', () => {
  it('asks when it is not owed, refuses a second one and unknown fields', async () => {
    const no = await api.post(base(), { kind: 'overview', periodId: w.periods[0] });
    expect(no.status).toBe(409);
    expect(no.body.type).toMatch(/not-owed$/);
    expect((await api.post(base(), { kind: 'overview', periodId: w.periods[0], anyway: true })).status).toBe(201);
    const f = await begin({ kind: 'account', periodId: w.periods[0] });
    expect((await api.post(base(), { kind: 'account', periodId: w.periods[0] })).body).toMatchObject({ status: 409, filingId: f.id });
    const wrong = await api.patch(`${base()}/${f.id}`, { content: { goals: 'Gehört in den Bericht' } });
    expect(wrong.status).toBe(400);
    expect(wrong.body.errors).toMatchObject([{ field: 'content.goals' }]);
    expect((await ctx.app.inject({ method: 'PATCH', url: `/api/v1${base()}/${f.id}`, headers: { cookie: o.cookies.owner, 'if-match': '"alt"' }, payload: { content: {} } })).statusCode).toBe(412);
    expect((await api.post(base(), { kind: 'account' })).status).toBe(400);
    expect((await api.del(`${base()}/${f.id}`)).status).toBe(204);
  });

  it('puts eleven visits and four calls into the yearly report, confirmed ones only', async () => {
    const note = (happened_on: string, kind: 'visit' | 'phone', status: 'confirmed' | 'proposed' = 'confirmed') => ({ organization_id: w.g.organizationId, guardianship_id: w.g.id, happened_on, kind, status });
    await ctx.db.insertInto('contact_note').values([...Array.from({ length: 11 }, (_, i) => note(`2026-${String(i + 1).padStart(2, '0')}-10`, 'visit')).map((n) => (n.happened_on > YEAR_1.to ? { ...n, happened_on: '2025-11-05' } : n)), ...Array.from({ length: 4 }, (_, i) => note(`2026-0${i + 1}-20`, 'phone')), note('2026-05-05', 'visit', 'proposed')]).execute();
    const f = await begin({ kind: 'annual_report', periodId: w.periods[0] });
    expect(f.content.contacts).toBe('Im Zeitraum gab es elf Besuche und vier Telefonate, den ersten Kontakt am 05.11.2025, den letzten am 10.10.2026.');
    const text = pdfText((await raw(`${base()}/${f.id}/draft.pdf`)).rawPayload).replace(/\s+/g, ' ');
    expect(text).toContain('elf Besuche und vier Telefonate');
    expect((await api.patch(`${base()}/${f.id}`, { content: { contacts: 'Jeden Monat ein Besuch.' } })).body.content).toEqual({ contacts: 'Jeden Monat ein Besuch.' });
  });
});

describe('who may do what', () => {
  it('gives no paper to a reader who may not see the birth date', async () => {
    const f = await begin({ kind: 'account', periodId: w.periods[0] });
    const role = await ctx.db.insertInto('role').values({ organization_id: o.organizationId, name: 'Kasse ohne Geburtsdatum', permissions: JSON.stringify({ guardianships: 'read', ledger: 'read', filings: 'write', persons: 'read' }) as never, restricted_fields: ['birth_date'] }).returning('id').executeTakeFirstOrThrow();
    await ctx.db.updateTable('role_grant').set({ role_id: role.id }).where('user_id', '=', o.users.reader).execute();
    const { enrollTotp } = await import('../../helpers.ts');
    await enrollTotp(ctx.app, o.cookies.reader);
    expect((await o.as('reader').get(`${base()}/${f.id}`)).status).toBe(200);
    expect((await raw(`${base()}/${f.id}/draft.pdf`, o.cookies.reader)).statusCode).toBe(403);
    await finish(f.id);
    for (const path of ['file', 'pack']) expect((await raw(`${base()}/${f.id}/${path}`, o.cookies.reader)).statusCode, path).toBe(403);
    expect((await o.as('reader').post(`${base()}/${f.id}/pack`)).status).toBe(403);
    await api.post(`${base()}/${f.id}/reopen`);
    expect((await o.as('reader').post(`${base()}/${f.id}/finalise`, { confirmedChecks: [] })).body.detail).toContain('Betreuer:in');
    // Mithilfe reads papers and changes none.
    expect((await o.as('staff').get(`${base()}/${f.id}`)).status).toBe(200);
    expect((await o.as('staff').patch(`${base()}/${f.id}`, { content: {} })).status).toBe(403);
  });

  it('lets an agent draft, but never finish, hand in or delete', async () => {
    const { agent } = await agentTokens(o);
    await setAgents(ctx.db, o.organizationId, true);
    const a = client(ctx.app, { token: agent });
    const r = await a.post(base(), { kind: 'annual_report', periodId: w.periods[0] });
    expect(r.status).toBe(201);
    expect((await a.patch(`${base()}/${r.body.id}`, { content: { goals: 'Wohnung halten' } })).status).toBe(200);
    for (const step of ['finalise', 'submit', 'reopen', 'correct']) expect((await a.post(`${base()}/${r.body.id}/${step}`, { submittedOn: '2026-11-20', via: 'post', reason: 'Test' })).status, step).toBe(403);
    expect((await a.del(`${base()}/${r.body.id}`)).status).toBe(403);
  });
});

describe('reports and lists of assets', () => {
  it('prints the yearly report with its fixed headings and finishes it only when every point is answered', async () => {
    await ctx.db.updateTable('guardianship').set({ consent_reservation: 'Vermögenssorge' }).where('id', '=', w.g.id).execute();
    const f = await begin({ kind: 'annual_report', periodId: w.periods[0] });
    expect(f.checks.find((c) => c.key === 'answers-missing')!.items).toEqual(['contacts', 'impression', 'goals', 'againstWill', 'need', 'consentNeed', 'view']);
    const content = { contacts: 'Ein Besuch im Monat.', impression: 'Sie wirkt zufrieden.', goals: 'Wohnung halten.', againstWill: 'Keine.', need: 'Sie braucht Hilfe bei Briefen.', outlook: 'continue', consentNeed: 'Schutz vor Haustürgeschäften.', discussedOn: '2026-11-12', allowance: 'state', allowanceAccount: 'DE02 1203 0000 0000 2020 51' };
    await api.patch(`${base()}/${f.id}`, { content });
    const blocked = await api.post(`${base()}/${f.id}/finalise`, { confirmedChecks: ['no-contacts'] });
    expect(blocked.body.detail).toContain('Sicht der betreuten Person');
    await api.patch(`${base()}/${f.id}`, { content: { ...content, view: 'Sie möchte wohnen bleiben.' } });
    await finish(f.id);
    const text = pdfText((await raw(`${base()}/${f.id}/file`)).rawPayload).replace(/\s+/g, ' ');
    for (const part of ['Jahresbericht', 'Persönlicher Eindruck', 'Sie möchte wohnen bleiben.', 'Die Betreuung soll fortgeführt werden.', 'am 12.11.2026 mit der betreuten Person besprochen', 'Zahlung aus der Staatskasse', 'Ort, Datum']) expect(text).toContain(part);
    expect(text).not.toContain('Kein Beleg');
  });

  it('prints inventory, supplement and overview by group', async () => {
    await ctx.db.updateTable('guardianship').set({ relationship: 'child' }).where('id', '=', w.g.id).execute();
    const db = ctx.db;
    await db.transaction().execute(async (tx) => {
      await sql`set local ov.scrub = 'on'`.execute(tx);
      await tx.deleteFrom('filing').where('guardianship_id', '=', w.g.id).execute();
      await tx.updateTable('guardianship').set({ inventory_locked: false }).where('id', '=', w.g.id).execute();
    });
    const inv = await begin({ kind: 'inventory' });
    const open = inv.checks.find((c) => c.key === 'group-unanswered')!.items!;
    expect(open).toContain('real_estate');
    expect(open).not.toContain('securities');
    expect(inv.figures!.totals).toMatchObject({ openingCents: null, closingCents: YEAR_1_TOTALS.openingCents });
    await api.patch(`${base()}/${inv.id}`, { content: { none: open } });
    await finish(inv.id);
    const text = pdfText((await raw(`${base()}/${inv.id}/file`)).rawPayload).replace(/\s+/g, ' ');
    for (const part of ['Vermögensverzeichnis', 'Stand am 01.11.2025', 'Grundstück, Haus oder Wohnung nicht vorhanden', 'Anteil 1/2 von 5.000,01 €', '−600,00', '6.175,51 €', 'Ich versichere die Richtigkeit und Vollständigkeit der Angaben zum Vermögen.']) expect(text).toContain(part);

    const over = await begin({ kind: 'overview', periodId: w.periods[0] });
    await finish(over.id);
    const o2 = pdfText((await raw(`${base()}/${over.id}/file`)).rawPayload).replace(/\s+/g, ' ');
    for (const part of ['Vermögensübersicht', '3.180,00', '11.395,41 €', 'Ohne Eintrag:']) expect(o2).toContain(part);

    const { addAsset } = await import('../fixtures.ts');
    await addAsset(db, w.g, 'valuables', 'Geerbter Ring', { '2026-11-20': eur(900) });
    const sup = await begin({ kind: 'inventory', on: '2026-11-20' });
    expect(sup.facts.supplement).toBe(true);
    await api.patch(`${base()}/${sup.id}`, { content: { origin: 'inherited' } });
    const o3 = pdfText((await raw(`${base()}/${sup.id}/draft.pdf`)).rawPayload).replace(/\s+/g, ' ');
    for (const part of ['Vermögensverzeichnis, Ergänzung', 'neu am 20.11.2026', 'Herkunft: geerbt.', 'Geerbter Ring', '900,00']) expect(o3).toContain(part);
    expect(o3).not.toContain('Girokonto');
  });

  it('prints closing notice, final and first report', async () => {
    await ctx.db.updateTable('guardianship').set({ status: 'ended', end_reason: 'death', end_on: '2026-12-01', initial_report_requested_on: '2025-12-01' }).where('id', '=', w.g.id).execute();
    const content = { handoverTo: 'Karla Brinkmann, Lindenweg 3, 27283 Verden', handoverOn: '2026-12-10', heirs: 'Die Schwester.' };
    const end = await begin({ kind: 'end_notice' });
    await api.patch(`${base()}/${end.id}`, { content });
    await finish(end.id);
    expect(pdfText((await raw(`${base()}/${end.id}/file`)).rawPayload).replace(/\s+/g, ' ')).toMatch(/Schlussmitteilung.*beendet am 01.12.2026.*Herausgabe von Vermögen und Unterlagen.*Karla Brinkmann.*Mögliche Erben/);
    const first = await begin({ kind: 'initial_report' });
    expect(first.checks[0]!.items).toEqual(['situation', 'goals', 'wishes']);
    expect((await raw(`${base()}/${first.id}/draft.pdf`)).statusCode).toBe(200);
  });
});

describe('the folder', () => {
  it('holds the paper, numbered receipts, the untouched files of the bank and the table', async () => {
    const real = await PdfLib.create();
    real.addPage([595, 842]).drawText('Rechnung 4711');
    const contract = await addReceipt(ctx.db, w.g, 'Mietvertrag', [w.entries.shoes, w.entries.refund]);
    const locked = await addReceipt(ctx.db, w.g, 'Geschützte Rechnung', [w.entries.pharmacy]);
    const { putBlob } = await import('../../../src/server/files/store.ts');
    const store = async (fileId: string, bytes: Buffer) => ctx.db.updateTable('file').set({ sha256: await putBlob(bytes), size_bytes: bytes.length }).where('id', '=', fileId).execute();
    await store(contract.fileId, Buffer.from(await real.save()));
    await store(locked.fileId, protectedPdf());
    const f = await begin({ kind: 'account', periodId: w.periods[0] });
    expect((await api.post(`${base()}/${f.id}/pack`)).body.type).toMatch(/paper-open$/);
    await finish(f.id);
    expect((await raw(`${base()}/${f.id}/pack`)).statusCode).toBe(404);
    const job = await api.post(`${base()}/${f.id}/pack`);
    expect(job.status).toBe(202);
    expect(job.body.resultPath).toBe(`/b/${w.g.id}/papiere/${f.id}`);
    await processJobs(ctx.db);
    const state = await ctx.db.selectFrom('job').select(['status', 'error']).where('id', '=', job.body.id).executeTakeFirstOrThrow();
    expect(state).toEqual({ status: 'done', error: null });

    const files = unzip((await raw(`${base()}/${f.id}/pack`)).rawPayload);
    const no = async (id: string) => ((await ctx.db.selectFrom('filing').select('snapshot').where('id', '=', f.id).executeTakeFirstOrThrow()).snapshot as { accounts: { rows: { id: string; no: string }[] }[] }).accounts.flatMap((a) => a.rows).find((r) => r.id === id)!.no;
    const lockedName = `02_Belege/${await no(w.entries.pharmacy)}_Geschützte Rechnung.pdf`;
    const bank = [...files.keys()].filter((n) => n.startsWith('03_Kontoauszuege/'));
    expect([...files.keys()].sort()).toEqual(['01_Rechnungslegung.pdf', '02_Belege.pdf', lockedName, ...bank, '04_Kontenblaetter.xlsx'].sort());
    expect(bank).toHaveLength(1);
    const statement = await ctx.db.selectFrom('account_statement').innerJoin('file', 'file.id', 'account_statement.file_id').select('file.sha256').executeTakeFirstOrThrow();
    expect(sha256Of(files.get(bank[0]!)!)).toBe(statement.sha256);
    expect(sha256Of(files.get(lockedName)!)).toBe(sha256Of(protectedPdf()));
    expect(sha256Of(files.get('01_Rechnungslegung.pdf')!)).toBe((await api.get(`${base()}/${f.id}`)).body.pdfSha256);
    const receipts = popplerText(files.get('02_Belege.pdf')!);
    if (receipts !== null) {
      for (const part of ['Belegverzeichnis', `Beleg ${await no(w.entries.shoes)}`, 'Rechnung 4711', `auch für ${await no(w.entries.refund)}`, `Beleg ${await no(w.entries.pharmacy)}`, lockedName]) expect(receipts).toContain(part);
      expect(receipts).toContain(`siehe Beleg ${await no(w.entries.shoes)}`);
    }
    const sheet = unzip(files.get('04_Kontenblaetter.xlsx')!);
    expect(sheet.get('xl/workbook.xml')!.toString()).toContain('Sparbuch mit der Schwester');
    expect(sheet.get('xl/worksheets/sheet1.xml')!.toString()).toContain('Altersrente');
    expect((await raw(`${base()}/${f.id}/table.xlsx`)).statusCode).toBe(200);

    // Opened and finished again: the old folder no longer belongs to it.
    await api.post(`${base()}/${f.id}/reopen`);
    await finish(f.id);
    expect((await raw(`${base()}/${f.id}/pack`)).statusCode).toBe(404);
  });

  it('takes a proof of the hand-in later, a PDF or a picture only', async () => {
    const f = await begin({ kind: 'account', periodId: w.periods[0] });
    await finish(f.id);
    await submit(f.id);
    const send = (payload: Buffer) => ctx.app.inject({ method: 'POST', url: `/api/v1${base()}/${f.id}/proof`, headers: { cookie: o.cookies.owner, 'content-type': 'application/octet-stream', 'x-file-name': 'einlieferung.pdf' }, payload });
    expect((await send(Buffer.from('<script>'))).statusCode).toBe(415);
    expect((await send(Buffer.from('%PDF-1.4 a'))).json()).toMatchObject({ hasProof: true, status: 'submitted' });
    expect((await send(Buffer.from('%PDF-1.4 b'))).json()).toMatchObject({ hasProof: true });
    expect(await ctx.db.selectFrom('file').select('id').where('name', '=', 'einlieferung.pdf').execute()).toHaveLength(1);
  });
});

it('names a transfer that is on its way over the cut-off', async () => {
  // Linked over the cut-off: the title sheet names the money on its way.
  const lateIn = await addEntry(ctx.db, w.g, w.accounts.savings, '2026-11-02', eur(500), 'Umbuchung vom Girokonto');
  await addTransfer(ctx.db, w.g, w.entries.lateOut, lateIn);
  const f = await begin({ kind: 'account', periodId: w.periods[0] });
  expect(f.checks.map((c) => c.key)).toContain('in-transit');
  expect(f.figures!.totals).toEqual(YEAR_1_TOTALS);
  expect(pdfText((await raw(`${base()}/${f.id}/draft.pdf`)).rawPayload).replace(/\s+/g, ' ')).toContain('Umbuchung unterwegs: 500,00 € vom 30.10.2026 bis 02.11.2026.');
});
