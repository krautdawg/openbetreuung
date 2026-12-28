import { randomUUID } from 'node:crypto';
import type { Insertable } from 'kysely';
import type { Db, AssetTable, FilingTable, GuardianshipTable, LedgerEntryTable, MoneyAccountTable, PersonTable } from '../../src/server/db.ts';
import { putBlob } from '../../src/server/files/store.ts';
import { loadBooks, periodFigures, type Range } from '../../src/server/betreuung/balance.ts';
import type { AccountKind, AssetKind, FilingKind, PaperTotals, StatementSource } from '../../src/shared/betreuung/common.ts';
import type { testApp } from '../helpers.ts';

/**
 * Data for the tests of every lane. It writes rows directly, never through the routes of another lane, and goes through
 * all triggers of the database. All people, courts and numbers are invented.
 */
type Ctx = Awaited<ReturnType<typeof testApp>>;

/** 1240.5 → 124050: test data reads like the bank statement. */
export const eur = (amount: number) => Math.round(amount * 100);

/** One organisation with Betreuer:in (`owner`), Mithilfe (`staff`) and Lesezugriff (`reader`), agent access off. */
export async function betreuungOrg(ctx: Ctx) {
  // Loaded here, not above: the e2e specs use this file too, and vitest cannot run inside Playwright.
  const { agentOrg } = await import('../agents/fixtures.ts');
  const o = await agentOrg(ctx);
  const { organization_id: organizationId } = await ctx.db.selectFrom('app_user').select('organization_id').where('id', '=', o.users.owner).executeTakeFirstOrThrow();
  return { ...o, organizationId };
}

export async function setAgents(db: Db, organizationId: string, on: boolean) {
  const agents_enabled_at = on ? new Date() : null;
  await db.insertInto('betreuung_settings').values({ organization_id: organizationId, agents_enabled_at }).onConflict((oc) => oc.column('organization_id').doUpdateSet({ agents_enabled_at })).execute();
}

/** A personal token of the owner (acts as this person's agent) and an API key with the role Betreuer:in, both with all rights. */
export async function agentTokens(o: Awaited<ReturnType<typeof betreuungOrg>>) {
  const pat = await o.as('owner').post('/personal-tokens', { name: 'Testagent', access: 'write', expiresInDays: 30 });
  if (pat.status !== 201) throw new Error(JSON.stringify(pat.body));
  const role = ((await o.as('owner').get('/roles')).body as { id: string; name: string }[]).find((r) => r.name === 'Betreuer:in')!;
  const key = await o.as('owner').post('/api-tokens', { name: 'Testschlüssel', roleId: role.id });
  if (key.status !== 201) throw new Error(JSON.stringify(key.body));
  return { agent: pat.body.token as string, apiKey: key.body.token as string };
}

/** An active guardianship with asset administration; the guardian is a niece, so a yearly account is owed. */
export async function addGuardianship(db: Db, organizationId: string, over: Partial<Insertable<GuardianshipTable>> & { person?: Partial<Insertable<PersonTable>> } = {}) {
  const { person, ...g } = over;
  const p = await db.insertInto('person').values({ organization_id: organizationId, first_name: 'Helga', last_name: 'Brinkmann', birth_date: '1941-03-09', street: 'Ulmenweg 4', postal_code: '27283', city: 'Verden', ...person } as Insertable<PersonTable>).returning('id').executeTakeFirstOrThrow();
  const row = await db.insertInto('guardianship').values({
    organization_id: organizationId, person_id: p.id, status: 'active',
    court_name: 'Amtsgericht Musterstadt', file_number: '12 XVII 345/25', land: 'NI',
    effective_on: '2025-11-01', books_from: '2025-11-01', includes_assets: true, relationship: 'other_family',
    guardian_name: 'Miriam Brinkmann', ...g,
  }).returning('id').executeTakeFirstOrThrow();
  return { id: row.id, personId: p.id, organizationId };
}
export type G = Awaited<ReturnType<typeof addGuardianship>>;

const child = (g: G) => ({ organization_id: g.organizationId, guardianship_id: g.id });

/** An account with bookings from its first day on; `ledger_from: null` keeps balances only. */
export async function addAccount(db: Db, g: G, kind: AccountKind, label: string, openingCents: number, over: Partial<Insertable<MoneyAccountTable>> = {}) {
  const tracked_from = over.tracked_from ?? (await db.selectFrom('guardianship').select('books_from').where('id', '=', g.id).executeTakeFirstOrThrow()).books_from!;
  const { n } = await db.selectFrom('money_account').select((eb) => eb.fn.countAll<number>().as('n')).where('guardianship_id', '=', g.id).executeTakeFirstOrThrow();
  return (await db.insertInto('money_account').values({ ...child(g), kind, label, opening_cents: openingCents, tracked_from, ledger_from: kind === 'care_home' ? null : tracked_from, position: Number(n) + 1, ...over }).returning('id').executeTakeFirstOrThrow()).id;
}

/** A confirmed booking; `over.status = 'proposed'` for one that waits. */
export async function addEntry(db: Db, g: G, accountId: string, bookedOn: string, amountCents: number, purpose: string, over: Partial<Insertable<LedgerEntryTable>> = {}) {
  return (await db.insertInto('ledger_entry').values({ ...child(g), account_id: accountId, booked_on: bookedOn, amount_cents: amountCents, purpose, ...over }).returning('id').executeTakeFirstOrThrow()).id;
}

export const addTransfer = async (db: Db, g: G, outEntryId: string, inEntryId: string, dateNote: string | null = null) =>
  (await db.insertInto('transfer').values({ ...child(g), out_entry_id: outEntryId, in_entry_id: inEntryId, date_note: dateNote }).returning('id').executeTakeFirstOrThrow()).id;

/** A stored file of the guardianship, with real bytes in the encrypted store. */
export async function addFile(db: Db, g: G, purpose: 'receipt' | 'statement' | 'evidence' | 'filing' | 'import' | 'export', name = 'datei.pdf', bytes = Buffer.from(`%PDF-1.4 ${randomUUID()}`)) {
  const sha256 = await putBlob(bytes);
  const f = await db.insertInto('file').values({ ...child(g), purpose, name, sha256, size_bytes: bytes.length, mime_type: 'application/pdf' }).returning('id').executeTakeFirstOrThrow();
  return { id: f.id, sha256 };
}

/** What the bank says for a day. `source: 'statement'` stores a PDF that covers `from` to `on`. */
export async function addStatement(db: Db, g: G, accountId: string, on: string, closingCents: number, source: StatementSource = 'typed', from: string | null = null) {
  const file = source === 'statement' ? await addFile(db, g, 'statement', 'auszug.pdf') : null;
  return (await db.insertInto('account_statement').values({ ...child(g), account_id: accountId, source, covers_from: from ?? (file ? on : null), covers_to: on, closing_cents: closingCents, file_id: file?.id ?? null }).returning('id').executeTakeFirstOrThrow()).id;
}

/** An asset or a debt with its values by day. */
export async function addAsset(db: Db, g: G, kind: AssetKind, label: string, values: Record<string, number>, over: Partial<Insertable<AssetTable>> = {}) {
  const held_from = over.held_from ?? Object.keys(values).sort()[0]!;
  const a = await db.insertInto('asset').values({ ...child(g), side: kind === 'secured_debt' || kind === 'other_debt' ? 'debt' : 'asset', kind, label, held_from, ...over }).returning('id').executeTakeFirstOrThrow();
  for (const [valued_on, value_cents] of Object.entries(values)) await db.insertInto('asset_value').values({ ...child(g), asset_id: a.id, valued_on, value_cents, basis: 'statement' }).execute();
  return a.id;
}

export const addPeriod = async (db: Db, g: G, endsOn: string) =>
  (await db.insertInto('reporting_period').values({ ...child(g), ends_on: endsOn }).returning('id').executeTakeFirstOrThrow()).id;

export async function addReceipt(db: Db, g: G, label: string, entryIds: string[] = []) {
  const file = await addFile(db, g, 'receipt', `${label}.pdf`);
  const r = await db.insertInto('receipt').values({ ...child(g), file_id: file.id, label }).returning('id').executeTakeFirstOrThrow();
  for (const entry_id of entryIds) await db.insertInto('entry_receipt').values({ ...child(g), entry_id, receipt_id: r.id }).execute();
  return { id: r.id, fileId: file.id };
}

// ---- Papers -------------------------------------------------------------------------------------------------------

export const draftPaper = async (db: Db, g: G, kind: FilingKind, range: Range, over: Partial<Insertable<FilingTable>> = {}) =>
  (await db.insertInto('filing').values({ ...child(g), kind, covers_from: range.from, covers_to: range.to, ...over }).returning('id').executeTakeFirstOrThrow()).id;

/** Draft → final. Without `totals` the figures of the books are printed, as the real paper does. */
export async function finalisePaper(db: Db, g: G, filingId: string, totals?: PaperTotals) {
  const f = await db.selectFrom('filing').select(['covers_from', 'covers_to']).where('id', '=', filingId).executeTakeFirstOrThrow();
  const t = totals ?? periodFigures(await loadBooks(db, g.id), { from: f.covers_from, to: f.covers_to }).totals;
  const file = await addFile(db, g, 'filing', 'papier.pdf');
  await db.updateTable('filing').set({ status: 'final', snapshot: JSON.stringify({ totals: t }), pdf_file_id: file.id, pdf_sha256: file.sha256, finalised_at: new Date() }).where('id', '=', filingId).execute();
}
export const submitPaper = (db: Db, filingId: string, on: string) => db.updateTable('filing').set({ status: 'submitted', submitted_on: on, submitted_via: 'post' }).where('id', '=', filingId).execute();

/** A paper finished and handed in. */
export async function filePaper(db: Db, g: G, kind: FilingKind, range: Range, submittedOn: string, totals?: PaperTotals) {
  const id = await draftPaper(db, g, kind, range);
  await finalisePaper(db, g, id, totals);
  await submitPaper(db, id, submittedOn);
  return id;
}

/** A new draft version of a handed-in paper: opens its period again. */
export async function correctPaper(db: Db, g: G, filingId: string, reason = 'Zahlendreher in einer Buchung') {
  const f = await db.selectFrom('filing').selectAll().where('id', '=', filingId).executeTakeFirstOrThrow();
  return draftPaper(db, g, f.kind, { from: f.covers_from, to: f.covers_to }, { version: f.version + 1, correction_reason: reason });
}

// ---- Two worked years (design.md §8) --------------------------------------------------------------------------------

export const YEAR_1: Range = { from: '2025-11-01', to: '2026-10-31' };
export const YEAR_2: Range = { from: '2026-11-01', to: '2027-10-31' };
/** Calculated by hand; the table of design.md §8. The two halves of a joint account count for the person. */
export const YEAR_1_TOTALS = { openingCents: 617_551, incomeCents: 1_784_990, expensesCents: 1_293_000, addedCents: 0, revaluedCents: 30_000, removedCents: 0, closingCents: 1_139_541 };

/** Books of the first year and the two cut-offs; nothing is filed yet. The transfer over the cut-off is not linked. */
export async function workedYear(db: Db, organizationId: string) {
  const g = await addGuardianship(db, organizationId);
  const current = await addAccount(db, g, 'current', 'Girokonto', eur(1240.5), { iban: 'DE02120300000000202051' });
  const savings = await addAccount(db, g, 'savings', 'Sparbuch mit der Schwester', eur(5000.01), { share_num: 1, share_den: 2 });
  const cash = await addAccount(db, g, 'cash', 'Barkasse', eur(35));
  const fund = await addAsset(db, g, 'securities', 'Fondsanteile', { [YEAR_1.from]: eur(3000), [YEAR_1.to]: eur(3180) });
  const debt = await addAsset(db, g, 'other_debt', 'Rate Waschmaschine', { [YEAR_1.from]: eur(600), [YEAR_1.to]: eur(480) });

  const months = Array.from({ length: 12 }, (_, i) => `${i < 2 ? 2025 : 2026}-${String(((i + 10) % 12) + 1).padStart(2, '0')}`);
  for (const m of months) {
    await addEntry(db, g, current, `${m}-05`, eur(-980), 'Miete und Pflege', { category: 'housing', counterparty: 'Haus Ulmenhof' });
    await addEntry(db, g, current, `${m}-28`, eur(1450), 'Altersrente', { category: 'pension', counterparty: 'Rentenkasse' });
  }
  const e = {
    toCash: await addEntry(db, g, current, '2026-03-15', eur(-200), 'Abhebung am Automaten', { category: 'transfer' }),
    intoCash: await addEntry(db, g, cash, '2026-03-15', eur(200), 'Abhebung vom Girokonto', { category: 'transfer' }),
    toSavings: await addEntry(db, g, current, '2026-06-10', eur(-300), 'Umbuchung auf das Sparbuch', { category: 'transfer' }),
    intoSavings: await addEntry(db, g, savings, '2026-06-10', eur(300), 'Umbuchung vom Girokonto', { category: 'transfer' }),
    shoes: await addEntry(db, g, current, '2026-05-02', eur(-89.9), 'Schuhe', { category: 'living' }),
    refund: await addEntry(db, g, current, '2026-05-09', eur(89.9), 'Schuhe zurückgegeben', { category: 'refunds' }),
    pharmacy: await addEntry(db, g, current, '2026-07-20', eur(-45), 'Apotheke', { category: 'health' }),
    lateOut: await addEntry(db, g, current, '2026-10-30', eur(-500), 'Umbuchung auf das Sparbuch', { category: 'transfer' }),
    interest: await addEntry(db, g, savings, '2025-12-31', eur(20.01), 'Zinsen', { category: 'interest' }),
    hairdresser: await addEntry(db, g, cash, '2026-04-01', eur(-25), 'Friseurin', { category: 'leisure' }),
    magazines: await addEntry(db, g, cash, '2026-05-05', eur(-10.1), 'Zeitschriften', { category: 'leisure' }),
  };
  const transfers = { cash: await addTransfer(db, g, e.toCash, e.intoCash), savings: await addTransfer(db, g, e.toSavings, e.intoSavings) };
  const periods = [await addPeriod(db, g, YEAR_1.to), await addPeriod(db, g, YEAR_2.to)];
  await addStatement(db, g, current, YEAR_1.to, eur(5835.5), 'statement', YEAR_1.from);
  await addStatement(db, g, savings, YEAR_1.to, eur(5320.02));
  await addStatement(db, g, cash, YEAR_1.to, eur(199.9), 'count');
  return { g, accounts: { current, savings, cash }, assets: { fund, debt }, entries: e, transfers, periods };
}
export type Worked = Awaited<ReturnType<typeof workedYear>>;

/** The second year of design.md §8: the money arrives on 2 November, one pension, one rent. */
export async function secondYear(db: Db, w: Worked) {
  const lateIn = await addEntry(db, w.g, w.accounts.savings, '2026-11-02', eur(500), 'Umbuchung vom Girokonto', { category: 'transfer' });
  const pension = await addEntry(db, w.g, w.accounts.current, '2026-11-28', eur(1450), 'Altersrente', { category: 'pension' });
  const rent = await addEntry(db, w.g, w.accounts.current, '2026-11-05', eur(-980), 'Miete und Pflege', { category: 'housing' });
  return { lateIn, pension, rent };
}

// ---- The worked example of a public handbook --------------------------------------------------------------------------

export const HANDBOOK: Range = { from: '2023-11-01', to: '2024-10-31' };
/** Lower Saxony, handbook for volunteer guardians, pp. 57 to 96: the figures only, the words are ours. */
export const HANDBOOK_TOTALS = { openingCents: 11_397_500, incomeCents: 400_900, expensesCents: 357_300, closingCents: 11_441_100 };

export async function handbookYear(db: Db, organizationId: string) {
  const g = await addGuardianship(db, organizationId, { effective_on: HANDBOOK.from, books_from: HANDBOOK.from, person: { first_name: 'Frieda', last_name: 'Mustermann' } });
  const cash = await addAccount(db, g, 'cash', 'Barkasse', eur(25));
  const current = await addAccount(db, g, 'current', 'Girokonto', eur(3000));
  const savingsB = await addAccount(db, g, 'savings', 'Sparbuch B', eur(7000));
  const savingsC = await addAccount(db, g, 'savings', 'Sparbuch C', eur(1300), { share_num: 1, share_den: 2 });
  const half = { share_num: 1, share_den: 2 };
  const value = (v: number) => ({ [HANDBOOK.from]: eur(v) });
  await addAsset(db, g, 'life_insurance', 'Lebensversicherung', value(12_700));
  await addAsset(db, g, 'real_estate', 'Einfamilienhaus', value(170_000), half);
  await addAsset(db, g, 'household', 'Hausrat', value(1000), half);
  await addAsset(db, g, 'valuables', 'Ring', value(5000));
  await addAsset(db, g, 'valuables', 'Ehering', value(100));

  const add = (account: string, on: string, amount: number, what: string) => addEntry(db, g, account, on, eur(amount), what);
  await add(current, '2023-11-03', 975, 'Rente');
  const w1 = await add(current, '2023-11-03', -200, 'Barabhebung');
  await add(current, '2023-11-04', -30, 'Strom');
  await add(current, '2023-11-05', -60, 'Wasser');
  await add(current, '2023-11-10', -33, 'Telefon');
  const toB = await add(current, '2023-11-20', -2350, 'Auf das Sparbuch B');
  const w2 = await add(current, '2023-12-01', -200, 'Barabhebung');
  const fromB = await add(current, '2024-05-15', 100, 'Vom Sparbuch B');
  const w3 = await add(current, '2024-07-01', -100, 'Barabhebung');
  const c1 = await add(cash, '2023-11-03', 200, 'Vom Girokonto');
  await add(cash, '2023-11-03', -200, 'Haushaltsgeld');
  const c2 = await add(cash, '2023-12-01', 200, 'Vom Girokonto');
  await add(cash, '2023-12-03', -200, 'Haushaltsgeld');
  // The handbook dates this withdrawal differently in the cash book and on the account: the app has to point at it.
  const c3 = await add(cash, '2024-05-20', 100, 'Vom Girokonto');
  await add(cash, '2024-05-20', -100, 'Zuzahlung Rollstuhl');
  const intoB = await add(savingsB, '2023-11-20', 2350, 'Vom Girokonto');
  await add(savingsB, '2024-02-01', 73, 'Zinsen');
  const outB = await add(savingsB, '2024-05-15', -100, 'Auf das Girokonto');
  await add(savingsC, '2024-02-10', 22, 'Zinsen');
  const transfers = { w1: await addTransfer(db, g, w1, c1), w2: await addTransfer(db, g, w2, c2), w3: await addTransfer(db, g, w3, c3), toB: await addTransfer(db, g, toB, intoB), fromB: await addTransfer(db, g, outB, fromB) };
  const period = await addPeriod(db, g, HANDBOOK.to);
  for (const [account, balance] of [[cash, 25], [current, 1102], [savingsB, 9323], [savingsC, 1322]] as const) await addStatement(db, g, account, HANDBOOK.to, eur(balance));
  return { g, accounts: { cash, current, savingsB, savingsC }, transfers, period };
}
