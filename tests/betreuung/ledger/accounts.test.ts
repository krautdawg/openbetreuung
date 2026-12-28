import { describe, expect, it } from 'vitest';
import { addAccount, addEntry, addGuardianship, addPeriod, addStatement, addTransfer, eur, filePaper, finalisePaper, draftPaper, YEAR_1 } from '../fixtures.ts';
import { ledgerSuite, refusal } from './setup.ts';

const s = await ledgerSuite();
const IBAN = 'DE02120300000000202051';

describe('accounts', () => {
  it('gives numbers in order, starts the ledger where a yearly account is owed, and keeps balances only for the exempt', async () => {
    const niece = await addGuardianship(s.db, s.o.organizationId);
    const giro = await s.api(niece).post('/accounts', { kind: 'current', label: 'Girokonto', iban: 'DE02 1203 0000 0000 2020 51', openingCents: 124_050 });
    expect(giro.status).toBe(201);
    expect(giro.body).toMatchObject({ iban: IBAN, position: 1, trackedFrom: YEAR_1.from, ledgerFrom: YEAR_1.from, balanceCents: 124_050, shareCents: 124_050 });
    expect((await s.api(niece).post('/accounts', { kind: 'cash', label: 'Barkasse', openingCents: 3500 })).body).toMatchObject({ position: 2, ledgerFrom: YEAR_1.from });
    expect((await s.api(niece).post('/accounts', { kind: 'care_home', label: 'Barbetrag', openingCents: 5000 })).body).toMatchObject({ position: 3, ledgerFrom: null });

    const son = await addGuardianship(s.db, s.o.organizationId, { relationship: 'child' });
    const book = await s.api(son).post('/accounts', { kind: 'savings', label: 'Sparbuch', openingCents: 100_001, shareDen: 2 });
    expect(book.body).toMatchObject({ ledgerFrom: null, balanceCents: 100_001, shareCents: 50_001, balanceOn: YEAR_1.from });
    // They may start one anyway.
    expect((await s.api(son).patch(`/accounts/${book.body.id}`, { ledgerFrom: YEAR_1.from })).body.ledgerFrom).toBe(YEAR_1.from);
  });

  it('refuses what cannot be, with the field and in plain words', async () => {
    const g = await addGuardianship(s.db, s.o.organizationId);
    const field = async (body: object) => {
      const r = await s.api(g).post('/accounts', { kind: 'current', label: 'Konto', openingCents: 0, ...body });
      return `${r.status} ${r.body.errors?.[0]?.field}`;
    };
    expect(await field({ kind: 'cash', iban: IBAN })).toBe('400 iban');
    expect(await field({ kind: 'cash', openingCents: -1 })).toBe('400 openingCents');
    expect(await field({ kind: 'care_home', ledgerFrom: YEAR_1.from })).toBe('400 ledgerFrom');
    expect(await field({ selfManaged: true, ledgerFrom: YEAR_1.from })).toBe('400 ledgerFrom');
    expect(await field({ shareNum: 3, shareDen: 2 })).toBe('400 shareNum');
    expect(await field({ openingCents: 12.5 })).toBe('400 openingCents');
    expect(refusal(await s.api(g).post('/accounts', { kind: 'current', label: 'Konto', openingCents: 0, trackedFrom: '2025-10-01', ledgerFrom: null }))).toBe('409 account-before-books');
    const blank = await addGuardianship(s.db, s.o.organizationId, { status: 'setup', books_from: null, effective_on: null });
    expect(refusal(await s.api(blank).post('/accounts', { kind: 'cash', label: 'Kasse', openingCents: 0 }))).toBe('409 books-not-started');
  });

  it('a joint account that becomes the person\'s alone ends, and a new one with the same IBAN begins the next day', async () => {
    const g = await addGuardianship(s.db, s.o.organizationId);
    const old = await addAccount(s.db, g, 'savings', 'Sparbuch', eur(1000), { iban: IBAN, share_den: 2 });
    await filePaper(s.db, g, 'account', YEAR_1, '2026-11-20');
    // The share is no field of a change at all.
    expect((await s.api(g).patch(`/accounts/${old}`, { shareDen: 1 })).status).toBe(400);
    const next = { kind: 'savings', label: 'Sparbuch', iban: IBAN, openingCents: 100_000, trackedFrom: '2026-12-01' };
    expect(refusal(await s.api(g).post('/accounts', next))).toBe('409 iban-taken');
    expect(refusal(await s.api(g).patch(`/accounts/${old}`, { closedOn: '2026-10-31' }))).toBe('409 period-locked');
    expect((await s.api(g).patch(`/accounts/${old}`, { closedOn: '2026-11-30' })).body).toMatchObject({ closedOn: '2026-11-30' });
    expect((await s.api(g).post('/accounts', next)).body).toMatchObject({ shareNum: 1, shareDen: 1, iban: IBAN, trackedFrom: '2026-12-01', shareCents: 100_000 });
  });

  it('starts bookings after a filed overview with the balance of the day before', async () => {
    const g = await addGuardianship(s.db, s.o.organizationId, { relationship: 'child' });
    const a = await addAccount(s.db, g, 'current', 'Girokonto', eur(1200), { ledger_from: null });
    await addStatement(s.db, g, a, YEAR_1.to, eur(1350.25));
    const paper = await filePaper(s.db, g, 'overview', YEAR_1, '2026-11-20');
    const before = await s.db.selectFrom('filing').selectAll().where('id', '=', paper).executeTakeFirstOrThrow();
    expect((await s.api(g).patch(`/accounts/${a}`, { ledgerFrom: '2026-11-01' })).body.ledgerFrom).toBe('2026-11-01');
    const e = await s.api(g).post('/entries', { accountId: a, bookedOn: '2026-11-03', amountCents: -25, purpose: 'Porto' });
    expect(e.body).toMatchObject({ balanceAfterCents: 135_000 });
    expect(await s.db.selectFrom('filing').selectAll().where('id', '=', paper).executeTakeFirstOrThrow()).toEqual(before);
    // The opening itself stands in the filed paper.
    expect(refusal(await s.api(g).patch(`/accounts/${a}`, { openingCents: 1 }))).toBe('409 opening-locked');
  });

  it('shows the last known balance of an account without bookings, and none for a day nobody named', async () => {
    const g = await addGuardianship(s.db, s.o.organizationId);
    const a = await addAccount(s.db, g, 'savings', 'Sparbuch', eur(500), { ledger_from: null });
    await addStatement(s.db, g, a, '2026-10-31', eur(511));
    expect((await s.api(g).get(`/accounts/${a}`)).body).toMatchObject({ balanceOn: '2026-10-31', balanceCents: 51_100 });
    expect((await s.api(g).get('/accounts?on=2026-10-30')).body[0]).toMatchObject({ balanceOn: '2026-10-30', balanceCents: null, shareCents: null });
  });

  it('needs the version it read, deletes only an empty account, and leaves an event', async () => {
    const g = await addGuardianship(s.db, s.o.organizationId);
    const a = await addAccount(s.db, g, 'current', 'Girokonto', 0);
    const url = `/api/v1/guardianships/${g.id}/accounts/${a}`;
    const stale = await s.ctx.app.inject({ method: 'PATCH', url, headers: { cookie: s.o.cookies.owner, 'if-match': '"alt"' }, payload: { label: 'Neu' } });
    expect(stale.statusCode).toBe(412);
    const e = await addEntry(s.db, g, a, '2026-01-05', -100, 'Porto');
    expect(refusal(await s.api(g).del(`/accounts/${a}`))).toBe('409 account-in-use');
    expect((await s.api(g, 'staff').get('/accounts')).status).toBe(200);
    const empty = await addAccount(s.db, g, 'savings', 'Leer', 0);
    expect((await s.api(g).del(`/accounts/${empty}`)).status).toBe(204);
    expect(e).toBeTruthy();
    const actions = (await s.db.selectFrom('audit_event').select('action').where('entity_type', '=', 'money_account').execute()).map((x) => x.action);
    expect(actions).toEqual(['account.deleted']);
  });
});

describe('balance check', () => {
  /** A current account that should stand at `bank` on 30 November; the bookings come from the test. */
  async function giro(bank: number) {
    const g = await addGuardianship(s.db, s.o.organizationId);
    await addPeriod(s.db, g, YEAR_1.to);
    const a = await addAccount(s.db, g, 'current', 'Girokonto', eur(1000));
    await addStatement(s.db, g, a, '2025-11-30', eur(bank));
    const check = async (on = '2025-11-30') => (await s.api(g).get(`/balance-check?on=${on}`)).body.accounts.find((c: { accountId: string }) => c.accountId === a);
    return { g, a, check };
  }
  const run = async (g: Awaited<ReturnType<typeof giro>>['g'], a: string, from: string, to: string, counts: object) => {
    const { addFile } = await import('../fixtures.ts');
    const file = await addFile(s.db, g, 'import', 'umsaetze.csv');
    return (await s.db.insertInto('import_run').values({ organization_id: g.organizationId, guardianship_id: g.id, account_id: a, file_id: file.id, format: 'dkb', status: 'committed', covers_from: from, covers_to: to, counts: JSON.stringify(counts) }).returning('id').executeTakeFirstOrThrow()).id;
  };

  it('names 12.50 and the pending row that was left out', async () => {
    const { g, a, check } = await giro(937.5);
    await addEntry(s.db, g, a, '2025-11-05', eur(-50), 'Strom');
    const id = await run(g, a, '2025-11-01', '2025-11-30', { new: 1, pending: 1, skipped: [{ line: 7, reason: 'pending', bookedOn: '2025-11-30', amountCents: -1250 }] });
    expect(await check()).toMatchObject({ state: 'differs', computedCents: 95_000, declaredCents: 93_750, differenceCents: -1250, causes: [{ key: 'pending_skipped', amountCents: -1250, importId: id, from: '2025-11-30' }] });
  });

  it('finds the booking entered twice, with the wrong sign or with swapped digits', async () => {
    const twice = await giro(950);
    const e = [await addEntry(s.db, twice.g, twice.a, '2025-11-05', eur(-50), 'Strom'), await addEntry(s.db, twice.g, twice.a, '2025-11-07', eur(-50), 'Strom November')];
    expect((await twice.check()).causes).toEqual([expect.objectContaining({ key: 'duplicate', amountCents: 5000, entryIds: e })]);

    const sign = await giro(1050);
    const refund = await addEntry(s.db, sign.g, sign.a, '2025-11-05', eur(-50), 'Erstattung');
    expect((await sign.check()).causes[0]).toMatchObject({ key: 'wrong_sign', amountCents: -5000, entryIds: [refund] });

    const digits = await giro(946);
    const swapped = await addEntry(s.db, digits.g, digits.a, '2025-11-05', eur(-45), 'Apotheke');
    expect((await digits.check()).causes).toEqual([expect.objectContaining({ key: 'swapped_digits', entryIds: [swapped] })]);
  });

  it('points at a half transfer, at proposals, at days without a file and at a wrong opening', async () => {
    const half = await giro(1200);
    const book = await addAccount(s.db, half.g, 'savings', 'Sparbuch', eur(900));
    const out = await addEntry(s.db, half.g, book, '2025-11-10', eur(-200), 'Umbuchung auf das Girokonto');
    expect((await half.check()).causes).toEqual([expect.objectContaining({ key: 'transfer_half', amountCents: 20_000, entryIds: [out] })]);

    const waiting = await giro(980);
    const p = await addEntry(s.db, waiting.g, waiting.a, '2025-11-10', eur(-20), 'Friseurin', { status: 'proposed' });
    expect((await waiting.check()).causes).toEqual([expect.objectContaining({ key: 'proposals', amountCents: -2000, entryIds: [p] })]);

    const days = await giro(993);
    await run(days.g, days.a, '2025-11-01', '2025-11-09', { new: 0 });
    await run(days.g, days.a, '2025-11-15', '2025-11-28', { new: 0 });
    expect((await days.check()).causes.map((c: { key: string; from: string; to: string }) => [c.key, c.from, c.to])).toEqual([['import_gap', '2025-11-10', '2025-11-14'], ['import_gap', '2025-11-29', '2025-11-30']]);

    const opening = await giro(1100);
    await s.db.insertInto('account_statement').values({ organization_id: opening.g.organizationId, guardianship_id: opening.g.id, account_id: opening.a, source: 'typed', covers_from: '2025-11-01', covers_to: '2025-11-15', opening_cents: eur(1100), closing_cents: eur(1100) }).execute();
    expect((await opening.check()).causes[0]).toMatchObject({ key: 'opening_gap', amountCents: 10_000, from: '2025-11-01' });
  });

  it('looks only after the last month end that matched, and says so when it knows no cause', async () => {
    const { g, a, check } = await giro(900);
    await addEntry(s.db, g, a, '2025-11-05', eur(-50), 'Strom');
    await addEntry(s.db, g, a, '2025-11-06', eur(-50), 'Strom');
    await addStatement(s.db, g, a, '2025-12-31', eur(950));
    expect(await check('2025-12-31')).toMatchObject({ state: 'differs', differenceCents: 5000, causes: [] });
    // The day the period ends has no balance yet, but the nearest one is named.
    const p = await s.db.selectFrom('reporting_period').select('id').executeTakeFirstOrThrow();
    const r = (await s.api(g).get(`/balance-check?periodId=${p.id}`)).body;
    expect(r.range).toEqual(YEAR_1);
    expect(r.accounts[0]).toMatchObject({ day: YEAR_1.to, state: 'missing', otherDay: '2025-12-31' });
  });

  it('two balances for one day differ, and a transfer that is linked is no cause', async () => {
    const { g, a, check } = await giro(1000);
    await addStatement(s.db, g, a, '2025-11-30', eur(990), 'statement');
    expect(await check()).toMatchObject({ state: 'differs', declared: [{ cents: 99_000 }, { cents: 100_000 }] });
    const book = await addAccount(s.db, g, 'savings', 'Sparbuch', eur(900));
    const pair = [await addEntry(s.db, g, a, '2025-11-10', eur(-10), 'Umbuchung'), await addEntry(s.db, g, book, '2025-11-10', eur(10), 'Umbuchung')] as const;
    await addTransfer(s.db, g, ...pair);
    expect(await check()).toMatchObject({ differenceCents: 0, causes: [] });
  });

  it('a finished paper keeps its period closed for the account', async () => {
    const { g, a } = await giro(1000);
    await finalisePaper(s.db, g, await draftPaper(s.db, g, 'account', YEAR_1));
    expect(refusal(await s.api(g).patch(`/accounts/${a}`, { ledgerFrom: null }))).toBe('409 period-locked');
    expect(refusal(await s.api(g).del(`/accounts/${a}`))).toBe('409 account-in-use');
  });
});
