import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import type { Db } from '../../src/server/db.ts';
import { reset, setupOrganization, testApp } from '../helpers.ts';
import { addAccount, addAsset, addEntry, addFile, addGuardianship, addReceipt, addStatement, addTransfer, correctPaper, draftPaper, filePaper, finalisePaper, submitPaper, workedYear, YEAR_1, YEAR_2, type Worked } from './fixtures.ts';

/** Every named constraint of migrations 1000 to 1003 refuses once, directly in the database. */
const ctx = await testApp();
afterAll(() => ctx.close());
let org: string;
let w: Worked;
const db = ctx.db;

beforeEach(async () => {
  await reset(db);
  await setupOrganization(ctx.app);
  org = (await db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id;
  w = await workedYear(db, org);
});

/** The constraint a statement breaks, or 'accepted'. */
async function refused(run: (tx: Db) => Promise<unknown>) {
  try {
    await db.transaction().execute(run);
    return 'accepted';
  } catch (e) {
    const err = e as { constraint?: string; message: string };
    return err.constraint ?? err.message;
  }
}
const fileYear1 = () => filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
const setStatus = (status: 'active' | 'ended' | 'closed') => db.updateTable('guardianship').set({ status, ...(status === 'active' ? {} : { end_reason: 'lifted' as const, end_on: '2026-12-01' }) }).where('id', '=', w.g.id).execute();

describe('migrations', () => {
  it('names the roles for the product and gives them the three modules', async () => {
    const roles = await db.selectFrom('role').select(['builtin_key', 'name', 'permissions']).orderBy('builtin_key').execute();
    expect(roles.map((r) => [r.name, r.permissions.guardianships, r.permissions.ledger, r.permissions.filings])).toEqual([
      ['Betreuer:in', 'write', 'write', 'write'], ['Lesezugriff', 'read', 'read', 'none'], ['Mithilfe', 'write', 'write', 'read'],
    ]);
  });
});

describe('bookings', () => {
  it('stay out of a locked period, in and out (period_locked)', async () => {
    await fileYear1();
    expect(await refused((tx) => addEntry(tx, w.g, w.accounts.current, '2026-10-31', -100, 'Zu spät'))).toBe('period_locked');
    expect(await refused((tx) => tx.updateTable('ledger_entry').set({ explanation: 'Schuhe' }).where('id', '=', w.entries.shoes).execute())).toBe('period_locked');
    expect(await refused((tx) => addEntry(tx, w.g, w.accounts.current, '2026-11-01', -100, 'Neues Jahr'))).toBe('accepted');
  });

  it('keep date, amount and text once confirmed or imported (entry_fixed)', async () => {
    expect(await refused((tx) => tx.updateTable('ledger_entry').set({ amount_cents: -4600 }).where('id', '=', w.entries.pharmacy).execute())).toBe('entry_fixed');
    const file = await addFile(db, w.g, 'import', 'umsaetze.csv');
    const run = await db.insertInto('import_run').values({ organization_id: org, guardianship_id: w.g.id, account_id: w.accounts.current, file_id: file.id, format: 'mapping' }).returning('id').executeTakeFirstOrThrow();
    const row = await addEntry(db, w.g, w.accounts.current, '2026-10-01', -100, 'Bankzeile', { status: 'proposed', source: 'import', import_run_id: run.id, raw: JSON.stringify({ a: 1 }) });
    expect(await refused((tx) => tx.updateTable('ledger_entry').set({ purpose: 'Anders' }).where('id', '=', row).execute())).toBe('entry_fixed');
    expect(await refused((tx) => tx.updateTable('ledger_entry').set({ explanation: 'Blumen' }).where('id', '=', row).execute())).toBe('accepted');
  });

  it('are voided, not deleted (entry_confirmed), and never go back (entry_status)', async () => {
    expect(await refused((tx) => tx.deleteFrom('ledger_entry').where('id', '=', w.entries.shoes).execute())).toBe('entry_confirmed');
    expect(await refused((tx) => tx.updateTable('ledger_entry').set({ status: 'proposed' }).where('id', '=', w.entries.shoes).execute())).toBe('entry_status');
  });

  it('exist only while their account has a ledger (entry_outside_account)', async () => {
    const noLedger = await addAccount(db, w.g, 'care_home', 'Barbetrag im Heim', 0);
    expect(await refused((tx) => addEntry(tx, w.g, noLedger, '2026-01-01', -100, 'Eis'))).toBe('entry_outside_account');
    expect(await refused((tx) => addEntry(tx, w.g, w.accounts.current, '2025-10-31', -100, 'Vor dem Beginn'))).toBe('entry_outside_account');
    expect(await refused((tx) => tx.updateTable('money_account').set({ closed_on: '2026-01-01' }).where('id', '=', w.accounts.current).execute())).toBe('entry_outside_account');
    expect(await refused((tx) => tx.updateTable('money_account').set({ ledger_from: null }).where('id', '=', w.accounts.current).execute())).toBe('entry_outside_account');
  });

  it('come once per fingerprint (ledger_entry_once)', async () => {
    const twice = { fingerprint: 'abc', occurrence: 1 };
    await addEntry(db, w.g, w.accounts.current, '2026-01-02', -100, 'Eins', twice);
    expect(await refused((tx) => addEntry(tx, w.g, w.accounts.current, '2026-01-02', -100, 'Eins', twice))).toBe('ledger_entry_once');
  });

  it('never point at an account of another guardianship', async () => {
    const other = await addGuardianship(db, org, { person: { first_name: 'Werner', last_name: 'Albrecht' } });
    expect(await refused((tx) => addEntry(tx, other, w.accounts.current, '2026-01-02', -100, 'Fremd'))).toBe('ledger_entry_account_id_guardianship_id_fkey');
  });
});

describe('transfers', () => {
  it('join one expense and one equal income (transfer_halves) and are linked anew, not moved (transfer_fixed)', async () => {
    expect(await refused((tx) => addTransfer(tx, w.g, w.entries.pharmacy, w.entries.interest))).toBe('transfer_halves');
    expect(await refused((tx) => tx.updateTable('transfer').set({ in_entry_id: w.entries.intoSavings }).where('id', '=', w.transfers.cash).execute())).toBe('transfer_fixed');
    expect(await refused((tx) => addTransfer(tx, w.g, w.entries.toCash, w.entries.intoSavings))).toMatch(/transfer_halves|transfer_out_entry_id_key/);
  });
});

describe('opening', () => {
  it('stands still behind the inventory (opening_locked) while bookings go on', async () => {
    await filePaper(db, w.g, 'inventory', { from: YEAR_1.from, to: YEAR_1.from }, '2025-11-20');
    expect(await refused((tx) => tx.updateTable('money_account').set({ opening_cents: 1 }).where('id', '=', w.accounts.cash).execute())).toBe('opening_locked');
    expect(await refused((tx) => tx.updateTable('asset').set({ share_den: 2 }).where('id', '=', w.assets.fund).execute())).toBe('opening_locked');
    expect(await refused((tx) => tx.updateTable('guardianship').set({ books_from: '2025-11-02' }).where('id', '=', w.g.id).execute())).toBe('opening_locked');
    expect(await refused((tx) => tx.updateTable('asset_value').set({ value_cents: 1 }).where('asset_id', '=', w.assets.fund).where('valued_on', '=', YEAR_1.from).execute())).toBe('period_locked');
    expect(await refused((tx) => addEntry(tx, w.g, w.accounts.current, YEAR_1.from, -100, 'Am ersten Tag'))).toBe('accepted');
    // A correction of a yearly account does not open what the inventory carries.
    const year = await filePaper(db, w.g, 'account', YEAR_1, '2026-11-20');
    await correctPaper(db, w.g, year);
    expect(await refused((tx) => tx.updateTable('money_account').set({ opening_cents: 1 }).where('id', '=', w.accounts.cash).execute())).toBe('opening_locked');
  });

  it('is not before the first day of the books (account_before_books)', async () => {
    expect(await refused((tx) => addAccount(tx, w.g, 'other', 'Zu früh', 0, { tracked_from: '2025-10-31' }))).toBe('account_before_books');
  });
});

describe('papers', () => {
  it('lock statements, values, receipts and cut-offs of their period', async () => {
    const receipt = await addReceipt(db, w.g, 'Quittung');
    await fileYear1();
    expect(await refused((tx) => addStatement(tx, w.g, w.accounts.cash, YEAR_1.to, 1))).toBe('period_locked');
    expect(await refused((tx) => addAsset(tx, w.g, 'other', 'Spät gefunden', { '2026-01-01': 100 }))).toBe('opening_locked');
    expect(await refused((tx) => tx.insertInto('entry_receipt').values({ organization_id: org, guardianship_id: w.g.id, entry_id: w.entries.shoes, receipt_id: receipt.id }).execute())).toBe('period_locked');
    expect(await refused((tx) => tx.deleteFrom('reporting_period').where('id', '=', w.periods[0]!).execute())).toBe('period_locked');
    expect(await refused((tx) => tx.updateTable('reporting_period').set({ ends_on: '2027-12-31' }).where('id', '=', w.periods[1]!).execute())).toBe('accepted');
  });

  it('stay as they are once finished (filing_fixed), but take hand-in and proof later', async () => {
    const id = await draftPaper(db, w.g, 'account', YEAR_1);
    await finalisePaper(db, w.g, id);
    expect(await refused((tx) => tx.updateTable('filing').set({ content: JSON.stringify({ note: 'x' }) }).where('id', '=', id).execute())).toBe('filing_fixed');
    expect(await refused((tx) => tx.deleteFrom('filing').where('id', '=', id).execute())).toBe('filing_fixed');
    await submitPaper(db, id, '2026-11-20');
    const proof = await addFile(db, w.g, 'evidence', 'einlieferung.pdf');
    expect(await refused((tx) => tx.updateTable('filing').set({ proof_file_id: proof.id, submitted_on: '2026-11-21' }).where('id', '=', id).execute())).toBe('accepted');
    expect(await refused((tx) => tx.updateTable('filing').set({ status: 'draft', snapshot: null, pdf_file_id: null, finalised_at: null, submitted_on: null, submitted_via: null }).where('id', '=', id).execute())).toBe('filing_fixed');
  });

  it('are opened from the end (later_paper)', async () => {
    const first = await draftPaper(db, w.g, 'account', YEAR_1);
    await finalisePaper(db, w.g, first);
    const second = await draftPaper(db, w.g, 'account', YEAR_2);
    await finalisePaper(db, w.g, second, { openingCents: 1, closingCents: 1 });
    const reopen = (id: string) => refused((tx) => tx.updateTable('filing').set({ status: 'draft', snapshot: null, pdf_file_id: null, pdf_sha256: null, finalised_at: null }).where('id', '=', id).execute());
    expect(await reopen(first)).toBe('later_paper');
    expect(await reopen(second)).toBe('accepted');
    expect(await reopen(first)).toBe('accepted');
  });

  it('are corrected one at a time (correction_open), and keep one open version (filing_one_open)', async () => {
    const first = await fileYear1();
    const second = await filePaper(db, w.g, 'account', YEAR_2, '2027-11-20', { openingCents: 1, closingCents: 1 });
    await correctPaper(db, w.g, first);
    expect(await refused((tx) => correctPaper(tx, w.g, second))).toBe('correction_open');
    expect(await refused((tx) => draftPaper(tx, w.g, 'account', YEAR_1, { version: 3, correction_reason: 'Noch einmal' }))).toBe('filing_one_open');
  });
});

describe('end and deletion', () => {
  it('a closed guardianship is read-only on every table (guardianship_closed)', async () => {
    await setStatus('closed');
    expect(await refused((tx) => addEntry(tx, w.g, w.accounts.current, '2026-11-01', -100, 'Zu spät'))).toBe('guardianship_closed');
    const { rows } = await sql<{ t: string }>`select event_object_table as t from information_schema.triggers where trigger_name = 'aa_not_closed' group by 1`.execute(db);
    const { rows: tables } = await sql<{ t: string }>`select c.table_name as t from information_schema.columns c join information_schema.tables using (table_schema, table_name) where table_schema = 'public' and table_type = 'BASE TABLE' and column_name = 'guardianship_id'`.execute(db);
    // The log goes on, and reminders and files are written by the system: a reminder of a deletion comes after the closing.
    expect(tables.map((r) => r.t).filter((t) => !rows.some((r) => r.t === t)).sort()).toEqual(['audit_event', 'duty_reminder', 'file']);
  });

  it('there is one open guardianship per person (guardianship_person_live)', async () => {
    const again = () => refused((tx) => tx.insertInto('guardianship').values({ organization_id: org, person_id: w.g.personId }).execute());
    expect(await again()).toBe('guardianship_person_live');
    await setStatus('closed');
    expect(await again()).toBe('accepted');
  });

  it('goes only through the deletion (guardianship_delete), and then leaves nothing', async () => {
    const receipt = await addReceipt(db, w.g, 'Quittung', [w.entries.shoes]);
    await fileYear1();
    await addTransfer(db, w.g, w.entries.lateOut, await addEntry(db, w.g, w.accounts.savings, '2026-11-02', 50_000, 'Umbuchung'));
    await db.insertInto('contact_note').values({ organization_id: org, guardianship_id: w.g.id, happened_on: '2026-01-01', kind: 'visit' }).execute();
    await db.insertInto('regular_item').values({ organization_id: org, guardianship_id: w.g.id, direction: 'income', category: 'pension', label: 'Rente', amount_cents: 145_000, interval_months: 1, valid_from: YEAR_1.from }).execute();
    await db.insertInto('duty_mark').values({ organization_id: org, guardianship_id: w.g.id, rule_key: 'inventory', occurrence: 'once', done_on: '2025-11-20' }).execute();
    await setStatus('closed');
    expect(receipt.id).toBeTruthy();
    expect(await refused((tx) => tx.deleteFrom('guardianship').where('id', '=', w.g.id).execute())).toBe('guardianship_delete');
    expect(await refused(async (tx) => {
      await sql`set local ov.scrub = 'on'`.execute(tx);
      await tx.deleteFrom('guardianship').where('id', '=', w.g.id).execute();
    })).toBe('accepted');
    const { rows } = await sql<{ t: string }>`select table_name as t from information_schema.columns c join information_schema.tables using (table_schema, table_name) where table_schema = 'public' and table_type = 'BASE TABLE' and column_name = 'guardianship_id'`.execute(db);
    expect(rows.length).toBeGreaterThan(14);
    for (const { t } of rows) expect((await sql<{ n: number }>`select count(*)::int as n from ${sql.table(t)} where guardianship_id = ${w.g.id}`.execute(db)).rows[0]!.n, t).toBe(0);
  });
});

describe('refusals over the API', () => {
  it('names every constraint of the triggers', async () => {
    const { refusalOf } = await import('../../src/server/betreuung/refusals.ts');
    await fileYear1();
    const names = ['period_locked', 'opening_locked', 'correction_open', 'later_paper', 'filing_fixed', 'entry_fixed', 'entry_confirmed', 'entry_status', 'entry_outside_account', 'account_before_books', 'transfer_halves', 'transfer_fixed', 'guardianship_closed', 'guardianship_delete'];
    // Read from the functions in the database, so a new constraint cannot be forgotten here.
    const { rows } = await sql<{ src: string }>`select prosrc as src from pg_proc where proname like 'ob\\_%'`.execute(db);
    expect([...new Set(rows.flatMap((r) => [...r.src.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!)))].sort()).toEqual([...names].sort());
    for (const n of names) expect((await refusalOf(db, n, w.g.id))?.status, n).toBe(409);
    expect(await refusalOf(db, 'period_locked', w.g.id)).toMatchObject({ type: 'period-locked', detail: expect.stringContaining('Rechnungslegung bis 31.10.2026') });
    expect(await refusalOf(db, 'role_builtin', undefined)).toBeNull();
  });
});
