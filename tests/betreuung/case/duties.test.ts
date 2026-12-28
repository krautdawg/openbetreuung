import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dutiesOf, startedMonths, type DutyFacts, type DutyMark } from '../../../src/server/betreuung/duties.ts';
import { calendarOf } from '../../../src/server/betreuung/calendar.ts';
import { addDays, addMonthsKeepDay, todayIn } from '../../../src/shared/dates.ts';
import type { Duty } from '../../../src/shared/betreuung/duties.ts';
import { DUTY_SOURCE, TELL_AT_ONCE } from '../../../src/shared/betreuung/law.ts';
import { reset, testApp } from '../../helpers.ts';
import { addAsset, addGuardianship, addPeriod, betreuungOrg, draftPaper, eur, filePaper, YEAR_1 } from '../fixtures.ts';

const facts = (over: Partial<DutyFacts> = {}): DutyFacts => ({
  status: 'active', createdOn: '2025-12-01', effectiveOn: '2025-12-01', booksFrom: '2025-12-01', reviewOn: null, includesAssets: true, relationship: 'other_family',
  courtExemptOn: null, exemptionLiftedOn: null, initialReportRequestedOn: null, endReason: null, endOn: null, endKnownOn: null, deleteAfter: null,
  overviewIntervalYears: 1, allowanceMode: 'undecided', cutoffs: [], filings: [], additions: [], imports: [], ...over,
});
const mark = (ruleKey: string, occurrence: string, over: Partial<DutyMark> = {}): DutyMark => ({ id: '00000000-0000-4000-8000-000000000001', ruleKey, occurrence, title: null, courtDueOn: null, courtLetterOn: null, note: null, doneOn: null, notNeededReason: null, ...over });
const paper = (kind: DutyFacts['filings'][number]['kind'], coversTo: string, submittedOn: string | null, claimsAllowance = false) => ({ id: `${kind}-${coversTo}`, kind, coversFrom: '2025-12-01', coversTo, status: submittedOn ? 'submitted' as const : 'draft' as const, submittedOn, claimsAllowance, namesEnd: false });
const of = (list: Duty[], key: string) => list.filter((d) => d.ruleKey === key);
const run = (over: Partial<DutyFacts>, today: string, marks: DutyMark[] = []) => dutiesOf(facts(over), marks, today);
const cut = (endsOn: string, setBy: 'court' | 'suggestion' | 'end' = 'suggestion') => ({ endsOn, setBy });

describe('papers', () => {
  it('list of assets four weeks after the appointment, as a suggestion with its paragraph', () => {
    expect(of(run({}, '2025-12-02'), 'inventory')).toMatchObject([{ dueOn: '2025-12-29', origin: 'suggestion', source: { law: '§ 1835 Abs. 1 BGB' }, hint: null, daysLeft: 27 }]);
    expect(of(run({ includesAssets: false }, '2025-12-02'), 'inventory')).toEqual([]);
  });

  it('supplement for everything found or opened once the list is settled, due at once', () => {
    const additions = [{ id: 'a1', label: 'Wertpapierdepot', on: '2026-03-01', enteredOn: '2026-03-04' }];
    expect(of(run({ additions }, '2026-03-05'), 'supplement')).toEqual([]);
    const done = { additions, filings: [paper('inventory', '2025-12-01', '2025-12-20')] };
    expect(of(run(done, '2026-03-05'), 'supplement')).toMatchObject([{ occurrence: 'a1', subject: 'Wertpapierdepot', dueOn: '2026-03-04', origin: 'law', doneOn: null }]);
    expect(of(run({ ...done, filings: [...done.filings, paper('inventory', '2026-03-01', '2026-03-02')] }, '2026-03-05'), 'supplement')[0]!.doneOn).toBeNull();
    expect(of(run({ ...done, filings: [...done.filings, paper('inventory', '2026-03-01', '2026-03-10')] }, '2026-03-11'), 'supplement')[0]!.doneOn).toBe('2026-03-10');
  });

  it('first report after three months, ending on the last day of a short month; on request within one month', () => {
    expect(of(run({ relationship: 'none', effectiveOn: '2026-11-30', booksFrom: '2026-11-30', createdOn: '2026-11-30' }, '2026-12-01'), 'initial_report')).toMatchObject([{ dueOn: '2027-02-28', origin: 'law', source: { url: expect.stringContaining('1863') } }]);
    expect(of(run({ initialReportRequestedOn: '2026-01-31' }, '2026-02-01'), 'initial_report')).toMatchObject([{ dueOn: '2026-02-28', origin: 'suggestion' }]);
    expect(of(run({}, '2026-02-01'), 'initial_report')).toEqual([]);
    expect(of(run({ relationship: 'none' }, '2025-12-02'), 'inventory')[0]!.hint).toBe('with_initial_report');
  });

  it('yearly report and account one month after the cut-off; the date of the court wins', () => {
    const cutoffs = [cut('2026-11-30')];
    expect(of(run({ cutoffs }, '2026-12-01'), 'account')).toMatchObject([{ dueOn: '2026-12-30', origin: 'suggestion' }]);
    expect(of(run({ cutoffs }, '2026-12-01'), 'annual_report')).toMatchObject([{ dueOn: '2026-12-30' }]);
    const court = run({ cutoffs }, '2026-12-05', [mark('account', '2026-11-30', { courtDueOn: '2027-01-31', courtLetterOn: '2026-12-04' })]);
    expect(of(court, 'account')).toMatchObject([{ dueOn: '2027-01-31', origin: 'court', courtLetterOn: '2026-12-04', daysLeft: 57 }]);
    expect(of(court, 'annual_report')[0]!.origin).toBe('suggestion');
  });

  it('exempt: an overview, only every n years when the court allowed it; a lifted exemption brings the account', () => {
    const cutoffs = [cut('2026-11-30'), cut('2027-11-30'), cut('2028-11-30')];
    const list = run({ relationship: 'child', cutoffs, overviewIntervalYears: 2 }, '2028-12-01');
    expect(of(list, 'account')).toEqual([]);
    expect(of(list, 'overview').map((d) => d.occurrence)).toEqual(['2027-11-30']);
    expect(of(list, 'annual_report')).toHaveLength(3);
    const lifted = run({ relationship: 'child', cutoffs, exemptionLiftedOn: '2027-03-01' }, '2028-12-01');
    expect(of(lifted, 'overview').map((d) => d.occurrence)).toEqual(['2026-11-30']);
    expect(of(lifted, 'account').map((d) => d.occurrence)).toEqual(['2027-11-30', '2028-11-30']);
  });

  it('exempt, first period shorter than a year: owed all the same, for a court that goes by calendar years or that moved the day', () => {
    const overviews = (booksFrom: string, days: string[], more = {}) => of(run({ relationship: 'child', effectiveOn: booksFrom, booksFrom, createdOn: booksFrom, cutoffs: days.map((d) => cut(d)), ...more }, '2027-01-02'), 'overview').map((d) => d.occurrence);
    expect(overviews('2025-05-01', ['2025-12-31', '2026-12-31'])).toEqual(['2025-12-31', '2026-12-31']);
    expect(overviews('2025-11-01', ['2026-09-30'])).toEqual(['2026-09-30']);
    // Every second one, counted anew from one that was handed in earlier than it had to be.
    expect(overviews('2024-05-01', ['2024-12-31', '2025-12-31', '2026-12-31'], { overviewIntervalYears: 2, filings: [paper('overview', '2024-12-31', '2025-01-10')] })).toEqual(['2024-12-31', '2026-12-31']);
  });

  it('handed in is done, and stays done while a correction is a draft', () => {
    const filings = [paper('account', '2026-11-30', '2026-12-20'), { ...paper('account', '2026-11-30', null), id: 'v2' }];
    expect(of(run({ cutoffs: [cut('2026-11-30')], filings }, '2027-01-01'), 'account')).toMatchObject([{ doneOn: '2026-12-20', filingId: 'v2' }]);
  });
});

describe('allowance and expenses', () => {
  it('appears on the anniversary with 450 euros and 30 June of the next year', () => {
    expect(of(run({}, '2026-11-30'), 'allowance')).toEqual([]);
    expect(of(run({}, '2026-12-01'), 'allowance')).toMatchObject([{ occurrence: '2026-12-01', amountCents: 45_000, dueOn: '2027-06-30', origin: 'law', hint: 'own_application', source: { law: '§ 1878 Abs. 3 und 4 BGB' } }]);
  });

  it('takes the amount in force when the claim fell due', () => {
    const amounts = of(run({ effectiveOn: '2024-11-01', booksFrom: '2024-11-01', createdOn: '2024-11-01' }, '2026-11-02'), 'allowance').map((d) => [d.occurrence, d.amountCents]);
    expect(amounts).toEqual([['2025-11-01', 42_500], ['2026-11-01', 45_000]]);
  });

  it('second year without a report: stays open although the first year was claimed', () => {
    const filings = [paper('annual_report', '2026-11-30', '2026-12-10', true)];
    const list = of(run({ filings }, '2027-12-02'), 'allowance');
    expect(list).toMatchObject([{ occurrence: '2026-12-01', doneOn: '2026-12-10', hint: null }, { occurrence: '2027-12-01', doneOn: null, hint: 'own_application' }]);
    // A report handed in before the anniversary, or without the claim, settles nothing.
    expect(of(run({ filings: [paper('annual_report', '2026-11-30', '2026-11-30', true)] }, '2026-12-02'), 'allowance')[0]!.doneOn).toBeNull();
    expect(of(run({ filings: [paper('annual_report', '2026-11-30', '2026-12-10')] }, '2026-12-12'), 'allowance')[0]!.doneOn).toBeNull();
    expect(of(run({}, '2026-12-12', [mark('allowance', '2026-12-01', { doneOn: '2026-12-05' })]), 'allowance')[0]!.doneOn).toBe('2026-12-05');
  });

  it('ends inside a year: the day the order took effect does not count, so seven months end on the 1st and the eighth begins on the 2nd (§§ 187, 188 BGB)', () => {
    expect(['2026-12-01', '2027-01-01', '2027-01-02', '2027-07-01', '2027-07-02', '2027-12-01'].map((d) => startedMonths('2026-12-01', d))).toEqual([1, 1, 2, 7, 8, 12]);
    expect(startedMonths('2026-01-31', '2026-02-28')).toBe(1);
    const last = (endOn: string) => of(run({ status: 'ended', endReason: 'lifted', endOn, endKnownOn: endOn }, '2027-12-05'), 'allowance').at(-1);
    expect(last('2027-07-01')).toMatchObject({ occurrence: '2027-07-01', amountCents: 26_250, dueOn: '2028-06-30' });
    expect(last('2027-07-02')).toMatchObject({ occurrence: '2027-07-02', amountCents: 30_000, dueOn: '2028-06-30' });
    // On the anniversary the year is full, and nothing of the next one has begun.
    expect(last('2027-12-01')).toMatchObject({ occurrence: '2027-12-01', amountCents: 45_000 });
  });

  it('is not listed when waived, itemised, or over before the case was set up here', () => {
    expect(of(run({ allowanceMode: 'waived' }, '2026-12-02'), 'allowance')).toEqual([]);
    expect(of(run({ createdOn: '2027-07-01' }, '2027-07-01'), 'allowance')).toEqual([]);
  });

  it('itemised: fifteen months from the first day of each year', () => {
    const list = run({ allowanceMode: 'itemised' }, '2026-12-02');
    expect(of(list, 'expenses')).toMatchObject([{ dueOn: '2027-03-01', origin: 'law', source: { law: '§ 1877 Abs. 4 BGB' } }, { dueOn: '2028-03-01' }]);
    expect(of(list, 'allowance')).toEqual([]);
  });
});

describe('other deadlines', () => {
  it('review as the order says; three months after the oldest import of an open account', () => {
    const list = run({ reviewOn: '2030-11-30', imports: [{ accountId: 'a', on: '2026-01-31' }, { accountId: 'b', on: '2026-03-15' }] }, '2026-04-01');
    expect(of(list, 'review')).toMatchObject([{ dueOn: '2030-11-30', origin: 'court' }]);
    expect(of(list, 'bank_export')).toMatchObject([{ dueOn: '2026-04-30', source: null }]);
    const next = run({ imports: [{ accountId: 'a', on: '2026-01-31' }] }, '2026-05-02', [mark('bank_export', '2026-04-30', { doneOn: '2026-05-01' })]);
    expect(of(next, 'bank_export').map((d) => [d.dueOn, d.doneOn])).toEqual([['2026-04-30', '2026-05-01'], ['2026-07-31', null]]);
  });

  it('closing papers one month after it became known; no yearly paper for the closing cut-off', () => {
    const end = { status: 'ended' as const, endOn: '2026-12-10', endKnownOn: '2026-12-31', cutoffs: [cut('2026-11-30'), cut('2026-12-10', 'end')] };
    const death = run({ ...end, endReason: 'death' }, '2027-01-01');
    expect(of(death, 'end_notice')).toMatchObject([{ dueOn: '2027-01-31' }]);
    expect(of(death, 'final_overview')).toHaveLength(1);
    expect(of(death, 'annual_report').map((d) => d.occurrence)).toEqual(['2026-11-30']);
    expect(of(death, 'account').map((d) => d.occurrence)).toEqual(['2026-11-30']);
    const change = run({ ...end, endReason: 'guardian_change' }, '2027-01-01');
    expect(of(change, 'final_report')).toHaveLength(1);
    expect(of(change, 'final_account')).toHaveLength(1);
    expect(of(change, 'end_notice')).toEqual([]);
    expect(of(run({ ...end, endReason: 'death', filings: [paper('overview', '2026-12-10', '2027-01-05')] }, '2027-01-06'), 'final_overview')[0]!.doneOn).toBe('2027-01-05');
  });

  it('closing overview: one handed in for the year before anyone knew of the end does not count, its correction does', () => {
    const end = { relationship: 'child' as const, status: 'ended' as const, endReason: 'death' as const, endOn: '2026-10-20', endKnownOn: '2026-12-15', cutoffs: [cut('2026-11-30')] };
    const yearly = { ...paper('overview', '2026-11-30', '2026-12-05'), id: 'v1' };
    const final = (...filings: DutyFacts['filings']) => of(run({ ...end, filings }, '2026-12-20'), 'final_overview')[0]!;
    expect(final(yearly)).toMatchObject({ doneOn: null, filingId: 'v1', hint: 'correct_overview' });
    expect(final(yearly, { ...yearly, id: 'v2', submittedOn: null, status: 'draft' })).toMatchObject({ doneOn: null, filingId: 'v2', hint: null });
    expect(final({ ...yearly, id: 'v2', submittedOn: '2026-12-18', namesEnd: true })).toMatchObject({ doneOn: '2026-12-18', hint: null });
  });

  it('closed: only what was settled, and the day to think about deleting', () => {
    const list = run({ status: 'closed', endReason: 'death', endOn: '2026-12-10', endKnownOn: '2026-12-10', deleteAfter: '2036-12-10' }, '2027-02-01', [mark('end_notice', 'once', { doneOn: '2027-01-02' })]);
    expect(list.map((d) => d.ruleKey)).toEqual(['end_notice', 'deletion_review']);
  });

  it('not needed keeps the reason; own ones keep their title; the list is sorted by day', () => {
    const list = run({}, '2025-12-02', [mark('inventory', 'once', { notNeededReason: 'laut Schreiben vom 3.2. nicht nötig' }), mark('own', 'x', { title: 'Termin beim Gericht', courtDueOn: '2025-12-10' })]);
    expect(list[0]).toMatchObject({ ruleKey: 'own', title: 'Termin beim Gericht', dueOn: '2025-12-10', source: null });
    expect(of(list, 'inventory')[0]!.notNeededReason).toContain('nicht nötig');
    expect(list.map((d) => d.dueOn)).toEqual([...list.map((d) => d.dueOn)].sort());
  });

  it('every rule with a paragraph links to it with the day it was checked', () => {
    for (const d of run({ relationship: 'none', cutoffs: [cut('2026-11-30')], reviewOn: '2030-01-01' }, '2026-12-02')) expect(d.source).toMatchObject({ law: expect.stringContaining('§'), url: expect.stringMatching(/^https:\/\/www\.gesetze-im-internet\.de\//), asOf: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
  });

  it('names § 1864 (2) BGB wherever acquired assets are to be reported at once: § 1835 (1) S. 3 sets no period', () => {
    expect(TELL_AT_ONCE.find((x) => x.key === 'acquired')!.law).toBe('§ 1835 Abs. 1 Satz 3, § 1864 Abs. 2 BGB');
    expect(DUTY_SOURCE.supplement!.law).toBe('§ 1835 Abs. 1 Satz 3, §§ 1846, 1864 Abs. 2 BGB');
  });
});

describe('routes', () => {
  let ctx: Awaited<ReturnType<typeof testApp>>;
  let o: Awaited<ReturnType<typeof betreuungOrg>>;
  beforeAll(async () => { ctx = await testApp(); });
  beforeEach(async () => { await reset(ctx.db); o = await betreuungOrg(ctx); });
  afterAll(() => ctx.close());
  const none = { courtDueOn: null, courtLetterOn: null, note: null, doneOn: null, notNeededReason: null };
  const today = todayIn('Europe/Berlin');

  it('keeps the date of the court, takes it back, and refuses what is not a deadline here', async () => {
    const g = await addGuardianship(ctx.db, o.organizationId);
    await addPeriod(ctx.db, g, YEAR_1.to);
    const url = `/guardianships/${g.id}/duties`;
    const put = await o.as('owner').put(`${url}/account/${YEAR_1.to}`, { ...none, courtDueOn: '2027-01-31', courtLetterOn: '2026-12-04' });
    expect(put).toMatchObject({ status: 200, body: { dueOn: '2027-01-31', origin: 'court' } });
    const read = async () => ((await o.as('reader').get(url)).body as Duty[]).find((d) => d.ruleKey === 'account')!;
    expect(await read()).toMatchObject({ dueOn: '2027-01-31', courtLetterOn: '2026-12-04' });
    await o.as('owner').put(`${url}/account/${YEAR_1.to}`, none);
    expect(await read()).toMatchObject({ id: null, dueOn: '2026-11-30', origin: 'suggestion' });
    expect((await o.as('owner').put(`${url}/overview/${YEAR_1.to}`, none)).status).toBe(404);
    expect((await o.as('owner').put(`${url}/account/${YEAR_1.to}`, { ...none, doneOn: addDays(today, 1) })).body.errors[0].field).toBe('doneOn');
    expect((await o.as('reader').put(`${url}/account/${YEAR_1.to}`, none)).status).toBe(403);
  });

  it('an inherited portfolio after the list of assets asks for a supplement', async () => {
    const g = await addGuardianship(ctx.db, o.organizationId);
    await filePaper(ctx.db, g, 'inventory', { from: YEAR_1.from, to: YEAR_1.from }, '2025-11-20');
    await addAsset(ctx.db, g, 'securities', 'Geerbtes Depot', { '2026-08-01': eur(4000) });
    const list = (await o.as('owner').get(`/guardianships/${g.id}/duties`)).body as Duty[];
    expect(list.find((d) => d.ruleKey === 'supplement')).toMatchObject({ subject: 'Geerbtes Depot', dueOn: today, origin: 'law', source: { law: expect.stringContaining('1835') } });
  });

  it('reads the claim from the content of a yearly report', async () => {
    const start = addMonthsKeepDay(today, -13);
    const g = await addGuardianship(ctx.db, o.organizationId, { effective_on: start, books_from: start });
    const id = await draftPaper(ctx.db, g, 'annual_report', { from: start, to: addDays(addMonthsKeepDay(start, 12), -1) }, { content: JSON.stringify({ allowance: 'claim' }) });
    const { finalisePaper, submitPaper } = await import('../fixtures.ts');
    await finalisePaper(ctx.db, g, id);
    await submitPaper(ctx.db, id, today);
    const list = (await o.as('owner').get(`/guardianships/${g.id}/duties`)).body as Duty[];
    expect(list.find((d) => d.ruleKey === 'allowance')).toMatchObject({ doneOn: today, filingId: id });
  });

  it('own deadlines: add, move, delete; a computed one cannot be deleted', async () => {
    const g = await addGuardianship(ctx.db, o.organizationId);
    const url = `/guardianships/${g.id}/duties`;
    const own = await o.as('staff').post(url, { title: 'Termin beim Gericht', dueOn: '2027-02-03' });
    expect(own).toMatchObject({ status: 201, body: { ruleKey: 'own', title: 'Termin beim Gericht', dueOn: '2027-02-03' } });
    const at = `${url}/own/${own.body.occurrence}`;
    expect((await o.as('owner').put(at, { ...none, courtDueOn: '2027-02-10', note: 'verlegt' })).body).toMatchObject({ dueOn: '2027-02-10', note: 'verlegt', title: 'Termin beim Gericht' });
    expect((await o.as('owner').put(at, none)).status).toBe(400);
    expect((await o.as('owner').del(`${url}/${own.body.id}`)).status).toBe(204);
    expect((await o.as('owner').del(`${url}/${own.body.id}`)).status).toBe(404);
  });

  it('calendar: open deadlines, neutral titles, the same UID after a date moved', async () => {
    const g = await addGuardianship(ctx.db, o.organizationId);
    await addPeriod(ctx.db, g, YEAR_1.to);
    const url = `/guardianships/${g.id}`;
    await o.as('owner').post(`${url}/duties`, { title: 'Anruf bei Frau Brinkmann', dueOn: '2027-02-03' });
    const load = async () => (await o.as('reader').get(`${url}/calendar.ics`));
    const first = await load();
    expect(first.headers['content-type']).toContain('text/calendar');
    const uid = `UID:account-${YEAR_1.to}-${g.id}@openbetreuung`;
    const flat = (s: string) => s.replace(/\r\n /g, '');
    expect(flat(first.body)).toContain(uid);
    await o.as('owner').put(`${url}/duties/account/${YEAR_1.to}`, { ...none, courtDueOn: '2027-01-31', courtLetterOn: '2026-12-04' });
    const second = flat((await load()).body);
    expect(second.split(uid)).toHaveLength(2);
    expect(second).toMatch(new RegExp(`${uid}[\\s\\S]*?DTSTART;VALUE=DATE:20270131[\\s\\S]*?Vom Gericht gesetzt\\\\, Schreiben vom 04\\.12\\.2026`));
    for (const secret of ['Brinkmann', 'Helga', 'Musterstadt', '345/25']) expect(second).not.toContain(secret);
    await o.as('owner').put(`${url}/duties/account/${YEAR_1.to}`, { ...none, doneOn: today });
    expect(flat((await load()).body)).not.toContain(uid);
  });

  it('calendar lines end with CRLF, hold at most 75 octets, and the sequence grows', () => {
    const list = run({ cutoffs: [cut('2026-11-30')] }, '2026-12-01');
    const a = calendarOf('g', list, 'de', new Date('2026-12-01T08:00:00Z'));
    for (const line of a.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(a.replaceAll('\r\n', '')).not.toContain('\n');
    const seq = (s: string) => Number(/SEQUENCE:(\d+)/.exec(s)![1]);
    expect(seq(calendarOf('g', list, 'de', new Date('2026-12-01T08:00:01Z')))).toBeGreaterThan(seq(a));
    expect(seq(a)).toBeLessThan(2 ** 31);
  });

  it('settings: defaults, change with version, only for Betreuer:in', async () => {
    const s = (await o.as('reader').get('/betreuung-settings')).body;
    expect(s).toEqual({ version: '0', agentsEnabled: false, agentsEnabledAt: null, reminderMail: true, reminderDays: [28, 7, 0] });
    const r = await o.as('owner').patch('/betreuung-settings', { agentsEnabled: true, reminderDays: [1, 14, 1] });
    expect(r, JSON.stringify(r.body)).toMatchObject({ status: 200, body: { agentsEnabled: true, reminderMail: true, reminderDays: [14, 1] } });
    expect(r.body.agentsEnabledAt).not.toBeNull();
    expect((await ctx.app.inject({ method: 'PATCH', url: '/api/v1/betreuung-settings', headers: { cookie: o.cookies.owner, 'if-match': '"0"' }, payload: { agentsEnabled: false } })).statusCode).toBe(412);
    expect((await o.as('staff').patch('/betreuung-settings', { reminderMail: false })).status).toBe(403);
    expect((await o.as('owner').patch('/betreuung-settings', { agentsEnabled: false })).body.agentsEnabled).toBe(false);
  });
});
