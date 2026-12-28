import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../src/server/config.ts';
import PDFDocument from 'pdfkit';
import { drawTable } from '../../src/server/pdf/table.ts';
import type { FilingDetail } from '../../src/shared/betreuung/filings.ts';
import { client, reset, testApp } from '../helpers.ts';
import { addAccount, addGuardianship, addPeriod, addStatement, agentTokens, betreuungOrg, eur, filePaper, setAgents, workedYear, YEAR_1, type Worked } from './fixtures.ts';
import { pdfPages, pdfText } from './papers/read.ts';

/** What the review before the first release found, through the API, so that it stays fixed. Every person is invented. */
const ctx = await testApp();
const { db } = ctx;
afterAll(() => ctx.close());

let o: Awaited<ReturnType<typeof betreuungOrg>>;
let w: Worked;
let api: ReturnType<typeof client>;
beforeEach(async () => {
  await reset(db);
  o = await betreuungOrg(ctx);
  api = o.as('owner');
  w = await workedYear(db, o.organizationId);
});
const url = () => `/guardianships/${w.g.id}`;
const set = (values: Record<string, unknown>) => db.updateTable('guardianship').set(values).where('id', '=', w.g.id).execute();
const read = async (id: string, what = 'draft.pdf') => pdfText((await ctx.app.inject({ url: `/api/v1${url()}/filings/${id}/${what}`, headers: { cookie: o.cookies.owner } })).rawPayload).replace(/\s+/g, ' ');
async function begin(body: Record<string, unknown>): Promise<FilingDetail> {
  const r = await api.post(`${url()}/filings`, body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as FilingDetail;
}
async function finish(id: string) {
  const f = (await api.get(`${url()}/filings/${id}`)).body as FilingDetail;
  const r = await api.post(`${url()}/filings/${id}/finalise`, { confirmedChecks: [...new Set(f.checks.map((c) => c.key))] });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}
const submit = async (id: string, on: string) => expect((await api.post(`${url()}/filings/${id}/submit`, { submittedOn: on, via: 'post' })).status).toBe(200);
const inventory = (totals?: { openingCents: number | null; closingCents: number }) => filePaper(db, w.g, 'inventory', { from: YEAR_1.from, to: YEAR_1.from }, '2025-12-01', totals);

describe('papers', () => {
  it('the closing notice names the last day of the office, not the end of the report before', async () => {
    await filePaper(db, w.g, 'annual_report', YEAR_1, '2026-11-20');
    await set({ status: 'ended', end_reason: 'death', end_on: '2026-10-20', end_known_on: '2026-11-25' });
    const text = await read((await begin({ kind: 'end_notice' })).id);
    expect(text).toContain('beendet am 20.10.2026');
    expect(text).not.toContain('beendet am 31.10.2026');
    await set({ end_reason: 'guardian_change' });
    expect(await read((await begin({ kind: 'final_report' })).id)).toContain('beendet am 20.10.2026');
  });

  it('another way of counting: the account prints how the end of the paper before becomes its beginning', async () => {
    await inventory();
    const first = await begin({ kind: 'account', periodId: w.periods[0] });
    await finish(first.id);
    await submit(first.id, '2026-11-20');
    await set({ balance_scope: 'money_only' });
    const next = await begin({ kind: 'account', periodId: w.periods[1] });
    expect(next.checks.map((c) => c.key)).not.toContain('opening-differs');
    expect(await read(next.id)).toContain('Das vorige Papier (bis 31.10.2026) schließt mit 11.395,41 €, weiteres Vermögen und Schulden eingerechnet. Nur Geld auf Konten und in bar, wie hier, sind davon 8.695,41 €.');
  });

  it('an account the person manages alone: the guardian says so in lieu of oath, with a signature of its own', async () => {
    const own = await addAccount(db, w.g, 'current', 'Taschengeldkonto', 0, { self_managed: true, ledger_from: null });
    const f = await begin({ kind: 'account', periodId: w.periods[0] });
    const proof = async (by: 'person' | 'guardian') => { expect((await api.patch(`${url()}/filings/${f.id}`, { content: { selfManaged: { [own]: { proof: by, on: '2026-11-02' } } } })).status).toBe(200); return read(f.id); };
    const sworn = await proof('guardian');
    expect(sworn).toContain('Eine Erklärung der betreuten Person konnte ich nicht beibringen. Ich versichere an Eides statt, dass die betreute Person dieses Konto selbst verwaltet: Taschengeldkonto.');
    const signatures = (t: string) => t.match(/Unterschrift Miriam Brinkmann/g)!.length;
    const declared = await proof('person');
    expect(declared).not.toContain('Eides statt');
    expect(signatures(sworn)).toBe(signatures(declared) + 1);
  });

  it('the overview handed in before the end was known is corrected; the correction names the end and what comes in regularly', async () => {
    await set({ relationship: 'child' });
    await inventory();
    const yearly = await begin({ kind: 'overview', periodId: w.periods[0] });
    await finish(yearly.id);
    await submit(yearly.id, '2026-11-20');
    expect((await api.post(`${url()}/end`, { reason: 'death', endOn: '2026-10-20', knownOn: '2026-11-25' })).status).toBe(200);
    const duty = async () => (await api.get(`${url()}/duties`)).body.find((d: { ruleKey: string }) => d.ruleKey === 'final_overview');
    expect(await duty()).toMatchObject({ doneOn: null, hint: 'correct_overview', filingId: yearly.id });
    expect(await api.post(`${url()}/filings`, { kind: 'overview' })).toMatchObject({ status: 409, body: { filingId: yearly.id, detail: expect.stringContaining('Korrektur') } });
    const second = (await api.post(`${url()}/filings/${yearly.id}/correct`, { reason: 'Ende der Betreuung' })).body as FilingDetail;
    expect(second.checks.map((c) => c.key)).toContain('regular-missing');
    const text = await read(second.id);
    expect(text).toContain('Ende der Betreuung: 20.10.2026');
    expect(text).toMatch(/Ohne Eintrag:[^.]*[Ee]innahmen[^.]*[Aa]usgaben/);
    await finish(second.id);
    await submit(second.id, '2026-12-01');
    expect(await duty()).toMatchObject({ doneOn: '2026-12-01', hint: null });
  });

  it('exemption lifted inside a year: an overview until the day before, then an account that can be finished', async () => {
    const g = await addGuardianship(db, o.organizationId, { relationship: 'child', exemption_lifted_on: '2026-05-01', person: { first_name: 'Otto', last_name: 'Beispiel' } });
    const giro = await addAccount(db, g, 'current', 'Girokonto', eur(100), { ledger_from: null });
    const base = `/guardianships/${g.id}`;
    const end = await addPeriod(db, g, YEAR_1.to);
    // What the button of the page does: a cut-off on the day before, then the bookings from the day itself.
    const until = await api.post(`${base}/periods`, { endsOn: '2026-04-30' });
    expect(until.status, JSON.stringify(until.body)).toBe(201);
    expect((await api.patch(`${base}/accounts/${giro}`, { ledgerFrom: '2026-05-01' })).status).toBe(200);
    for (const day of ['2026-04-30', YEAR_1.to]) await addStatement(db, g, giro, day, eur(100));
    await filePaper(db, g, 'inventory', { from: YEAR_1.from, to: YEAR_1.from }, '2025-12-01', { openingCents: null, closingCents: eur(100) });
    for (const [kind, periodId] of [['overview', until.body.id], ['account', end]] as const) {
      const f = (await api.post(`${base}/filings`, { kind, periodId })).body as FilingDetail;
      expect(f.checks.filter((c) => c.severity === 'blocker'), kind).toEqual([]);
      expect((await api.post(`${base}/filings/${f.id}/finalise`, { confirmedChecks: [...new Set(f.checks.map((c) => c.key))] })).status, kind).toBe(200);
    }
  });

  it('a very long text in a table ends with "…" and never leaves the page', () => {
    return new Promise<void>((done) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const parts: Buffer[] = [];
      doc.on('data', (c: Buffer) => parts.push(c)).on('end', () => {
        const pages = pdfPages(Buffer.concat(parts));
        expect(pages.length).toBeLessThanOrEqual(2);
        expect(pages.join('\n')).toMatch(/…/);
        expect(pages.at(-1)).toContain('Danach');
        done();
      });
      drawTable(doc, { columns: [{ title: 'Zweck', width: 90 }, { title: 'Betrag', width: 60, align: 'right' }], rows: [{ cells: ['Fahrt zum Arzt und zurück '.repeat(150), '1,00'] }, { cells: ['Danach', '2,00'] }] });
      doc.end();
    });
  });
});

describe('agents', () => {
  it('fill empty fields and change their own words, never those of a person', async () => {
    const { agent } = await agentTokens(o);
    await setAgents(db, o.organizationId, true);
    const a = client(ctx.app, { token: agent });
    const f = await begin({ kind: 'annual_report', periodId: w.periods[0] });
    const patch = (who: ReturnType<typeof client>, content: object) => who.patch(`${url()}/filings/${f.id}`, { content });
    await patch(api, { goals: 'Sie will in ihrer Wohnung bleiben.' });
    expect(await patch(a, { goals: 'Umzug ins Heim' })).toMatchObject({ status: 409, body: { type: expect.stringMatching(/field-taken$/), fields: ['goals'] } });
    // Only the fields it sends: the person's words stay although the agent leaves them out.
    const written = await patch(a, { need: 'Hilfe bei Briefen' });
    expect(written.body.content).toEqual({ goals: 'Sie will in ihrer Wohnung bleiben.', need: 'Hilfe bei Briefen' });
    expect(written.body.checks).toContainEqual(expect.objectContaining({ key: 'agent-text', items: ['need'] }));
    expect((await patch(a, { need: 'Hilfe bei Briefen und Ämtern' })).status).toBe(200);
    const read = await patch(api, { goals: 'Sie will in ihrer Wohnung bleiben.', need: 'Sie braucht Hilfe bei Briefen.' });
    expect(read.body.checks.map((c: { key: string }) => c.key)).not.toContain('agent-text');
    expect((await patch(a, { need: 'x' })).status).toBe(409);
  });

  it('never fetch everything about a person', async () => {
    const { agent } = await agentTokens(o);
    await setAgents(db, o.organizationId, true);
    for (const q of ['', '?check=true']) expect((await client(ctx.app, { token: agent }).get(`/persons/${w.g.personId}/export${q}`)).body.type).toMatch(/person-required$/);
  });
});

describe('who sees what', () => {
  it('the log names an action to everyone who may read it, its values only to those who may read the thing itself', async () => {
    await api.patch(url(), { consentReservation: 'Wegen einer Demenz', informedNotReason: 'Sie versteht es nicht mehr' });
    await api.post(`${url()}/contacts`, { happenedOn: '2026-05-01', kind: 'visit', note: 'Notiz' });
    await api.post(`${url()}/accounts`, { kind: 'savings', label: 'Geheimes Sparbuch', openingCents: 100 });
    const mine = JSON.stringify((await api.get('/audit-events')).body);
    expect(mine).toContain('Geheimes Sparbuch');
    // Health is masked for everyone, and still stands in the log as a change.
    expect(mine).not.toMatch(/Demenz|versteht/);
    expect(mine).toContain('consent_reservation');
    const role = await api.post('/roles', { name: 'Prüfung', permissions: { audit: 'read' } });
    expect(role.status, JSON.stringify(role.body)).toBe(201);
    const { userWithRole } = await import('../helpers.ts');
    const auditor = client(ctx.app, { cookie: await userWithRole(ctx.app, o.cookies.owner, 'Prüfung', 'pruefung@example.org') });
    const theirs = await auditor.get('/audit-events');
    expect(theirs.status, JSON.stringify(theirs.body)).toBe(200);
    expect(JSON.stringify(theirs.body)).toContain('money_account');
    expect(JSON.stringify(theirs.body)).not.toContain('Geheimes Sparbuch');
  });

  it('a closed guardianship keeps the name and birth date it was closed with', async () => {
    const person = `/persons/${w.g.personId}`;
    const change = (body: object) => api.patch(person, body);
    expect((await change({ lastName: 'Brinkmann-Test' })).status).toBe(200);
    await set({ status: 'closed', end_reason: 'death', end_on: '2026-10-20', end_known_on: '2026-10-20' });
    expect((await change({ birthDate: '1940-01-01' })).body.type).toMatch(/guardianship-closed$/);
  });

  it('no cache keeps an answer about a person', async () => {
    for (const path of [url(), `${url()}/entries`, `/persons/${w.g.personId}`, '/auth/me']) {
      const { headers } = await ctx.app.inject({ url: `/api/v1${path}`, headers: { cookie: o.cookies.owner } });
      expect([headers['cache-control'], headers['x-content-type-options'], headers['referrer-policy']], path).toEqual(['no-store', 'nosniff', 'same-origin']);
    }
  });

  it('the public demo builds no export and anonymises nobody', async () => {
    config.demoMode = true;
    try {
      for (const r of [await api.get(`/persons/${w.g.personId}/export`), await api.post(`/persons/${w.g.personId}/anonymise`, {}), await api.post('/exports/full', {})]) expect(r).toMatchObject({ status: 403, body: { type: expect.stringMatching(/\/demo$/) } });
    } finally {
      config.demoMode = false;
    }
  });
});
