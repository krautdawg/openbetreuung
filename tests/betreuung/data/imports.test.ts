import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dropOldPreviews } from '../../../src/server/betreuung/import/cleanup.ts';
import { balanceCheck, loadBooks } from '../../../src/server/betreuung/balance.ts';
import type { ImportPreview, ImportRow } from '../../../src/shared/betreuung/imports.ts';
import { reset, testApp } from '../../helpers.ts';
import { addAccount, addEntry, addGuardianship, addPeriod, addStatement, betreuungOrg, eur, filePaper, type G } from '../fixtures.ts';

const sample = (name: string) => readFileSync(new URL(`../bank-samples/${name}`, import.meta.url));
const OWN = 'DE09000000000000000001';
const FILES = ['sparkasse-csv-camt-v8.csv', 'volksbank.csv', 'dkb.csv', 'ing.csv', 'postbank-deutsche-bank.csv', 'commerzbank.csv', 'comdirect.csv', 'camt053-v08.xml', 'tomorrow.csv', 'tomorrow.xlsx', 'tomorrow.ods'];
/** The layouts without a balance ask for the one on the printed statement. */
const NO_BALANCE = ['sparkasse-csv-camt-v8.csv', 'commerzbank.csv', 'tomorrow.csv', 'tomorrow.xlsx', 'tomorrow.ods'];
const TYPED = { coversTo: '2026-11-30', closingCents: 119275 };

let ctx: Awaited<ReturnType<typeof testApp>>;
let o: Awaited<ReturnType<typeof betreuungOrg>>;
let g: G;
let account: string;
beforeAll(async () => { ctx = await testApp(); });
afterAll(async () => { await ctx.close(); });
beforeEach(async () => {
  await reset(ctx.db);
  o = await betreuungOrg(ctx);
  g = await addGuardianship(ctx.db, o.organizationId, { books_from: '2026-11-01', effective_on: '2026-11-01' });
  account = await addAccount(ctx.db, g, 'current', 'Girokonto', eur(1200), { iban: OWN });
});

const base = () => `/guardianships/${g.id}`;
const me = () => o.as('owner');
async function upload(body: Buffer | string, accountId = account, role: 'owner' | 'staff' | 'reader' = 'owner', name = 'umsaetze.csv') {
  const res = await ctx.app.inject({ method: 'POST', url: `/api/v1${base()}/accounts/${accountId}/imports`, headers: { cookie: o.cookies[role], 'content-type': 'application/octet-stream', 'x-file-name': name }, payload: typeof body === 'string' ? Buffer.from(body) : body });
  return { status: res.statusCode, body: res.json() as ImportPreview & { type: string; line?: number; title: string } };
}
const commit = (id: string, body: object = {}) => me().post(`${base()}/imports/${id}/commit`, body);
const entries = () => ctx.db.selectFrom('ledger_entry').selectAll().where('account_id', '=', account).orderBy('booked_on').orderBy('position').execute();
const balances = async () => Object.fromEntries((await ctx.db.selectFrom('account_statement').select(['covers_to', 'closing_cents']).where('account_id', '=', account).where('source', '=', 'import').orderBy('covers_to').execute()).map((s) => [s.covers_to, s.closing_cents]));
/** The type of a problem document is an address that ends in its name. */
const problem = (name: string) => expect.stringMatching(new RegExp(`/${name}$`));
const states = (rows: ImportRow[]) => rows.map((r) => r.state);

/** A Volksbank file with a running balance: [day, euros, purpose, party]. */
function volksbank(opening: number, rows: [string, number, string, string?][], iban = OWN) {
  let balance = eur(opening);
  const de = (c: number) => (c / 100).toFixed(2).replace('.', ',');
  const lines = rows.map(([day, amount, purpose, party = '']) => { balance += eur(amount); return `Girokonto;${iban};;Bank;${day.split('-').reverse().join('.')};${day.split('-').reverse().join('.')};${party};;;Buchung;${purpose};${de(eur(amount))};EUR;${de(balance)};;;;`; });
  return `${sample('volksbank.csv').toString('utf8').split('\r\n')[0]}\r\n${lines.reverse().join('\r\n')}\r\n`;
}

describe('preview and commit', () => {
  it.each(FILES)('%s: six bookings, closing 1,192.75 and a match', async (file) => {
    const p = await upload(sample(file));
    expect([p.status, p.body.status, states(p.body.rows)]).toEqual([201, 'preview', Array(6).fill('new')]);
    expect([p.body.needsBalance, p.body.computedClosingCents, p.body.needsMapping, p.body.startsLedger]).toEqual([NO_BALANCE.includes(file), 119275, false, false]);
    expect(await entries()).toHaveLength(0);
    if (NO_BALANCE.includes(file)) expect((await commit(p.body.id)).body).toMatchObject({ type: problem('validation'), errors: [{ field: 'closingCents' }] });
    const c = await commit(p.body.id, NO_BALANCE.includes(file) ? TYPED : {});
    expect([c.status, c.body.status, c.body.counts.new]).toEqual([200, 'committed', 6]);
    const rows = await entries();
    expect(rows.map((e) => e.amount_cents)).toEqual([-5000, -5000, -98000, -25000, 1230, 131045]);
    expect(rows.every((e) => e.status === 'confirmed' && e.source === 'import' && e.confirmed_by === o.users.owner && e.raw)).toBe(true);
    expect(await balances()).toEqual({ '2026-11-30': 119275 });
    const [check] = await balanceCheck(ctx.db, await loadBooks(ctx.db, g.id), { from: '2026-11-01', to: '2026-11-30' });
    expect(check).toMatchObject({ state: 'match', computedCents: 119275, declaredCents: 119275 });
    // The run keeps no copy of the rows, and the audit log only counts.
    expect((await ctx.db.selectFrom('import_run').select('rows').executeTakeFirstOrThrow()).rows).toBeNull();
    const log = JSON.stringify(await ctx.db.selectFrom('audit_event').select(['action', 'diff']).where('action', 'like', 'import.%').execute());
    expect(log).toContain('import.committed');
    for (const word of ['Seniorenheim', 'umsaetze', '131045', '119275']) expect(log).not.toContain(word);
  });

  it('counts pending and empty rows and books neither', async () => {
    expect((await upload(sample('commerzbank.csv'))).body.counts).toEqual({ new: 6, zero: 1 });
    expect((await upload(sample('sparkasse-csv-camt-v8.csv'))).body.counts).toEqual({ new: 6, pending: 1 });
    // The balance check names it later, when the rows of the file are gone.
    const { id } = await ctx.db.selectFrom('import_run').select('id').executeTakeFirstOrThrow();
    expect((await commit(id, { coversTo: '2026-11-30', closingCents: 119275 })).status).toBe(200);
    expect((await ctx.db.selectFrom('import_run').select('counts').executeTakeFirstOrThrow()).counts).toMatchObject({ pending: 1, skipped: [{ bookedOn: '2026-12-01', amountCents: -2999 }] });
  });

  it('keeps one preview per account and drops it with its file', async () => {
    const first = (await upload(sample('dkb.csv'))).body.id;
    const second = (await upload(sample('ing.csv'))).body.id;
    expect((await me().get(`${base()}/imports/${first}`)).status).toBe(404);
    expect((await me().get(`${base()}/imports?accountId=${account}`)).body).toMatchObject([{ id: second, format: 'ing', fileName: 'umsaetze.csv' }]);
    expect((await me().del(`${base()}/imports/${second}`)).status).toBe(204);
    expect(await ctx.db.selectFrom('file').select('id').where('purpose', '=', 'import').execute()).toHaveLength(0);
  });

  it('refuses reading rights, a file of another account and an unreadable line, and stores nothing', async () => {
    expect((await upload(sample('dkb.csv'), account, 'reader')).status).toBe(403);
    const other = await addAccount(ctx.db, g, 'savings', 'Sparbuch', 0, { iban: 'DE79000000000000000002' });
    expect((await upload(sample('dkb.csv'), other)).body).toMatchObject({ type: problem('wrong-account'), accountId: account });
    // The account has no IBAN yet, but the file names one that belongs to a sibling.
    const bare = await addAccount(ctx.db, g, 'other', 'Neues Konto', 0);
    expect((await upload(sample('dkb.csv'), bare)).body).toMatchObject({ type: problem('wrong-account'), accountId: account });
    expect((await upload(sample('volksbank.csv').toString('utf8').replace(';12,30;', ';;'))).body).toMatchObject({ status: 422, type: problem('unreadable-line'), line: 3, title: 'Zeile 3 der Datei lässt sich nicht lesen.' });
    expect(await ctx.db.selectFrom('import_run').select('id').execute()).toHaveLength(0);
    expect(await ctx.db.selectFrom('file').select('id').execute()).toHaveLength(0);
  });

  it('answers in English when asked', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: `/api/v1${base()}/accounts/${account}/imports`, headers: { cookie: `${o.cookies.owner}; ui_lang=en`, 'content-type': 'application/octet-stream' }, payload: sample('volksbank.csv').toString('utf8').replace(';12,30;', ';;') });
    expect(res.json().title).toBe('Line 3 of the file cannot be read.');
    const xls = await ctx.app.inject({ method: 'POST', url: `/api/v1${base()}/accounts/${account}/imports`, headers: { cookie: `${o.cookies.owner}; ui_lang=en`, 'content-type': 'application/octet-stream' }, payload: Buffer.from('d0cf11e0a1b11ae100', 'hex') });
    expect([xls.statusCode, xls.json().title, xls.json().detail]).toEqual([422, 'This spreadsheet cannot be opened.', expect.stringContaining('password or the old XLS format')]);
  });
});

describe('what is known already', () => {
  it('books only the following month of an overlapping file, and both equal withdrawals once', async () => {
    await commit((await upload(sample('volksbank.csv'))).body.id);
    const NOV: [string, number, string][] = [['2026-11-02', -50, 'Geldautomat Musterstadt'], ['2026-11-02', -50, 'Geldautomat Musterstadt']];
    const p = await upload(volksbank(1200, [...NOV, ['2026-12-02', -50, 'Geldautomat Musterstadt'], ['2026-12-03', -9.99, 'Beispielfunk']]));
    expect(states(p.body.rows)).toEqual(['known', 'known', 'new', 'new']);
    expect((await commit(p.body.id)).body.counts).toMatchObject({ new: 2, known: 2 });
    expect(await entries()).toHaveLength(8);
  });

  it.each(['NONREF', 'NOTPROVIDED', 'SAMMEL-1'])('books the next month although the bank writes "%s" as the reference of every booking', async (ref) => {
    const november = sample('camt053-v08.xml').toString('utf8').replace(/<AcctSvcrRef>[^<]*</g, `<AcctSvcrRef>${ref}<`);
    const p = await upload(november);
    expect((await commit(p.body.id)).body.counts.new).toBe(6);
    const december = november.replaceAll('2026-11-', '2026-12-').replaceAll('2026-10-31', '2026-11-30').replaceAll('2026-12-30', '2026-12-28').replaceAll('1192.75', '1185.50').replaceAll('1200.00', '1192.75');
    const next = await upload(december);
    expect(states(next.body.rows), JSON.stringify(next.body)).toEqual(Array(6).fill('new'));
    expect((await commit(next.body.id)).body.counts.new).toBe(6);
    expect(states((await upload(november)).body.rows)).toEqual(Array(6).fill('known'));
  });

  it('knows the bookings of a CSV file again when they come as a spreadsheet', async () => {
    await commit((await upload(sample('tomorrow.csv'))).body.id, TYPED);
    for (const file of ['tomorrow.xlsx', 'tomorrow.ods']) expect(states((await upload(sample(file))).body.rows)).toEqual(Array(6).fill('known'));
  });

  it('sees a third equal withdrawal as new', async () => {
    const row: [string, number, string] = ['2026-11-02', -50, 'Geldautomat'];
    await commit((await upload(volksbank(1200, [row, row]))).body.id);
    expect(states((await upload(volksbank(1200, [row, row, row]))).body.rows)).toEqual(['known', 'known', 'new']);
  });

  it('shows a typed booking next to the row and does what the person decides', async () => {
    const typed = await addEntry(ctx.db, g, account, '2026-11-03', eur(-980), 'Heim November', { counterparty: 'Heim' });
    const p = await upload(sample('dkb.csv'));
    expect(p.body.rows[2]).toMatchObject({ state: 'similar', similarTo: { entryId: typed, bookedOn: '2026-11-03', amountCents: -98000, counterparty: 'Heim', purpose: 'Heim November' } });
    // The typed booking is in the balance already, the similar row is not counted twice.
    expect(p.body.computedClosingCents).toBe(119275);
    expect((await commit(p.body.id)).body).toMatchObject({ type: problem('validation'), errors: [{ field: 'decisions' }] });
    expect(await entries()).toHaveLength(1);
    const c = await commit(p.body.id, { decisions: [{ line: p.body.rows[2]!.line, take: 'same' }] });
    expect(c.body.counts).toMatchObject({ new: 5, similar: 1 });
    expect((await entries()).filter((e) => e.amount_cents === -98000).map((e) => e.id)).toEqual([typed]);
  });

  it('books a similar row that the person calls new', async () => {
    await addEntry(ctx.db, g, account, '2026-11-01', eur(-250), 'Bargeld für Geschenke');
    const p = await upload(volksbank(950, [['2026-11-03', -250, 'Umbuchung Sparkonto']]));
    expect(states(p.body.rows)).toEqual(['similar']);
    await commit(p.body.id, { decisions: [{ line: p.body.rows[0]!.line, take: 'new' }] });
    expect(await entries()).toHaveLength(2);
  });

  it('keeps a voided row known', async () => {
    const p = (await upload(volksbank(1200, [['2026-11-05', -20, 'Fehlbuchung']]))).body;
    await commit(p.id);
    await ctx.db.updateTable('ledger_entry').set({ status: 'voided', void_reason: 'doppelt', voided_at: new Date() }).where('import_run_id', '=', p.id).execute();
    expect(states((await upload(volksbank(1200, [['2026-11-05', -20, 'Fehlbuchung']]))).body.rows)).toEqual(['known']);
  });

  it('asks again when the ledger changed since the preview, and shows the new state', async () => {
    const p = (await upload(sample('dkb.csv'))).body;
    await addEntry(ctx.db, g, account, '2026-11-18', eur(12.3), 'Apotheke');
    expect((await commit(p.id)).body).toMatchObject({ status: 409, type: problem('preview-outdated') });
    expect((await entries())).toHaveLength(1);
    const again = (await me().get(`${base()}/imports/${p.id}`)).body as ImportPreview;
    expect(states(again.rows)).toEqual(['new', 'new', 'new', 'new', 'similar', 'new']);
    expect((await commit(p.id, { decisions: [{ line: again.rows[4]!.line, take: 'same' }] })).status).toBe(200);
  });

  it('books once when two people commit at the same time', async () => {
    const id = (await upload(sample('dkb.csv'))).body.id;
    const done = await Promise.all([commit(id), commit(id)]);
    expect(done.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(done.find((r) => r.status === 409)!.body.type).toEqual(problem('import-done'));
    expect(await entries()).toHaveLength(6);
  });
});

describe('balances from the file', () => {
  it('has one for every month end and for a cut-off inside the file', async () => {
    await ctx.db.updateTable('guardianship').set({ books_from: '2026-01-01', effective_on: '2026-01-01' }).where('id', '=', g.id).execute();
    account = await addAccount(ctx.db, g, 'current', 'Altes Konto', eur(100), { iban: 'DE95000000000000000005' });
    await addPeriod(ctx.db, g, '2026-10-15');
    const file = volksbank(100, [['2026-01-01', 1, 'a'], ['2026-10-10', 10, 'b'], ['2026-10-20', 100, 'c'], ['2026-12-05', 1000, 'd']], 'DE95000000000000000005');
    expect((await commit((await upload(file)).body.id)).status).toBe(200);
    const all = await balances();
    expect(Object.keys(all)).toHaveLength(13);
    expect(all).toMatchObject({ '2026-01-31': 10100, '2026-10-15': 11100, '2026-10-31': 21100, '2026-11-30': 21100, '2026-12-05': 121100 });
  });

  it('works from a typed balance of any day of the file', async () => {
    const p = (await upload(sample('sparkasse-csv-camt-v8.csv'))).body;
    // Printed on 18 November, before the pension came in.
    expect((await commit(p.id, { coversTo: '2026-10-31', closingCents: 0 })).body).toMatchObject({ errors: [{ field: 'coversTo' }] });
    expect((await commit(p.id, { coversTo: '2099-12-31', closingCents: 0 })).body).toMatchObject({ errors: [{ field: 'coversTo' }] });
    await commit(p.id, { coversTo: '2026-11-18', closingCents: -11770 });
    expect(await balances()).toEqual({ '2026-11-30': 119275 });
  });

  it('never takes a balance from the ledger', async () => {
    await addEntry(ctx.db, g, account, '2026-11-20', eur(-5), 'Porto');
    const p = (await upload(sample('dkb.csv'))).body;
    expect([p.closingCents, p.computedClosingCents]).toEqual([119275, 118775]);
    await commit(p.id);
    expect(await balances()).toEqual({ '2026-11-30': 119275 });
    expect((await balanceCheck(ctx.db, await loadBooks(ctx.db, g.id), { from: '2026-11-01', to: '2026-11-30' }))[0]).toMatchObject({ state: 'differs', differenceCents: 500 });
  });

  it('names the days between the last import and this file', async () => {
    await commit((await upload(volksbank(1200, [['2026-11-03', -1, 'a']]))).body.id);
    expect((await upload(volksbank(1199, [['2026-11-10', -1, 'b']]))).body.gap).toEqual({ from: '2026-11-04', to: '2026-11-09' });
    expect((await upload(volksbank(1199, [['2026-11-04', -1, 'b']]))).body.gap).toBeNull();
  });
});

describe('locked and missing ledgers', () => {
  it('refuses new rows in a locked period and lets known ones pass', async () => {
    await commit((await upload(sample('dkb.csv'))).body.id);
    await filePaper(ctx.db, g, 'account', { from: '2026-11-01', to: '2026-11-30' }, '2026-12-01');
    const before = await balances();
    const over = await upload(sample('dkb.csv').toString('utf8').replace('vom 30.11.2026:";"1.192,75', 'vom 03.12.2026:";"1.182,75').replace('"30.11.26"', '"03.12.26";"03.12.26";"Gebucht";"";"Bäcker";"Brot";"Ausgang";"";"-10";"";"";""\n"30.11.26"'));
    expect(states(over.body.rows)).toEqual([...Array(6).fill('known'), 'new']);
    expect((await commit(over.body.id)).status).toBe(200);
    expect(await balances()).toEqual({ ...before, '2026-12-03': 118275 });
    const late = await upload(volksbank(1200, [['2026-11-07', -3, 'vergessen']]));
    expect((await commit(late.body.id)).body).toMatchObject({ status: 409, type: problem('period-locked'), coversTo: '2026-11-30' });
    expect(await entries()).toHaveLength(7);
  });

  it('leaves out days before the ledger starts, and opens it with the balance of the file', async () => {
    account = await addAccount(ctx.db, g, 'other', 'Zweites Konto', eur(1200), { iban: 'DE79000000000000000002', ledger_from: '2026-11-10' });
    const file = sample('dkb.csv').toString('utf8').replace(`"Girokonto";"${OWN}"`, '"Girokonto";"DE79000000000000000002"');
    const p = await upload(file);
    expect(states(p.body.rows)).toEqual(['outside', 'outside', 'outside', 'new', 'new', 'new']);
    expect((await commit(p.body.id)).body.counts).toEqual({ new: 3, known: 0, similar: 0, outside: 3 });
    expect(await balances()).toEqual({ '2026-11-09': 12000, '2026-11-30': 119275 });
    expect((await balanceCheck(ctx.db, await loadBooks(ctx.db, g.id), { from: '2026-11-01', to: '2026-11-30' })).find((c) => c.accountId === account)).toMatchObject({ state: 'match' });
  });

  describe('an account that keeps balances only', () => {
    beforeEach(async () => { await ctx.db.updateTable('money_account').set({ ledger_from: null }).where('id', '=', account).execute(); });
    const ledgerFrom = async () => (await ctx.db.selectFrom('money_account').select('ledger_from').where('id', '=', account).executeTakeFirstOrThrow()).ledger_from;

    it('keeps the balances when the ledger does not start', async () => {
      const p = await upload(sample('dkb.csv'));
      expect(p.body).toMatchObject({ startsLedger: true, computedClosingCents: null });
      expect((await commit(p.body.id)).body.counts).toMatchObject({ new: 0, outside: 6 });
      expect([await ledgerFrom(), (await entries()).length, await balances()]).toEqual([null, 0, { '2026-11-30': 119275 }]);
    });
    it('starts the ledger inside the file, and undo ends it again', async () => {
      const id = (await upload(sample('dkb.csv'))).body.id;
      expect((await commit(id, { startLedgerFrom: '2026-12-24' })).body).toMatchObject({ errors: [{ field: 'startLedgerFrom' }] });
      expect((await commit(id, { startLedgerFrom: '2026-11-16' })).body.counts).toMatchObject({ new: 3, outside: 3 });
      expect([await ledgerFrom(), await balances()]).toEqual(['2026-11-16', { '2026-11-15': 12000, '2026-11-30': 119275 }]);
      expect((await me().post(`${base()}/imports/${id}/undo`)).status).toBe(200);
      expect([await ledgerFrom(), (await entries()).length]).toEqual([null, 0]);
    });
  });
});

describe('undo', () => {
  it('removes bookings and balances, and the file can be read again', async () => {
    const id = (await upload(sample('camt053-v08.xml'))).body.id;
    expect((await me().post(`${base()}/imports/${id}/undo`)).body.type).toEqual(problem('import-not-booked'));
    await commit(id);
    await addStatement(ctx.db, g, account, '2026-11-30', 119275);
    expect((await me().post(`${base()}/imports/${id}/undo`)).body).toMatchObject({ status: 'undone', undoneAt: expect.any(String) });
    expect([await entries(), await balances()]).toEqual([[], {}]);
    expect(await ctx.db.selectFrom('account_statement').select('source').execute()).toEqual([{ source: 'typed' }]);
    const again = await upload(sample('camt053-v08.xml'));
    expect(states(again.body.rows)).toEqual(Array(6).fill('new'));
    expect((await commit(again.body.id)).status).toBe(200);
  });
  it('is refused as soon as a paper stands on it', async () => {
    const id = (await upload(sample('dkb.csv'))).body.id;
    await commit(id);
    await filePaper(ctx.db, g, 'account', { from: '2026-11-01', to: '2026-11-30' }, '2026-12-01');
    expect((await me().post(`${base()}/imports/${id}/undo`)).body).toMatchObject({ status: 409, type: problem('period-locked') });
    expect(await entries()).toHaveLength(6);
  });
});

describe('an unknown bank', () => {
  const text = 'Datum;Name;Betrag\n02.11.2026;Bäcker;-3,20\n05.11.2026;Rente;1.000\n';
  const mapping = { columns: { bookedOn: 0, counterparty: 1, amount: 2 }, dateFormat: 'dd.mm.yyyy', decimal: ',' };
  it('guesses nothing, takes the columns and remembers them for the same header', async () => {
    const p = await upload(text);
    expect([p.status, p.body]).toMatchObject([201, { format: 'mapping', needsMapping: true, columns: ['Datum', 'Name', 'Betrag'], sample: [['02.11.2026', 'Bäcker', '-3,20'], ['05.11.2026', 'Rente', '1.000']], rows: [], counts: {} }]);
    expect((await commit(p.body.id)).body.type).toEqual(problem('preview-outdated'));
    const url = `${base()}/imports/${p.body.id}/mapping`;
    expect((await me().post(url, { ...mapping, dateFormat: 'yyyy-mm-dd' })).body).toMatchObject({ type: problem('unreadable-line'), line: 2 });
    const m = await me().post(url, { ...mapping, remember: true, name: 'Beispielbank' });
    expect(m.body).toMatchObject({ needsMapping: false, needsBalance: true, columns: ['Datum', 'Name', 'Betrag'], rows: [{ state: 'new', amountCents: -320 }, { state: 'new', amountCents: 100000 }] });
    expect((await commit(p.body.id, { coversTo: '2026-11-05', closingCents: 219680 })).status).toBe(200);
    const next = await upload(`${text}06.11.2026;Porto;-0,95\n`);
    expect(next.body).toMatchObject({ needsMapping: false, format: 'mapping', rows: [{ state: 'known' }, { state: 'known' }, { state: 'new', amountCents: -95 }] });
  });
  it('is not mapped when an importer knows it', async () => {
    const id = (await upload(sample('dkb.csv'))).body.id;
    expect((await me().post(`${base()}/imports/${id}/mapping`, mapping)).body.type).toEqual(problem('no-mapping'));
  });
});

describe('previews older than a day', () => {
  it('lose their rows, can still be opened, and are read again before anything is booked', async () => {
    const id = (await upload(sample('dkb.csv'))).body.id;
    expect(await dropOldPreviews(ctx.db)).toBe(0);
    await ctx.db.updateTable('import_run').set({ created_at: new Date(Date.now() - 25 * 3_600_000) }).where('id', '=', id).execute();
    await ctx.db.updateTable('guardianship').set({ status: 'closed', end_on: '2026-12-01', end_reason: 'lifted' }).where('id', '=', g.id).execute();
    expect(await dropOldPreviews(ctx.db)).toBe(1);
    await ctx.db.updateTable('guardianship').set({ status: 'ended' }).where('id', '=', g.id).execute();
    expect((await ctx.db.selectFrom('import_run').select('rows').executeTakeFirstOrThrow()).rows).toBeNull();
    expect((await me().get(`${base()}/imports/${id}`)).body).toMatchObject({ needsMapping: false, rows: Array(6).fill({ state: 'new' }) });
    expect((await commit(id)).body.type).toEqual(problem('preview-outdated'));
    expect((await commit(id)).status).toBe(200);
  });
});

it('does not find a run under another guardianship', async () => {
  const id = (await upload(sample('dkb.csv'))).body.id;
  const other = await addGuardianship(ctx.db, o.organizationId, { person: { first_name: 'Karl' } });
  for (const r of [await me().get(`/guardianships/${other.id}/imports/${id}`), await me().post(`/guardianships/${other.id}/imports/${id}/commit`, {}), await me().del(`/guardianships/${other.id}/imports/${id}`)]) expect(r.status).toBe(404);
  expect((await me().get(`/guardianships/${other.id}/imports?accountId=${account}`)).body).toEqual([]);
  expect((await me().get(`${base()}/imports/${randomUUID()}`)).status).toBe(404);
});
