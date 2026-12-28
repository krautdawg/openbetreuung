import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { balanceCheck, ledgerLines, loadBooks, periodFigures } from '../../src/server/betreuung/balance.ts';
import { shareOf } from '../../src/shared/betreuung/common.ts';
import { reset, setupOrganization, testApp } from '../helpers.ts';
import { addAccount, addAsset, addEntry, addGuardianship, addStatement, addTransfer, HANDBOOK, HANDBOOK_TOTALS, handbookYear, secondYear, workedYear, YEAR_1, YEAR_1_TOTALS, YEAR_2 } from './fixtures.ts';

const ctx = await testApp();
afterAll(() => ctx.close());
let org: string;
beforeEach(async () => {
  await reset(ctx.db);
  await setupOrganization(ctx.app);
  org = (await ctx.db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id;
});
const books = (gid: string) => loadBooks(ctx.db, gid);

describe('share', () => {
  it('rounds half up in whole cents, below zero too, and never through a float', () => {
    expect([1, 2, 3, 5].map((c) => shareOf(c, 1, 2))).toEqual([1, 1, 2, 3]);
    // floor((2c + 2) / 4): −1 → 0, −2 → −1, −3 → −1, −5 → −2
    expect([-1, -2, -3, -5].map((c) => shareOf(c, 1, 2))).toEqual([0, -1, -1, -2]);
    expect(shareOf(100, 1, 3)).toBe(33);
    expect(shareOf(200, 1, 3)).toBe(67);
    expect(shareOf(-100, 1, 3)).toBe(-33);
    expect(shareOf(-123, 1, 1)).toBe(-123);
    expect(shareOf(900_000_000_000_001, 1, 3)).toBe(300_000_000_000_000);
  });
});

describe('two worked years', () => {
  it('adds up the first year as calculated by hand', async () => {
    const w = await workedYear(ctx.db, org);
    const f = periodFigures(await books(w.g.id), YEAR_1);
    expect(f.totals).toEqual(YEAR_1_TOTALS);
    const sums = f.accounts.map((a) => ({ opening: a.full.openingCents, income: a.full.incomeCents, expenses: a.full.expensesCents, closing: a.full.closingCents, own: a.share.closingCents }));
    expect(sums).toEqual([
      { opening: 124_050, income: 1_748_990, expenses: 1_289_490, closing: 583_550, own: 583_550 },
      { opening: 500_001, income: 32_001, expenses: 0, closing: 532_002, own: 266_001 },
      { opening: 3500, income: 20_000, expenses: 3510, closing: 19_990, own: 19_990 },
    ]);
    expect(f.accounts[1]!.share).toMatchObject({ openingCents: 250_001, incomeCents: 16_000 });
    expect(f.assets.map((a) => [a.share.openingCents, a.share.revaluedCents, a.share.closingCents])).toEqual([[300_000, 18_000, 318_000], [-60_000, 12_000, -48_000]]);
    // 200.00 into the cash box, 300.00 to the savings book of which half is the person's.
    expect(f.ownTransfers).toEqual({ incomeCents: 35_000, expensesCents: 50_000 });
    expect(f.transferShareDifferenceCents).toBe(-15_000);
    expect(f.inTransit).toEqual([]);
  });

  it('carries the closing of the first year into the second, and names money on its way in both', async () => {
    const w = await workedYear(ctx.db, org);
    const second = await secondYear(ctx.db, w);
    const id = await addTransfer(ctx.db, w.g, w.entries.lateOut, second.lateIn);
    const b = await books(w.g.id);
    const [one, two] = [periodFigures(b, YEAR_1), periodFigures(b, YEAR_2)];
    expect(two.totals).toMatchObject({ openingCents: one.totals.closingCents, incomeCents: 170_000, expensesCents: 98_000, closingCents: 1_139_541 + 72_000 });
    const transit = [{ transferId: id, amountCents: 50_000, outOn: '2026-10-30', inOn: '2026-11-02' }];
    expect(one.inTransit).toEqual(transit);
    expect(two.inTransit).toEqual(transit);
    expect(one.totals).toEqual(YEAR_1_TOTALS);
  });

  it('checks every account against the bank, with a state for each month end', async () => {
    const w = await workedYear(ctx.db, org);
    const b = await books(w.g.id);
    const check = await balanceCheck(ctx.db, b, YEAR_1);
    expect(check.map((c) => c.state)).toEqual(['match', 'match', 'match']);
    // The bank's side of the joint account is the full amount.
    expect(check[1]).toMatchObject({ computedCents: 532_002, declaredCents: 532_002, differenceCents: 0 });
    expect(check[0]!.months.map((m) => m.day)).toHaveLength(11);
    expect(check[0]!.months[0]).toEqual({ day: '2025-11-30', state: 'missing' });
  });
});

describe('the handbook example', () => {
  it('gives the printed totals', async () => {
    const h = await handbookYear(ctx.db, org);
    const b = await books(h.g.id);
    const f = periodFigures(b, HANDBOOK);
    expect(f.totals).toMatchObject(HANDBOOK_TOTALS);
    const own = Object.fromEntries(f.accounts.map((a) => [a.label, a.share.closingCents]));
    expect(own).toEqual({ Barkasse: 2500, Girokonto: 110_200, 'Sparbuch B': 932_300, 'Sparbuch C': 66_100 });
    expect(f.accounts.find((a) => a.label === 'Sparbuch C')!.share).toMatchObject({ openingCents: 65_000, incomeCents: 1100 });
    expect((await balanceCheck(ctx.db, b, HANDBOOK)).every((c) => c.state === 'match')).toBe(true);
  });
});

describe('ledger', () => {
  it('splits a third so that the shares add up to the share of the balance, on every line', async () => {
    const g = await addGuardianship(ctx.db, org);
    const a = await addAccount(ctx.db, g, 'savings', 'Zu dritt', 100, { share_num: 1, share_den: 3 });
    for (const [on, c] of [['2025-11-02', 1], ['2025-11-03', 1], ['2025-11-04', 1], ['2025-11-05', -2], ['2025-11-06', -101], ['2025-11-07', -50]] as const) await addEntry(ctx.db, g, a, on, c, 'Bewegung');
    const b = await books(g.id);
    const lines = ledgerLines(b, a, YEAR_1);
    expect(lines.map((l) => l.balanceAfterCents)).toEqual([101, 102, 103, 101, 0, -50]);
    // share of the balance: 33 → 34, 34, 34, 34, 0, −17
    expect(lines.map((l) => l.shareCents)).toEqual([1, 0, 0, 0, -34, -17]);
    expect(lines.map((l) => l.receiptNo)).toEqual(['1-01', '1-02', '1-03', '1-04', '1-05', '1-06']);
    const own = periodFigures(b, YEAR_1).accounts[0]!.share;
    expect(own).toMatchObject({ openingCents: 33, incomeCents: 1, expensesCents: 51, closingCents: -17, revaluedCents: 0 });
  });

  it('adds a thousand small amounts exactly', async () => {
    const g = await addGuardianship(ctx.db, org);
    const a = await addAccount(ctx.db, g, 'current', 'Girokonto', 0);
    await ctx.db.insertInto('ledger_entry').values(Array.from({ length: 1000 }, () => ({ organization_id: org, guardianship_id: g.id, account_id: a, booked_on: '2025-12-01', amount_cents: 10 }))).execute();
    expect(periodFigures(await books(g.id), YEAR_1).totals.closingCents).toBe(10_000);
  });

  it('counts neither proposals nor voided bookings', async () => {
    const g = await addGuardianship(ctx.db, org);
    const a = await addAccount(ctx.db, g, 'current', 'Girokonto', 1000);
    await addEntry(ctx.db, g, a, '2025-12-01', -300, 'Vorschlag', { status: 'proposed' });
    const wrong = await addEntry(ctx.db, g, a, '2025-12-01', -400, 'Falsch');
    await ctx.db.updateTable('ledger_entry').set({ status: 'voided', void_reason: 'doppelt', voided_at: new Date() }).where('id', '=', wrong).execute();
    expect(periodFigures(await books(g.id), YEAR_1).totals).toMatchObject({ expensesCents: 0, closingCents: 1000 });
  });

  it('starts bookings later from the balance declared the day before', async () => {
    const g = await addGuardianship(ctx.db, org);
    const a = await addAccount(ctx.db, g, 'current', 'Girokonto', 1000, { ledger_from: YEAR_2.from });
    await addEntry(ctx.db, g, a, '2026-11-03', 500, 'Rente');
    expect(periodFigures(await books(g.id), YEAR_2).totals.closingCents).toBeNull();
    expect((await balanceCheck(ctx.db, await books(g.id), YEAR_2))[0]).toMatchObject({ state: 'missing', openingMissing: true });
    await addStatement(ctx.db, g, a, YEAR_1.to, 1200);
    const b = await books(g.id);
    expect(periodFigures(b, YEAR_1).totals).toMatchObject({ openingCents: 1000, incomeCents: 0, revaluedCents: 200, closingCents: 1200 });
    expect(periodFigures(b, YEAR_2).totals).toMatchObject({ openingCents: 1200, incomeCents: 500, revaluedCents: 0, closingCents: 1700 });
  });
});

describe('declared balances', () => {
  it('puts the bank before a typed balance and that before an import, and calls a contradiction by its name', async () => {
    const g = await addGuardianship(ctx.db, org);
    const a = await addAccount(ctx.db, g, 'current', 'Girokonto', 1000);
    const state = async () => (await balanceCheck(ctx.db, await books(g.id), YEAR_1))[0]!;
    await addStatement(ctx.db, g, a, '2026-10-28', 1000);
    expect(await state()).toMatchObject({ state: 'missing', computedCents: 1000, declaredCents: null, otherDay: '2026-10-28' });
    await addStatement(ctx.db, g, a, YEAR_1.to, 1000, 'import', YEAR_1.from);
    expect(await state()).toMatchObject({ state: 'match', otherDay: null });
    await addStatement(ctx.db, g, a, YEAR_1.to, 1000, 'typed');
    expect((await state()).state).toBe('match');
    await addStatement(ctx.db, g, a, YEAR_1.to, 2250, 'statement', YEAR_1.from);
    const s = await state();
    expect(s).toMatchObject({ state: 'differs', declaredCents: 2250, differenceCents: 1250 });
    expect(s.declared.map((d) => [d.source, d.cents])).toEqual([['statement', 2250], ['typed', 1000], ['import', 1000]]);
  });

  it('never earns more than "declared" without a ledger, and leaves out what the person manages alone', async () => {
    const g = await addGuardianship(ctx.db, org);
    const home = await addAccount(ctx.db, g, 'care_home', 'Barbetrag im Heim', 4000);
    await addAccount(ctx.db, g, 'current', 'Eigenes Konto', 9900, { self_managed: true, ledger_from: null });
    await addStatement(ctx.db, g, home, YEAR_1.to, 5500);
    const b = await books(g.id);
    expect((await balanceCheck(ctx.db, b, YEAR_1)).map((c) => c.state)).toEqual(['declared']);
    const f = periodFigures(b, YEAR_1);
    expect(f.totals).toMatchObject({ openingCents: 4000, revaluedCents: 1500, closingCents: 5500 });
    expect(f.accounts[1]).toMatchObject({ counted: false, label: 'Eigenes Konto' });
  });
});

describe('what comes and goes', () => {
  it('shows new, revalued and gone items on their own lines and keeps the equation', async () => {
    const g = await addGuardianship(ctx.db, org);
    const joint = await addAccount(ctx.db, g, 'savings', 'Gemeinsames Sparbuch', 1001, { share_num: 1, share_den: 2, iban: 'DE02120300000000202051' });
    await ctx.db.updateTable('money_account').set({ closed_on: '2026-03-31' }).where('id', '=', joint).execute();
    await addAccount(ctx.db, g, 'savings', 'Eigenes Sparbuch', 1001, { tracked_from: '2026-04-01', ledger_from: '2026-04-01', iban: 'DE02120300000000202051' });
    await addAsset(ctx.db, g, 'vehicle', 'Rollator mit Motor', { '2025-11-01': 5000 }, { held_until: '2026-02-01' });
    await addAsset(ctx.db, g, 'claim', 'Darlehen an den Bruder', { '2026-05-01': 700 }, { held_from: '2020-01-01', found_on: '2026-04-20' });
    const f = periodFigures(await books(g.id), YEAR_1);
    // opening 501 + 5000; new 1001 + 700; gone −501 − 5000
    expect(f.totals).toEqual({ openingCents: 5501, addedCents: 1701, incomeCents: 0, expensesCents: 0, revaluedCents: 0, removedCents: -5501, closingCents: 1701 });
    const next = periodFigures(await books(g.id), YEAR_2);
    expect(next.accounts.map((a) => a.label)).toEqual(['Eigenes Sparbuch']);
    expect(next.totals.openingCents).toBe(1701);
  });

  it('keeps assets out of the sum when the court counts money only, and stays unknown without a value', async () => {
    const g = await addGuardianship(ctx.db, org);
    await addAccount(ctx.db, g, 'current', 'Girokonto', 1000);
    await addAsset(ctx.db, g, 'household', 'Hausrat', {}, { held_from: '2025-11-01' });
    expect(periodFigures(await books(g.id), YEAR_1).totals.closingCents).toBeNull();
    await ctx.db.updateTable('guardianship').set({ balance_scope: 'money_only' }).where('id', '=', g.id).execute();
    const f = periodFigures(await books(g.id), YEAR_1);
    expect(f.totals.closingCents).toBe(1000);
    expect(f.assets).toHaveLength(1);
  });
});
