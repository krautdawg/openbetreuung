import { describe, expect, it } from 'vitest';
import { orgToday } from '../../../src/server/tenant.ts';
import { addDays, addMonthsKeepDay } from '../../../src/shared/dates.ts';
import { addAccount, addEntry, addGuardianship, addPeriod, draftPaper, filePaper, workedYear, YEAR_1, YEAR_1_TOTALS } from '../fixtures.ts';
import { ledgerSuite, refusal } from './setup.ts';

const s = await ledgerSuite();

describe('cut-off days', () => {
  it('lists the periods without a gap, with sums and lock', async () => {
    const w = await workedYear(s.db, s.o.organizationId);
    await filePaper(s.db, w.g, 'account', YEAR_1, '2026-11-20');
    const list = (await s.api(w.g).get('/periods')).body;
    expect(list).toMatchObject([{ startsOn: '2025-11-01', endsOn: '2026-10-31', locked: true, tooLong: false, sums: YEAR_1_TOTALS }, { startsOn: '2026-11-01', endsOn: '2027-10-31', locked: false, sums: { openingCents: YEAR_1_TOTALS.closingCents } }]);
  });

  it('the court moves the year to 31 December: bookings of November and December change the period, none is lost', async () => {
    const g = await addGuardianship(s.db, s.o.organizationId);
    const a = await addAccount(s.db, g, 'current', 'Girokonto', 0);
    const p = await addPeriod(s.db, g, '2026-10-31');
    await addPeriod(s.db, g, '2027-10-31');
    for (const day of ['2026-10-31', '2026-11-05', '2026-12-31', '2027-01-01']) await addEntry(s.db, g, a, day, -100, 'Porto');
    const before = await s.db.selectFrom('ledger_entry').selectAll().orderBy('id').execute();
    const r = await s.api(g).patch(`/periods/${p}`, { endsOn: '2026-12-31', setBy: 'court', courtLetterOn: '2026-09-01' });
    expect(r.body).toMatchObject({ startsOn: '2025-11-01', endsOn: '2026-12-31', setBy: 'court', tooLong: false, movedEntries: 2, sums: { expensesCents: 300 } });
    expect(await s.db.selectFrom('ledger_entry').selectAll().orderBy('id').execute()).toEqual(before);
    // The app's own proposal follows a year after the new day.
    const list = (await s.api(g).get('/periods')).body as { endsOn: string; startsOn: string }[];
    expect(list.at(-1)!.endsOn >= (await orgToday(s.db, g.organizationId))).toBe(true);
    expect(list.map((x) => x.endsOn)).not.toContain('2027-10-31');
    expect(list.slice(1).every((x) => x.startsOn.endsWith('-01-01') && x.endsOn.endsWith('-12-31'))).toBe(true);
  });

  it('takes what was noted about the deadlines along, and leaves notes on the closing day alone', async () => {
    const g = await addGuardianship(s.db, s.o.organizationId, { relationship: 'child' });
    const p = await addPeriod(s.db, g, '2026-10-31');
    const put = (key: string, on: string, body: object) => s.o.as('owner').put(`/guardianships/${g.id}/duties/${key}/${on}`, { courtDueOn: null, courtLetterOn: null, note: null, doneOn: null, notNeededReason: null, ...body });
    for (const key of ['annual_report', 'overview']) expect((await put(key, '2026-10-31', { courtDueOn: '2027-02-15', courtLetterOn: '2026-09-01', note: 'Az. im Brief' })).status).toBe(200);
    const moved = await s.api(g).patch(`/periods/${p}`, { endsOn: '2026-09-30' });
    expect(moved.body).toMatchObject({ endsOn: '2026-09-30', movedMarks: 2 });
    const duties = (await s.api(g).get('/duties')).body as { ruleKey: string; occurrence: string; dueOn: string; note: string | null }[];
    expect(duties.filter((d) => d.occurrence === '2026-09-30').map((d) => [d.ruleKey, d.dueOn, d.note])).toEqual(expect.arrayContaining([['annual_report', '2027-02-15', 'Az. im Brief'], ['overview', '2027-02-15', 'Az. im Brief']]));
    expect(duties.some((d) => d.occurrence === '2026-10-31')).toBe(false);
    // The overview of that shorter first period can be begun: it is owed.
    expect((await s.api(g).post('/filings', { kind: 'overview', periodId: p })).status).toBe(201);
    expect((await s.api(g).patch(`/periods/${p}`, { setBy: 'court' })).body).toMatchObject({ movedMarks: 0 });
  });

  it('warns about more than twelve months unless the court said so', async () => {
    const g = await addGuardianship(s.db, s.o.organizationId);
    const p = await s.api(g).post('/periods', { endsOn: '2026-12-31', setBy: 'suggestion' });
    expect(p.body).toMatchObject({ tooLong: true });
    expect((await s.api(g).patch(`/periods/${p.body.id}`, { setBy: 'court' })).body).toMatchObject({ tooLong: false, movedEntries: 0 });
  });

  it('refuses a day before the books, a day twice, a filed one, one with a draft, and the end of the office', async () => {
    const w = await workedYear(s.db, s.o.organizationId);
    expect((await s.api(w.g).post('/periods', { endsOn: '2025-10-31' })).status).toBe(400);
    expect(refusal(await s.api(w.g).post('/periods', { endsOn: YEAR_1.to }))).toBe('409 period-exists');
    const draft = await draftPaper(s.db, w.g, 'account', YEAR_1);
    expect(refusal(await s.api(w.g).patch(`/periods/${w.periods[0]}`, { endsOn: '2026-12-31' }))).toBe('409 period-has-paper');
    await s.db.deleteFrom('filing').where('id', '=', draft).execute();
    await filePaper(s.db, w.g, 'account', YEAR_1, '2026-11-20');
    expect(refusal(await s.api(w.g).patch(`/periods/${w.periods[0]}`, { endsOn: '2026-12-31' }))).toBe('409 period-locked');
    expect(refusal(await s.api(w.g).del(`/periods/${w.periods[0]}`))).toBe('409 period-locked');
    expect(refusal(await s.api(w.g).post('/periods', { endsOn: '2026-06-30' }))).toBe('409 period-locked');
    await s.db.updateTable('reporting_period').set({ set_by: 'end' }).where('id', '=', w.periods[1]!).execute();
    expect(refusal(await s.api(w.g).del(`/periods/${w.periods[1]}`))).toBe('409 period-is-end');
    expect(refusal(await s.api(w.g).patch(`/periods/${w.periods[1]}`, { setBy: 'court' }))).toBe('409 period-is-end');
  });

  it('deleting the last one leaves a proposal in its place', async () => {
    const today = await orgToday(s.db, s.o.organizationId);
    const from = addMonthsKeepDay(today, -1);
    const g = await addGuardianship(s.db, s.o.organizationId, { effective_on: from, books_from: from });
    const p = await s.api(g).post('/periods', { endsOn: addDays(today, 30) });
    expect((await s.api(g).del(`/periods/${p.body.id}`)).status).toBe(204);
    expect((await s.api(g).get('/periods')).body).toMatchObject([{ startsOn: from, endsOn: addDays(addMonthsKeepDay(from, 12), -1), setBy: 'suggestion' }]);
  });
});
