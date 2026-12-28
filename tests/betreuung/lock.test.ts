import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadBooks, periodFigures } from '../../src/server/betreuung/balance.ts';
import { ensureCutoffs, ensureNextCutoff } from '../../src/server/betreuung/cutoffs.ts';
import { paperChain, requireOpenDay } from '../../src/server/betreuung/lock.ts';
import { reset, setupOrganization, testApp } from '../helpers.ts';
import { addEntry, addGuardianship, addTransfer, correctPaper, draftPaper, eur, filePaper, finalisePaper, secondYear, submitPaper, workedYear, YEAR_1, YEAR_2, type Worked } from './fixtures.ts';

const ctx = await testApp();
afterAll(() => ctx.close());
const db = ctx.db;
let org: string;
let w: Worked;
beforeEach(async () => {
  await reset(db);
  await setupOrganization(ctx.app);
  org = (await db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id;
  w = await workedYear(db, org);
});
const constraint = (p: Promise<unknown>) => p.then(() => 'accepted', (e: { constraint?: string }) => e.constraint);
const locks = () => db.selectFrom('guardianship').select(['locked_through', 'correcting_from', 'correcting_to']).where('id', '=', w.g.id).executeTakeFirstOrThrow();

describe('two filed years', () => {
  it('links the late transfer after the first year is locked, corrects year 1 while year 2 stays locked, and calls year 2 outdated', async () => {
    const one = await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    expect(await locks()).toEqual({ locked_through: YEAR_1.to, correcting_from: null, correcting_to: null });

    const second = await secondYear(db, w);
    // One half lies in the locked year, the other does not: the pair may still be joined.
    await addTransfer(db, w.g, w.entries.lateOut, second.lateIn);
    const two = await filePaper(db, w.g, 'account', YEAR_2, '2027-11-20');
    expect((await paperChain(db, w.g.id)).map((p) => [p.version, p.openingCents, p.closingCents, p.outdated])).toEqual([[1, 617_551, 1_139_541, false], [1, 1_139_541, 1_211_541, false]]);

    const v2 = await correctPaper(db, w.g, one);
    expect(await locks()).toEqual({ locked_through: YEAR_2.to, correcting_from: YEAR_1.from, correcting_to: YEAR_1.to });
    // Year 1 is open: the pharmacy was 54.00.
    await db.transaction().execute(async (tx) => {
      await tx.updateTable('ledger_entry').set({ status: 'voided', void_reason: 'Zahlendreher', voided_at: new Date() }).where('id', '=', w.entries.pharmacy).execute();
      await addEntry(tx, w.g, w.accounts.current, '2026-07-20', eur(-54), 'Apotheke', { replaces_id: w.entries.pharmacy });
    });
    // Year 2 is not.
    expect(await constraint(addEntry(db, w.g, w.accounts.current, '2026-12-01', -100, 'Zweites Jahr'))).toBe('period_locked');
    await expect(requireOpenDay(db, w.g.id, '2026-12-01')).rejects.toMatchObject({ type: 'period-locked', extra: { filingId: two } });
    await expect(requireOpenDay(db, w.g.id, '2026-07-20')).resolves.toBeUndefined();

    await finalisePaper(db, w.g, v2);
    await submitPaper(db, v2, '2027-12-01');
    const b = await loadBooks(db, w.g.id);
    expect(periodFigures(b, YEAR_1).totals).toMatchObject({ expensesCents: 1_293_900, closingCents: 1_138_641 });
    expect(periodFigures(b, YEAR_2).totals).toMatchObject({ openingCents: 1_138_641, incomeCents: 170_000, expensesCents: 98_000, closingCents: 1_210_641 });
    expect((await paperChain(db, w.g.id)).map((p) => [p.version, p.outdated])).toEqual([[2, false], [1, true]]);
    expect(await locks()).toEqual({ locked_through: YEAR_2.to, correcting_from: null, correcting_to: null });
    expect(await constraint(addEntry(db, w.g, w.accounts.current, '2026-07-21', -100, 'Wieder zu'))).toBe('period_locked');

    // The second year gets its own correction and is right again.
    const two2 = await correctPaper(db, w.g, two, 'Der Anfangsbestand hat sich geändert');
    await finalisePaper(db, w.g, two2);
    expect((await paperChain(db, w.g.id)).map((p) => p.outdated)).toEqual([false, false]);
  });

  it('compares the first account with the inventory', async () => {
    await filePaper(db, w.g, 'inventory', { from: YEAR_1.from, to: YEAR_1.from }, '2025-11-20', { openingCents: null, closingCents: 617_550 });
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    expect(await paperChain(db, w.g.id)).toMatchObject([{ kind: 'account', outdated: true }]);
  });

  it('never calls an overview without an opening outdated', async () => {
    await filePaper(db, w.g, 'overview', YEAR_1, '2026-11-20', { openingCents: null, closingCents: 5 });
    await filePaper(db, w.g, 'overview', YEAR_2, '2027-11-20', { openingCents: null, closingCents: 7 });
    expect((await paperChain(db, w.g.id)).map((p) => p.outdated)).toEqual([false, false]);
  });
});

describe('a booking while the account is being finished', () => {
  it('waits for the paper and is then refused; one that was first is part of the paper', async () => {
    const paper = await draftPaper(db, w.g, 'account', YEAR_1);
    let booking: Promise<unknown> | undefined;
    let settled = false;
    let printed = 0;
    await db.transaction().execute(async (tx) => {
      await tx.selectFrom('guardianship').select('id').where('id', '=', w.g.id).forUpdate().execute();
      booking = constraint(addEntry(db, w.g, w.accounts.current, '2026-08-01', eur(-10), 'Zur gleichen Zeit'));
      void booking.then(() => (settled = true));
      await new Promise((r) => setTimeout(r, 300));
      expect(settled).toBe(false);
      printed = periodFigures(await loadBooks(tx, w.g.id), YEAR_1).totals.closingCents!;
      await finalisePaper(tx, w.g, paper);
    });
    expect(await booking).toBe('period_locked');
    expect(periodFigures(await loadBooks(db, w.g.id), YEAR_1).totals.closingCents).toBe(printed);
  });

  it('holds the paper back until a booking that came first is in', async () => {
    const paper = await draftPaper(db, w.g, 'account', YEAR_1);
    let finalise: Promise<void> | undefined;
    await db.transaction().execute(async (tx) => {
      await addEntry(tx, w.g, w.accounts.current, '2026-08-01', eur(-10), 'War zuerst da');
      finalise = db.transaction().execute(async (tx2) => {
        await tx2.selectFrom('guardianship').select('id').where('id', '=', w.g.id).forUpdate().execute();
        await finalisePaper(tx2, w.g, paper);
      });
      await new Promise((r) => setTimeout(r, 200));
    });
    await finalise;
    expect((await paperChain(db, w.g.id))[0]!.closingCents).toBe(1_139_541 - 1000);
  });
});

describe('cut-offs', () => {
  const ends = async (id: string) => (await db.selectFrom('reporting_period').select(['ends_on', 'set_by']).where('guardianship_id', '=', id).orderBy('ends_on').execute()).map((p) => p.ends_on);

  it('suggests one year from the start of the books, and the next one after that day', async () => {
    const g = await addGuardianship(db, org, { person: { first_name: 'Werner', last_name: 'Albrecht' } });
    expect(await ensureNextCutoff(db, g.id, '2025-11-01')).toEqual(['2026-10-31']);
    expect(await ensureNextCutoff(db, g.id, '2026-10-31')).toEqual([]);
    expect(await ensureNextCutoff(db, g.id, '2026-11-01')).toEqual(['2027-10-31']);
    expect(await ends(g.id)).toEqual(['2026-10-31', '2027-10-31']);
    const events = await db.selectFrom('audit_event').select(['action', 'actor_label']).where('action', '=', 'period.created').execute();
    expect(events).toHaveLength(2);
  });

  it('follows a cut-off the court moved, catches up over several years, and leaves an ended guardianship alone', async () => {
    const g = await addGuardianship(db, org, { person: { first_name: 'Werner', last_name: 'Albrecht' }, books_from: '2023-11-01', effective_on: '2023-02-28' });
    await db.insertInto('reporting_period').values({ organization_id: org, guardianship_id: g.id, ends_on: '2023-12-31', set_by: 'court' }).execute();
    expect(await ensureNextCutoff(db, g.id, '2026-01-01')).toEqual(['2024-12-31', '2025-12-31', '2026-12-31']);
    await db.updateTable('guardianship').set({ status: 'ended', end_reason: 'death', end_on: '2026-12-31' }).where('id', '=', g.id).execute();
    expect(await ensureNextCutoff(db, g.id, '2030-01-01')).toEqual([]);
  });

  it('runs for every active guardianship', async () => {
    const g = await addGuardianship(db, org, { person: { first_name: 'Werner', last_name: 'Albrecht' } });
    await ensureCutoffs(db);
    expect((await ends(g.id)).at(-1)! >= new Date().toISOString().slice(0, 10)).toBe(true);
    expect((await ends(w.g.id)).slice(0, 2)).toEqual([YEAR_1.to, YEAR_2.to]);
  });
});
