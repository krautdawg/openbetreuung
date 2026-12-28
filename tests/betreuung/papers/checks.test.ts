import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { reset, testApp } from '../../helpers.ts';
import { checksOf } from '../../../src/server/betreuung/papers/checks.ts';
import { CHECK_KEYS, type PaperCheck } from '../../../src/shared/betreuung/filings.ts';
import type { FilingKind } from '../../../src/shared/betreuung/common.ts';
import { addAccount, addAsset, addEntry, addFile, addPeriod, addReceipt, addStatement, addTransfer, betreuungOrg, correctPaper, draftPaper, eur, filePaper, workedYear, YEAR_1, YEAR_2, type Worked } from '../fixtures.ts';

/** Every blocker and warning of design.md §3.5 on its own. */
const ctx = await testApp();
const { db } = ctx;
afterAll(() => ctx.close());
let w: Worked;
beforeEach(async () => {
  await reset(db);
  const o = await betreuungOrg(ctx);
  w = await workedYear(db, o.organizationId);
});
const TODAY = '2026-12-27';
const INVENTORY = { from: YEAR_1.from, to: YEAR_1.from };
const checks = async (kind: FilingKind, content: Record<string, unknown> = {}, range = YEAR_1, today = TODAY): Promise<PaperCheck[]> => {
  const id = await draftPaper(db, w.g, kind, range, { content: JSON.stringify(content) });
  const found = await checksOf(db, await db.selectFrom('filing').selectAll().where('id', '=', id).executeTakeFirstOrThrow(), today);
  await db.deleteFrom('filing').where('id', '=', id).execute();
  return found;
};
const one = async (key: PaperCheck['key'], ...args: Parameters<typeof checks>) => (await checks(...args)).filter((c) => c.key === key);
const g = (set: Record<string, unknown>) => db.updateTable('guardianship').set(set).where('id', '=', w.g.id).execute();
const fileInventory = () => filePaper(db, w.g, 'inventory', INVENTORY, '2025-12-01');
const self = (label = 'Taschengeldkonto') => addAccount(db, w.g, 'current', label, 0, { self_managed: true, ledger_from: null });

describe('blockers', () => {
  it('finds none in the worked year once the inventory is filed', async () => {
    await fileInventory();
    expect((await checks('account')).filter((c) => c.severity === 'blocker')).toEqual([]);
  });
  it('balance-differs: one cent, and two balances for one day', async () => {
    const id = await addStatement(db, w.g, w.accounts.current, YEAR_1.to, eur(5835.51), 'statement', YEAR_1.from);
    expect((await one('balance-differs', 'account'))[0]).toMatchObject({ severity: 'blocker', accountId: w.accounts.current });
    await db.deleteFrom('account_statement').where('account_id', '=', w.accounts.current).where('id', '<>', id).execute();
    expect((await one('balance-differs', 'account'))[0]).toMatchObject({ amountCents: 1, text: 'Girokonto weicht am 31.10.2026 um 0,01 € ab.' });
  });
  it('balance-missing, with the day that exists', async () => {
    await db.updateTable('account_statement').set({ covers_to: '2026-10-30' }).where('account_id', '=', w.accounts.savings).execute();
    expect((await one('balance-missing', 'account'))[0]!.text).toBe('Für Sparbuch mit der Schwester fehlt der Bestand am 31.10.2026. Es gibt einen vom 30.10.2026.');
    expect(await one('balance-missing', 'overview')).toHaveLength(1);
  });
  it('ledger-missing for every account but the one of the care home', async () => {
    const late = await addAccount(db, w.g, 'savings', 'Altes Sparbuch', 100, { ledger_from: null });
    const home = await addAccount(db, w.g, 'care_home', 'Barbetrag', 100);
    for (const a of [late, home]) await addStatement(db, w.g, a, YEAR_1.to, 100);
    expect((await one('ledger-missing', 'account')).map((c) => c.accountId)).toEqual([late]);
    expect(await one('ledger-missing', 'overview')).toEqual([]);
  });
  it('proposed-entries inside the period only', async () => {
    const id = await addEntry(db, w.g, w.accounts.current, '2026-02-02', -100, 'Vorschlag', { status: 'proposed' });
    await addEntry(db, w.g, w.accounts.current, '2026-12-02', -100, 'Vorschlag', { status: 'proposed' });
    expect(await one('proposed-entries', 'account')).toMatchObject([{ entryIds: [id] }]);
  });
  it('previous-open until the earlier paper is finished or marked as not needed; an exempt guardian owes only every other year', async () => {
    expect(await one('previous-open', 'account', {}, YEAR_2)).toMatchObject([{ day: YEAR_1.to, text: 'Vorher ist noch offen: Rechnungslegung bis 31.10.2026.' }]);
    await db.insertInto('duty_mark').values({ organization_id: w.g.organizationId, guardianship_id: w.g.id, rule_key: 'account', occurrence: YEAR_1.to, not_needed_reason: 'Geht in der Schlussrechnung auf' }).execute();
    expect(await one('previous-open', 'account', {}, YEAR_2)).toEqual([]);
    await db.deleteFrom('duty_mark').execute();
    await g({ relationship: 'child', overview_interval_years: 2 });
    expect(await one('previous-open', 'overview', {}, YEAR_2)).toEqual([]);
    await g({ overview_interval_years: 1 });
    expect(await one('previous-open', 'overview', {}, YEAR_2)).toHaveLength(1);
  });
  it('previous-open while an earlier paper is being corrected, the inventory too', async () => {
    const inventory = await fileInventory();
    const first = await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    expect(await one('previous-open', 'account', {}, YEAR_2)).toEqual([]);
    const draft = await correctPaper(db, w.g, first);
    expect(await one('previous-open', 'account', {}, YEAR_2)).toMatchObject([{ severity: 'blocker', day: YEAR_1.to, text: 'Vorher ist noch eine Korrektur offen: Rechnungslegung bis 31.10.2026.' }]);
    await db.deleteFrom('filing').where('id', '=', draft).execute();
    await correctPaper(db, w.g, inventory);
    expect(await one('previous-open', 'account', {}, YEAR_2)).toMatchObject([{ day: YEAR_1.from }]);
  });
  it('opening-differs: this year has to begin with what the paper before printed as its end', async () => {
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    expect(await one('opening-differs', 'account', {}, YEAR_2)).toEqual([]);
    await reset(db);
    w = await workedYear(db, (await betreuungOrg(ctx)).organizationId);
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20', { openingCents: 617_551, closingCents: 1_139_540 });
    expect(await one('opening-differs', 'account', {}, YEAR_2)).toMatchObject([{ severity: 'blocker', day: YEAR_1.to, amountCents: 1, items: ['1139541', '1139540'], text: 'Der Anfangsbestand 11.395,41 € ist nicht der Endbestand 11.395,40 € des Papiers davor (bis 31.10.2026).' }]);
    // The first account has to begin with the inventory.
    await reset(db);
    w = await workedYear(db, (await betreuungOrg(ctx)).organizationId);
    await filePaper(db, w.g, 'inventory', INVENTORY, '2025-12-01', { openingCents: null, closingCents: 1 });
    expect(await one('opening-differs', 'account')).toMatchObject([{ amountCents: 617_550 }]);
  });
  it('inventory-open for the first money paper, unless filed or handed in outside', async () => {
    expect(await one('inventory-open', 'account')).toHaveLength(1);
    await db.insertInto('duty_mark').values({ organization_id: w.g.organizationId, guardianship_id: w.g.id, rule_key: 'inventory', occurrence: 'once', done_on: '2025-12-01' }).execute();
    expect(await one('inventory-open', 'account')).toEqual([]);
    await db.deleteFrom('duty_mark').execute();
    await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    expect(await one('inventory-open', 'account', {}, YEAR_2)).toEqual([]);
  });
  it('period-running up to and including the last day; the closing notice may go out on it', async () => {
    expect(await one('period-running', 'account', {}, YEAR_1, YEAR_1.to)).toHaveLength(1);
    expect(await one('period-running', 'account', {}, YEAR_1, '2026-11-01')).toEqual([]);
    expect(await one('period-running', 'end_notice', {}, YEAR_1, YEAR_1.to)).toEqual([]);
  });
  it('answers-missing: the headings of each report, the consent reservation only where there is one', async () => {
    const missing = async (kind: FilingKind, content = {}) => (await one('answers-missing', kind, content))[0]?.items;
    expect(await missing('initial_report')).toEqual(['situation', 'goals', 'wishes']);
    expect(await missing('annual_report')).toEqual(['contacts', 'impression', 'goals', 'againstWill', 'need', 'view']);
    expect(await missing('final_report')).toEqual(['contacts', 'impression', 'goals', 'againstWill', 'view', 'changes', 'handover']);
    expect(await missing('end_notice')).toEqual(['handover']);
    expect(await missing('end_notice', { handoverTo: 'Karla' })).toEqual(['handover']);
    expect(await missing('end_notice', { handoverOpen: 'Die Erben sind noch nicht bekannt.' })).toBeUndefined();
    await g({ consent_reservation: 'Vermögen' });
    expect(await missing('annual_report', { need: 'Ja, weil …' })).toEqual(expect.arrayContaining(['need', 'consentNeed']));
  });
  it('not-discussed: a day that is over, or one of the two reasons', async () => {
    expect(await one('not-discussed', 'annual_report')).toHaveLength(1);
    expect(await one('not-discussed', 'annual_report', { discussedOn: '2027-01-05' })).toHaveLength(1);
    expect(await one('not-discussed', 'annual_report', { discussedOn: '2026-12-01' })).toEqual([]);
    expect(await one('not-discussed', 'annual_report', { notDiscussed: 'harm' })).toEqual([]);
  });
  it('group-unanswered: neither an entry nor "nicht vorhanden"', async () => {
    const open = (await one('group-unanswered', 'inventory', { none: ['real_estate'] }, INVENTORY))[0]!.items!;
    expect(open).toContain('vehicle');
    for (const k of ['bank', 'cash', 'securities', 'other_debt', 'real_estate']) expect(open).not.toContain(k);
    expect(await one('group-unanswered', 'inventory', {}, { from: '2026-05-01', to: '2026-05-01' })).toEqual([]);
  });
  it('value-missing for something without a value on or before the day', async () => {
    await addAsset(db, w.g, 'vehicle', 'Auto', { '2026-11-05': eur(4000) }, { held_from: '2026-02-01' });
    for (const kind of ['account', 'overview'] as const) expect(await one('value-missing', kind), kind).toMatchObject([{ items: ['Auto'] }]);
  });
  it('self-managed-proof until the declaration or the own assurance is there', async () => {
    const id = await self();
    expect(await one('self-managed-proof', 'account')).toMatchObject([{ accountId: id }]);
    expect(await one('self-managed-proof', 'account', { selfManaged: { [id]: { proof: 'guardian', on: '2026-11-02' } } })).toEqual([]);
    expect(await one('self-managed-proof', 'overview')).toEqual([]);
    // It stands outside every sum, so no balance is asked for.
    expect((await one('balance-missing', 'account')).filter((c) => c.accountId === id)).toEqual([]);
  });
});

describe('warnings', () => {
  it('vague-purpose: empty or only a word of the bank', async () => {
    const add = (purpose: string, over = {}) => addEntry(db, w.g, w.accounts.current, '2026-02-02', -100, purpose, over);
    const vague = [await add('SEPA-Lastschrift 4711'), await add('Überweisung'), await addEntry(db, w.g, w.accounts.current, '2026-02-03', -100, null as never)];
    await add('Überweisung', { explanation: 'Fußpflege' });
    await add('Sonstiges Werkzeug');
    expect((await one('vague-purpose', 'account'))[0]!.entryIds!.sort()).toEqual(vague.sort());
  });
  it('no-receipt: neither receipt nor reason; transfers and a waiver of the court excepted', async () => {
    await addReceipt(db, w.g, 'Rechnung', [w.entries.pharmacy]);
    await db.updateTable('ledger_entry').set({ receipt_mode: 'none', no_receipt_reason: 'Automat' }).where('id', '=', w.entries.magazines).execute();
    const ids = (await one('no-receipt', 'account'))[0]!.entryIds!;
    expect(ids).toContain(w.entries.shoes);
    for (const id of [w.entries.pharmacy, w.entries.magazines, w.entries.toCash]) expect(ids).not.toContain(id);
    await g({ receipts_waived_on: '2026-01-01' });
    expect(await one('no-receipt', 'account')).toEqual([]);
  });
  it('transfer-dates: two days and no note', async () => {
    const out = await addEntry(db, w.g, w.accounts.current, '2026-08-01', -100, 'Umbuchung');
    const into = await addEntry(db, w.g, w.accounts.cash, '2026-08-03', 100, 'Umbuchung');
    const t = await addTransfer(db, w.g, out, into);
    expect(await one('transfer-dates', 'account')).toMatchObject([{ entryIds: [out] }]);
    await db.updateTable('transfer').set({ date_note: 'Wochenende' }).where('id', '=', t).execute();
    expect(await one('transfer-dates', 'account')).toEqual([]);
  });
  it('self-withdrawal without the declaration of the person', async () => {
    const id = await addEntry(db, w.g, w.accounts.current, '2026-08-01', -2000, 'Bargeld', { self_withdrawn: true });
    expect(await one('self-withdrawal', 'account')).toMatchObject([{ entryIds: [id] }]);
    expect(await one('self-withdrawal', 'account', { withdrawalsDeclared: true })).toEqual([]);
  });
  it('pocket-money: a lump sum without the day it was agreed', async () => {
    await g({ pocket_money_cents: 10_000 });
    expect(await one('pocket-money', 'account')).toHaveLength(1);
    await g({ pocket_money_agreed_on: '2025-12-01' });
    expect(await one('pocket-money', 'account')).toEqual([]);
  });
  it('no-contacts: confirmed ones of the period count', async () => {
    const note = (happened_on: string, status: 'confirmed' | 'proposed') => db.insertInto('contact_note').values({ organization_id: w.g.organizationId, guardianship_id: w.g.id, happened_on, kind: 'visit', status }).execute();
    await note('2026-11-05', 'confirmed');
    await note('2026-05-05', 'proposed');
    expect(await one('no-contacts', 'annual_report')).toHaveLength(1);
    await note('2026-05-06', 'confirmed');
    expect(await one('no-contacts', 'annual_report')).toEqual([]);
  });
  it('duplicates: same day, amount and purpose on one account', async () => {
    const add = () => addEntry(db, w.g, w.accounts.current, '2026-08-01', -700, 'Fußpflege');
    const pair = [await add(), await add()];
    expect((await one('duplicates', 'account'))[0]!.entryIds!.sort()).toEqual(pair.sort());
  });
  it('transfer-unlinked: equal amounts on two own accounts', async () => {
    const pair = [await addEntry(db, w.g, w.accounts.current, '2026-08-01', -4400, 'Bargeld'), await addEntry(db, w.g, w.accounts.cash, '2026-08-02', 4400, 'Bargeld')];
    expect((await one('transfer-unlinked', 'account'))[0]!.entryIds).toEqual(expect.arrayContaining(pair));
    await addTransfer(db, w.g, pair[0]!, pair[1]!);
    expect((await one('transfer-unlinked', 'account')).flatMap((c) => c.entryIds)).not.toContain(pair[0]);
  });
  it('coverage-gap: names the days without a statement of the bank', async () => {
    const file = await addFile(db, w.g, 'statement', 'auszug.pdf');
    await db.insertInto('account_statement').values({ organization_id: w.g.organizationId, guardianship_id: w.g.id, account_id: w.accounts.savings, source: 'statement', covers_from: YEAR_1.from, covers_to: '2026-09-30', closing_cents: 1, file_id: file.id }).execute();
    const gap = (await one('coverage-gap', 'account')).find((c) => c.accountId === w.accounts.savings);
    expect(gap).toMatchObject({ severity: 'warning', items: ['2026-10-01', '2026-10-31'] });
  });
  it('in-transit: a transfer over the cut-off', async () => {
    await addTransfer(db, w.g, w.entries.lateOut, await addEntry(db, w.g, w.accounts.savings, '2026-11-02', eur(500), 'Umbuchung'));
    expect(await one('in-transit', 'account')).toMatchObject([{ amountCents: eur(500) }]);
  });
  it('closed-with-money, unless the same account goes on the next day', async () => {
    const id = await addAccount(db, w.g, 'savings', 'Altes Sparbuch', 700, { iban: 'DE89370400440532013000' });
    await db.updateTable('money_account').set({ closed_on: '2026-05-31' }).where('id', '=', id).execute();
    expect(await one('closed-with-money', 'account')).toMatchObject([{ accountId: id, amountCents: 700 }]);
    await addAccount(db, w.g, 'savings', 'Sparbuch allein', 700, { iban: 'DE89370400440532013000', tracked_from: '2026-06-01' });
    expect(await one('closed-with-money', 'account')).toEqual([]);
  });
  it('regular-missing: only at the end of the office, until both kinds are there', async () => {
    await g({ relationship: 'child' });
    expect(await one('regular-missing', 'overview')).toEqual([]);
    await g({ status: 'ended', end_reason: 'death', end_on: '2026-10-20' });
    expect(await one('regular-missing', 'overview')).toMatchObject([{ severity: 'warning', items: ['income', 'expenses'] }]);
    const add = (direction: 'income' | 'expense', category: 'pension' | 'housing') => db.insertInto('regular_item').values({ organization_id: w.g.organizationId, guardianship_id: w.g.id, direction, category, label: 'Rente', amount_cents: 1, interval_months: 1, valid_from: YEAR_1.from }).execute();
    await add('income', 'pension');
    expect(await one('regular-missing', 'overview')).toMatchObject([{ items: ['expenses'] }]);
    await add('expense', 'housing');
    expect(await one('regular-missing', 'overview')).toEqual([]);
  });
  it('agent-text: what an agent wrote last is named', async () => {
    expect(await one('agent-text', 'annual_report')).toEqual([]);
    const id = await draftPaper(db, w.g, 'annual_report', YEAR_1, { agent_fields: ['goals'] });
    expect((await checksOf(db, await db.selectFrom('filing').selectAll().where('id', '=', id).executeTakeFirstOrThrow(), TODAY)).filter((c) => c.key === 'agent-text')).toMatchObject([{ severity: 'warning', items: ['goals'] }]);
  });
  it('period-too-long, unless the court set it', async () => {
    const long = { from: YEAR_1.from, to: '2026-11-30' };
    const p = await addPeriod(db, w.g, long.to);
    expect(await one('period-too-long', 'annual_report', {}, long)).toHaveLength(1);
    expect(await one('period-too-long', 'annual_report')).toEqual([]);
    await db.updateTable('reporting_period').set({ set_by: 'court' }).where('id', '=', p).execute();
    expect(await one('period-too-long', 'annual_report', {}, long)).toEqual([]);
  });
});

it('covers every key', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL(import.meta.url), 'utf8');
  expect(CHECK_KEYS.filter((k) => !source.includes(`one('${k}'`))).toEqual([]);
});
