import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayIn } from '../../../src/shared/dates.ts';
import { extensions } from '../../../src/server/extensions.ts';
import { Problem } from '../../../src/server/http/problem.ts';
import { reset, testApp } from '../../helpers.ts';
import { addAccount, addAsset, addEntry, addGuardianship, addPeriod, addStatement, betreuungOrg, draftPaper, eur, filePaper, finalisePaper, workedYear, YEAR_1, YEAR_1_TOTALS, YEAR_2 } from '../fixtures.ts';

let ctx: Awaited<ReturnType<typeof testApp>>;
let o: Awaited<ReturnType<typeof betreuungOrg>>;
const today = todayIn('Europe/Berlin');
beforeAll(async () => { ctx = await testApp(); });
beforeEach(async () => { await reset(ctx.db); o = await betreuungOrg(ctx); });
afterAll(() => ctx.close());

const person = { firstName: 'Helga', lastName: 'Brinkmann' };
const create = async (over: Record<string, unknown> = {}) => {
  const r = await o.as('owner').post('/guardianships', { person, ...over });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};
const keys = (body: { owed: { key: string }[] }) => body.owed.map((p) => p.key);
const cutoffs = async (id: string) => (await ctx.db.selectFrom('reporting_period').select(['ends_on', 'set_by']).where('guardianship_id', '=', id).orderBy('ends_on').execute()).map((p) => `${p.ends_on} ${p.set_by}`);
const actions = async () => (await ctx.db.selectFrom('audit_event').select('action').orderBy('id').execute()).map((a) => a.action);

describe('setup', () => {
  it('starts with a name only and lists what is still open', async () => {
    const g = await create();
    expect(g).toMatchObject({ status: 'setup', person: { firstName: 'Helga' }, effectiveOn: null, exempt: false, inventoryLocked: false });
    expect(g.setupSteps.filter((s: { done: boolean }) => s.done).map((s: { key: string }) => s.key)).toEqual(['person']);
    const no = await o.as('owner').post(`/guardianships/${g.id}/activate`);
    expect(no).toMatchObject({ status: 409, body: { type: expect.stringContaining('setup-incomplete') } });
    expect(no.body.errors.map((e: { field: string }) => e.field)).toEqual(['relationship', 'includesAssets', 'effectiveOn', 'booksFrom']);
  });

  it('nephew with asset administration: inventory, yearly report and account, no first report', async () => {
    const g = await create({ relationship: 'other_family', includesAssets: true, effectiveOn: '2025-11-01', booksFrom: '2025-11-01', courtOrdersAnswered: true });
    expect(keys(g)).toEqual(['inventory', 'annual_report', 'account']);
    expect(g.exempt).toBe(false);
    expect(g.setupSteps.find((s: { key: string }) => s.key === 'court_orders').done).toBe(true);
    const on = await o.as('owner').post(`/guardianships/${g.id}/activate`);
    expect(on).toMatchObject({ status: 200, body: { status: 'active' } });
    expect((await cutoffs(g.id))[0]).toBe('2026-10-31 suggestion');
    // Pressed twice: nothing breaks.
    expect((await o.as('owner').post(`/guardianships/${g.id}/activate`)).status).toBe(200);
  });

  it('daughter: exempt, an overview instead of the account, and a first report only on request', async () => {
    const g = await create({ relationship: 'child', includesAssets: true, effectiveOn: '2025-11-01', booksFrom: '2025-11-01' });
    expect(g.exempt).toBe(true);
    expect(keys(g)).toContain('overview');
    expect(keys(g)).not.toContain('account');
    expect(keys(g)).not.toContain('initial_report');
    const asked = await o.as('owner').patch(`/guardianships/${g.id}`, { initialReportRequestedOn: '2025-12-01' });
    expect(keys(asked.body)).toContain('initial_report');
  });

  it('a lifted exemption brings the account back', async () => {
    const g = await create({ relationship: 'child', includesAssets: true, effectiveOn: '2025-11-01', booksFrom: '2025-11-01' });
    const r = await o.as('owner').patch(`/guardianships/${g.id}`, { exemptionLiftedOn: '2026-03-01' });
    expect(r.body.exempt).toBe(false);
    expect(keys(r.body)).toContain('account');
  });

  it('without asset administration there are reports only', async () => {
    const g = await create({ relationship: 'sibling', includesAssets: false, effectiveOn: '2025-11-01', booksFrom: '2025-11-01' });
    expect(keys(g)).toEqual(expect.arrayContaining(['annual_report']));
    for (const k of ['inventory', 'account', 'overview']) expect(keys(g)).not.toContain(k);
  });

  it('taken over mid-way: the books begin later only when the inventory was handed in', async () => {
    const g = await create({ relationship: 'other_family', includesAssets: true, effectiveOn: '2024-05-01', booksFrom: '2026-05-01' });
    const url = `/guardianships/${g.id}`;
    expect((await o.as('owner').post(`${url}/activate`)).body.errors).toMatchObject([{ field: 'booksFrom' }]);
    const mark = await o.as('owner').put(`${url}/duties/inventory/once`, { courtDueOn: null, courtLetterOn: null, note: null, doneOn: '2024-05-20', notNeededReason: null });
    expect(mark, JSON.stringify(mark.body)).toMatchObject({ status: 200, body: { doneOn: '2024-05-20' } });
    expect((await o.as('owner').post(`${url}/activate`)).status).toBe(200);
    expect((await cutoffs(g.id))[0]).toBe('2027-04-30 suggestion');
    // Not handed in after all: the books begin with the appointment.
    const h = await create({ relationship: 'other_family', includesAssets: true, effectiveOn: '2024-05-01', booksFrom: '2024-05-01' });
    expect((await o.as('owner').post(`/guardianships/${h.id}/activate`)).status).toBe(200);
  });

  it('names the field of a wrong entry', async () => {
    const bad = async (body: object) => (await o.as('owner').post('/guardianships', { person, ...body })).body.errors?.[0]?.field;
    expect(await bad({ effectiveOn: '2026-02-01', booksFrom: '2026-01-01' })).toBe('booksFrom');
    expect(await bad({ pocketMoneyAgreedOn: '2026-01-01' })).toBe('pocketMoneyCents');
    expect(await bad({ person: { ...person, postalCode: '123' } })).toBe('person.postalCode');
  });
});

describe('details', () => {
  it('changes case and person under one version, and refuses a stale one', async () => {
    const g = await create();
    const change = (version: string, payload: object) => ctx.app.inject({ method: 'PATCH', url: `/api/v1/guardianships/${g.id}`, headers: { cookie: o.cookies.owner, 'if-match': `"${version}"` }, payload });
    const r = await change(g.version, { courtName: 'Amtsgericht Musterstadt', person: { city: 'Verden' } });
    expect(r.json()).toMatchObject({ courtName: 'Amtsgericht Musterstadt', person: { city: 'Verden', firstName: 'Helga' } });
    expect((await change(g.version, { fileNumber: '1' })).statusCode).toBe(412);
    expect(await actions()).toEqual(expect.arrayContaining(['guardianship.created', 'guardianship.updated', 'person.updated']));
  });

  it('a running guardianship keeps what its deadlines depend on', async () => {
    const g = await addGuardianship(ctx.db, o.organizationId);
    expect(await o.as('owner').patch(`/guardianships/${g.id}`, { relationship: null })).toMatchObject({ status: 400, body: { errors: [{ field: 'relationship' }] } });
  });

  it('moves accounts, assets, drafts and proposed cut-offs with the first day of the books', async () => {
    const g = await addGuardianship(ctx.db, o.organizationId, { effective_on: '2025-10-01' });
    const a = await addAccount(ctx.db, g, 'current', 'Girokonto', eur(100));
    const s = await addAsset(ctx.db, g, 'securities', 'Fonds', { '2025-11-01': eur(10) });
    await addPeriod(ctx.db, g, '2026-10-31');
    await draftPaper(ctx.db, g, 'inventory', { from: '2025-11-01', to: '2025-11-01' });
    const r = await o.as('owner').patch(`/guardianships/${g.id}`, { booksFrom: '2025-10-01' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await ctx.db.selectFrom('money_account').select(['tracked_from', 'ledger_from']).where('id', '=', a).executeTakeFirst()).toEqual({ tracked_from: '2025-10-01', ledger_from: '2025-10-01' });
    expect(await ctx.db.selectFrom('asset').innerJoin('asset_value', 'asset_id', 'asset.id').select(['held_from', 'valued_on']).where('asset.id', '=', s).executeTakeFirst()).toEqual({ held_from: '2025-10-01', valued_on: '2025-10-01' });
    expect(await ctx.db.selectFrom('filing').select(['covers_from', 'covers_to']).executeTakeFirst()).toEqual({ covers_from: '2025-10-01', covers_to: '2025-10-01' });
    expect((await cutoffs(g.id))[0]).toBe('2026-09-30 suggestion');
  });

  it('does not move the books under a finished paper or past an account', async () => {
    const g = await addGuardianship(ctx.db, o.organizationId, { effective_on: '2025-10-01' });
    await filePaper(ctx.db, g, 'inventory', { from: '2025-11-01', to: '2025-11-01' }, '2025-11-20');
    expect(await o.as('owner').patch(`/guardianships/${g.id}`, { booksFrom: '2025-10-01' })).toMatchObject({ status: 409, body: { type: expect.stringContaining('opening-locked') } });
    const h = await addGuardianship(ctx.db, o.organizationId, { effective_on: '2025-10-01' });
    await addAccount(ctx.db, h, 'savings', 'Sparbuch', 0, { tracked_from: '2025-12-01' });
    expect(await o.as('owner').patch(`/guardianships/${h.id}`, { booksFrom: '2026-01-01' })).toMatchObject({ status: 409, body: { type: expect.stringContaining('books-from-conflict') } });
  });
});

describe('overview and list', () => {
  it('shows the year that waits for its account, with the hand-calculated totals', async () => {
    const w = await workedYear(ctx.db, o.organizationId);
    const v = (await o.as('owner').get(`/guardianships/${w.g.id}/overview`)).body;
    expect(v).toMatchObject({ personName: 'Helga Brinkmann', periodEndsOn: YEAR_1.to, figures: { range: YEAR_1, totals: YEAR_1_TOTALS } });
    expect(v.checks.map((c: { state: string }) => c.state)).toEqual(['match', 'match', 'match']);
    // Girokonto: twelve month ends, the last one the balance of the bank.
    expect(v.months.filter((m: { accountId: string }) => m.accountId === w.accounts.current)).toHaveLength(12);
    expect(v.months).toContainEqual({ accountId: w.accounts.current, day: YEAR_1.to, state: 'match', computedCents: 583_550 });
    expect(v.papers).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'account', coversTo: YEAR_1.to, status: 'open', filingId: null })]));
    expect(v.waiting).toMatchObject({ proposedContacts: 0, proposedEntries: 0 });
    expect(v.waiting.withoutReceipt).toBeGreaterThan(0);
    const list = (await o.as('owner').get('/guardianships')).body;
    expect(list).toMatchObject([{ id: w.g.id, balanceState: 'match', nextDuty: { doneOn: null } }]);
  });

  it('in the running year each account is compared on the last day the bank named a balance', async () => {
    const start = addDays(today, -60);
    const g = await addGuardianship(ctx.db, o.organizationId, { effective_on: start, books_from: start });
    const a = await addAccount(ctx.db, g, 'current', 'Girokonto', eur(100));
    await addPeriod(ctx.db, g, addDays(start, 364));
    const on = addDays(today, -20);
    await addStatement(ctx.db, g, a, on, eur(100));
    await addEntry(ctx.db, g, a, addDays(today, -5), eur(-10), 'Apotheke');
    const v = async () => (await o.as('owner').get(`/guardianships/${g.id}/overview`)).body;
    expect(await v()).toMatchObject({ figures: { range: { from: start, to: today } }, checks: [{ state: 'match', day: on }] });
    await addEntry(ctx.db, g, a, addDays(today, -30), eur(-7), 'Drogerie');
    expect((await v()).checks[0]).toMatchObject({ state: 'differs', day: on });
    expect((await o.as('owner').get('/guardianships')).body[0].balanceState).toBe('differs');
  });

  it('hides money and papers from a role without these rights', async () => {
    const g = await create();
    const v = (await o.as('owner').get(`/guardianships/${g.id}/overview`)).body;
    expect(v).toMatchObject({ status: 'setup', figures: null, checks: null });
  });
});

describe('end, undo, close, reopen', () => {
  const noted = { courtDueOn: null, courtLetterOn: null, note: null, doneOn: null, notNeededReason: 'laut Schreiben vom 3.2. nicht nötig' };

  it('death: closing cut-off, closing papers, closed only when they are settled, then read-only', async () => {
    const w = await workedYear(ctx.db, o.organizationId);
    const url = `/guardianships/${w.g.id}`;
    await filePaper(ctx.db, w.g, 'account', YEAR_1, '2026-11-20');
    const end = await o.as('owner').post(`${url}/end`, { reason: 'death', endOn: '2026-12-10', knownOn: '2026-12-12' });
    expect(end, JSON.stringify(end.body)).toMatchObject({ status: 200, body: { status: 'ended', endReason: 'death', endOn: '2026-12-10', endKnownOn: '2026-12-12' } });
    expect(await cutoffs(w.g.id)).toEqual([`${YEAR_1.to} suggestion`, '2026-12-10 end']);
    const closing = end.body.owed.filter((p: { when: string }) => p.when === 'end').map((p: { key: string }) => p.key);
    expect(closing.length).toBeGreaterThan(0);

    const no = await o.as('owner').post(`${url}/close`, {});
    expect(no).toMatchObject({ status: 409, body: { type: expect.stringContaining('papers-open') } });
    // Not only the closing papers: a claim or a year that is still open would be lost, for a closed case reminds of nothing.
    expect(no.body.papers.sort()).toEqual([...closing, 'allowance', 'allowance', 'annual_report', 'inventory'].sort());
    const open = async () => (await o.as('owner').get(`${url}/duties`)).body.filter((d: { ruleKey: string; doneOn: unknown; notNeededReason: unknown }) => !d.doneOn && !d.notNeededReason && !['review', 'bank_export'].includes(d.ruleKey)) as { ruleKey: string; occurrence: string }[];
    const mark = async (d: { ruleKey: string; occurrence: string }) => expect((await o.as('owner').put(`${url}/duties/${d.ruleKey}/${d.occurrence}`, noted)).status, d.ruleKey).toBe(200);
    for (const d of (await open()).filter((x) => closing.includes(x.ruleKey))) await mark(d);
    const lost = await o.as('owner').post(`${url}/close`, {});
    expect(lost).toMatchObject({ status: 409, body: { detail: expect.stringContaining('zum 10.12.2026') } });
    for (const d of await open()) await mark(d);
    const closed = await o.as('owner').post(`${url}/close`, { certificateReturnedOn: '2026-12-20' });
    expect(closed).toMatchObject({ status: 200, body: { status: 'closed', deleteAfter: '2036-12-10', certificateReturnedOn: '2026-12-20' } });

    for (const r of [await o.as('owner').patch(url, { fileNumber: 'x' }), await o.as('owner').post(`${url}/contacts`, { happenedOn: '2026-12-01', kind: 'visit' }), await o.as('owner').post(`${url}/duties`, { title: 'Etwas', dueOn: '2027-01-01' })]) expect(r).toMatchObject({ status: 409, body: { type: expect.stringContaining('guardianship-closed') } });
    expect((await o.as('owner').get(`${url}/overview`)).status).toBe(200);
    expect((await o.as('owner').get(`${url}/duties`)).body.filter((d: { doneOn: unknown; notNeededReason: unknown }) => !d.doneOn && !d.notNeededReason).map((d: { ruleKey: string }) => d.ruleKey)).toEqual(['deletion_review']);

    expect((await o.as('owner').post(`${url}/reopen`, { reason: 'Rückfrage des Gerichts' })).body.status).toBe('ended');
    expect(await actions()).toEqual(expect.arrayContaining(['guardianship.ended', 'guardianship.closed', 'guardianship.reopened']));
  });

  it('change of guardian: other papers than after a death, and undo restores the running year', async () => {
    const w = await workedYear(ctx.db, o.organizationId);
    const url = `/guardianships/${w.g.id}`;
    const end = await o.as('owner').post(`${url}/end`, { reason: 'guardian_change', endOn: '2026-12-10' });
    expect(end.body.endKnownOn).toBe('2026-12-10');
    expect(keys(end.body)).toContain('final_report');
    const undone = await o.as('owner').post(`${url}/undo-end`);
    expect(undone.body).toMatchObject({ status: 'active', endOn: null, endReason: null });
    expect(await cutoffs(w.g.id)).toEqual([`${YEAR_1.to} suggestion`, `${YEAR_2.to} suggestion`]);
  });

  it('an end on an existing cut-off turns it into the closing one', async () => {
    const w = await workedYear(ctx.db, o.organizationId);
    await o.as('owner').post(`/guardianships/${w.g.id}/end`, { reason: 'lifted', endOn: YEAR_1.to });
    expect(await cutoffs(w.g.id)).toEqual([`${YEAR_1.to} end`]);
  });

  it('an end inside a year already handed in needs no new cut-off; a finished one is reopened first', async () => {
    const w = await workedYear(ctx.db, o.organizationId);
    const paper = await draftPaper(ctx.db, w.g, 'account', YEAR_1);
    await finalisePaper(ctx.db, w.g, paper);
    const url = `/guardianships/${w.g.id}`;
    const body = { reason: 'lifted', endOn: '2026-10-15' };
    expect(await o.as('owner').post(`${url}/end`, body)).toMatchObject({ status: 409, body: { type: expect.stringContaining('period-locked') } });
    await ctx.db.updateTable('filing').set({ status: 'submitted', submitted_on: '2026-11-20', submitted_via: 'post' }).where('id', '=', paper).execute();
    const end = await o.as('owner').post(`${url}/end`, body);
    expect(end.status, JSON.stringify(end.body)).toBe(200);
    expect(await cutoffs(w.g.id)).toEqual([`${YEAR_1.to} suggestion`]);
  });

  it('cannot be undone once a closing paper is finished, nor end twice, early or in the future', async () => {
    const w = await workedYear(ctx.db, o.organizationId);
    const url = `/guardianships/${w.g.id}`;
    const end = (endOn: string) => o.as('owner').post(`${url}/end`, { reason: 'lifted', endOn });
    expect((await end('2025-01-01')).status).toBe(400);
    expect((await end(addDays(today, 1))).status).toBe(400);
    expect((await end('2026-12-10')).status).toBe(200);
    expect((await end('2026-12-10')).status).toBe(409);
    await finalisePaper(ctx.db, w.g, await draftPaper(ctx.db, w.g, 'final_report', { from: '2026-12-10', to: '2026-12-10' }));
    expect(await o.as('owner').post(`${url}/undo-end`)).toMatchObject({ status: 409, body: { type: expect.stringContaining('closing-paper-final') } });
  });
});

describe('roles', () => {
  it('Mithilfe keeps the case, Lesezugriff only reads, another organisation sees nothing', async () => {
    const g = await create();
    const url = `/guardianships/${g.id}`;
    expect((await o.as('staff').patch(url, { fileNumber: '1 XVII 2/26' })).status).toBe(200);
    expect((await o.as('reader').get(url)).status).toBe(200);
    for (const r of [await o.as('reader').patch(url, { fileNumber: 'x' }), await o.as('reader').post('/guardianships', { person }), await o.as('reader').post(`${url}/activate`)]) expect(r.status).toBe(403);
  });
});

describe('limit of a hosted edition', () => {
  it('is asked inside the transaction of creating and reopening; refused, nothing is stored', async () => {
    const g = await addGuardianship(ctx.db, o.organizationId, { status: 'closed', end_reason: 'lifted', end_on: '2026-10-15' });
    const people = await ctx.db.selectFrom('person').select('id').execute();
    const asked: unknown[] = [];
    extensions.push({ name: 'test', limits: { assertCanAdd: async ({ db, what }) => { asked.push([what, db.isTransaction]); throw new Problem(402, 'plan-limit', 'Grenze erreicht.'); } } });
    try {
      expect((await o.as('owner').post('/guardianships', { person })).status).toBe(402);
      expect((await o.as('owner').post(`/guardianships/${g.id}/reopen`, { reason: 'Rückfrage des Gerichts' })).status).toBe(402);
    } finally {
      extensions.length = 0;
    }
    expect(asked).toEqual([['guardianship', true], ['guardianship', true]]);
    expect(await ctx.db.selectFrom('person').select('id').execute()).toEqual(people);
    expect((await ctx.db.selectFrom('guardianship').select('status').execute()).map((r) => r.status)).toEqual(['closed']);
  });
});
