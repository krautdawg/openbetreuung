import type { Selectable } from 'kysely';
import type { AccountStatementTable, AssetTable, AssetValueTable, Db, LedgerEntryTable, MoneyAccountTable, TransferTable } from '../db.ts';
import { shareOf } from '../../shared/betreuung/common.ts';
import type { AccountCheck, Cause, CheckState, Declared, Figures, ItemFigures, Range, Sums } from '../../shared/betreuung/figures.ts';
import { addDays, periodEnd } from '../../shared/dates.ts';
import { causesOf } from './causes.ts';

export type { AccountCheck, Figures, Range, Sums } from '../../shared/betreuung/figures.ts';

/**
 * Balances, shares and the balance check (design.md §3.3, §3.4). `loadBooks` reads a guardianship once; everything else
 * is a pure function of these rows, so a paper, a screen and a check can never add up differently. Amounts are full
 * amounts in whole cents as the bank books them, unless a name says `share`.
 */
export type Account = Selectable<MoneyAccountTable>;
export type Statement = Selectable<AccountStatementTable>;
export type Entry = Omit<Selectable<LedgerEntryTable>, 'raw'>;
export type Asset = Selectable<AssetTable> & { values: Selectable<AssetValueTable>[] };

export interface Books {
  guardianshipId: string;
  booksFrom: string | null;
  balanceScope: 'all_assets' | 'money_only';
  accounts: Account[];
  /** Confirmed ones only, by day and position. */
  entries: Entry[];
  statements: Statement[];
  assets: Asset[];
  transfers: Selectable<TransferTable>[];
}

const ENTRY_COLUMNS = ['id', 'organization_id', 'guardianship_id', 'account_id', 'position', 'booked_on', 'value_on', 'amount_cents', 'counterparty', 'counterparty_iban', 'purpose', 'explanation', 'category', 'status', 'source', 'via_agent', 'import_run_id', 'bank_ref', 'fingerprint', 'occurrence', 'receipt_mode', 'no_receipt_reason', 'self_withdrawn', 'replaces_id', 'void_reason', 'voided_at', 'confirmed_by', 'confirmed_at', 'created_by', 'created_at', 'updated_at'] as const;

export async function loadBooks(tx: Db, guardianshipId: string): Promise<Books> {
  const g = await tx.selectFrom('guardianship').select(['books_from', 'balance_scope']).where('id', '=', guardianshipId).executeTakeFirstOrThrow();
  const accounts = await tx.selectFrom('money_account').selectAll().where('guardianship_id', '=', guardianshipId).orderBy('position').orderBy('created_at').orderBy('id').execute();
  const entries = await tx.selectFrom('ledger_entry').select(ENTRY_COLUMNS).where('guardianship_id', '=', guardianshipId).where('status', '=', 'confirmed').orderBy('booked_on').orderBy('position').execute();
  const statements = await tx.selectFrom('account_statement').selectAll().where('guardianship_id', '=', guardianshipId).orderBy('covers_to').orderBy('created_at').execute();
  const assets = await tx.selectFrom('asset').selectAll().where('guardianship_id', '=', guardianshipId).orderBy('created_at').orderBy('id').execute();
  const values = await tx.selectFrom('asset_value').selectAll().where('guardianship_id', '=', guardianshipId).orderBy('valued_on').execute();
  const transfers = await tx.selectFrom('transfer').selectAll().where('guardianship_id', '=', guardianshipId).orderBy('created_at').execute();
  return { guardianshipId, booksFrom: g.books_from, balanceScope: g.balance_scope, accounts, entries, statements, assets: assets.map((a) => ({ ...a, values: values.filter((v) => v.asset_id === a.id) })), transfers };
}

// ---- What the bank says -------------------------------------------------------------------------------------------

/** The bank's PDF goes before a balance typed by hand or counted, that before one computed from an import file. */
const PRECEDENCE: Record<Statement['source'], number> = { statement: 0, typed: 1, count: 1, import: 2 };

/** All balances declared for exactly this day, the one that counts first. Two different amounts are a contradiction. */
export function declaredOn(books: Books, accountId: string, on: string): Declared[] {
  return books.statements
    .filter((s) => s.account_id === accountId && s.covers_to === on)
    .sort((a, b) => PRECEDENCE[a.source] - PRECEDENCE[b.source] || b.created_at.getTime() - a.created_at.getTime())
    .map((s) => ({ cents: s.closing_cents, source: s.source, statementId: s.id }));
}

// ---- Accounts -----------------------------------------------------------------------------------------------------

/** Balance before the first booking of the ledger; null while the balance of the day before is not declared. */
export function ledgerOpening(books: Books, a: Account): number | null {
  if (a.ledger_from === null) return null;
  if (a.ledger_from === a.tracked_from) return a.opening_cents;
  return declaredOn(books, a.id, addDays(a.ledger_from, -1))[0]?.cents ?? null;
}

const entriesOf = (books: Books, accountId: string) => books.entries.filter((e) => e.account_id === accountId);
const sum = (list: readonly number[]) => list.reduce((n, c) => n + c, 0);
/** null as soon as one part is unknown: a sum with a gap is no sum. */
const total = (list: readonly (number | null)[]) => (list.includes(null) ? null : sum(list as number[]));

/** Full balance at the end of a day: from the ledger where it runs, else the balance declared for exactly this day; null = unknown. */
export function balanceOn(books: Books, a: Account, on: string): number | null {
  if (a.ledger_from !== null && on >= a.ledger_from) {
    const opening = ledgerOpening(books, a);
    return opening === null ? null : opening + sum(entriesOf(books, a.id).filter((e) => e.booked_on <= on).map((e) => e.amount_cents));
  }
  return declaredOn(books, a.id, on)[0]?.cents ?? null;
}

export interface LedgerLine {
  entry: Entry;
  /** Full balance after this booking; null while the opening is not known. */
  balanceAfterCents: number | null;
  /** The person's part of this booking: share of the balance after minus share of the balance before. */
  shareCents: number | null;
  /** Running number inside account and range: the receipt number of design.md §3.7. */
  number: number;
  /** The same with the account in front, as on papers and in the folder: "1-07". */
  receiptNo: string;
}

/** The bookings of one account in a range with running balance, share and receipt number. */
export function ledgerLines(books: Books, accountId: string, range: Range): LedgerLine[] {
  const a = books.accounts.find((x) => x.id === accountId);
  if (!a) return [];
  let running = ledgerOpening(books, a);
  const lines: LedgerLine[] = [];
  for (const entry of entriesOf(books, accountId)) {
    const before = running;
    if (running !== null) running += entry.amount_cents;
    if (entry.booked_on < range.from || entry.booked_on > range.to) continue;
    const number = lines.length + 1;
    lines.push({
      entry,
      balanceAfterCents: running,
      shareCents: before === null || running === null ? null : shareOf(running, a.share_num, a.share_den) - shareOf(before, a.share_num, a.share_den),
      number,
      receiptNo: `${a.position}-${String(number).padStart(2, '0')}`,
    });
  }
  return lines;
}

// ---- Figures of a period --------------------------------------------------------------------------------------------

type Parts = Pick<Sums, 'openingCents' | 'addedCents' | 'incomeCents' | 'expensesCents' | 'removedCents' | 'closingCents'>;
/** What none of the other lines explains is a change without booking; zero for an account whose ledger covers the range. */
function closeSums(p: Parts): Sums {
  const known = total([p.openingCents, p.addedCents, p.incomeCents, p.expensesCents === null ? null : -p.expensesCents, p.removedCents]);
  return { ...p, revaluedCents: known === null || p.closingCents === null ? null : p.closingCents - known };
}
const mapParts = (p: Parts, f: (c: number) => number): Parts => Object.fromEntries(Object.entries(p).map(([k, c]) => [k, c === null ? null : f(c)])) as unknown as Parts;

/**
 * Balance at the start, on arrival, on departure and at the end. Something held since the first day of the books is the
 * opening list; anything that starts later is new. Something that goes inside the range is not part of the closing.
 */
function span(books: Books, range: Range, item: { start: string; end: string | null; before: (day: string) => number | null; first: () => number | null; at: (day: string) => number | null }): Parts {
  const fromStart = item.start === range.from && range.from === books.booksFrom;
  const leaves = item.end !== null && item.end <= range.to;
  return {
    openingCents: item.start < range.from ? item.before(addDays(range.from, -1)) : fromStart ? item.first() : 0,
    addedCents: item.start < range.from || fromStart ? 0 : item.first(),
    incomeCents: 0,
    expensesCents: 0,
    removedCents: leaves ? negate(item.at(item.end!)) : 0,
    closingCents: leaves ? 0 : item.at(range.to),
  };
}
const negate = (c: number | null) => (c === null ? null : 0 - c);
const inRange = (range: Range, start: string, end: string | null) => start <= range.to && (end === null || end >= range.from);

function accountFigures(books: Books, a: Account, range: Range): ItemFigures {
  const at = (d: string) => balanceOn(books, a, d);
  const parts = span(books, range, { start: a.tracked_from, end: a.closed_on, before: at, first: () => a.opening_cents, at });
  const lines = ledgerLines(books, a.id, range);
  const side = (pick: (l: LedgerLine) => number | null) => ({
    in: total(lines.filter((l) => l.entry.amount_cents > 0).map(pick)),
    out: negate(total(lines.filter((l) => l.entry.amount_cents < 0).map(pick))),
  });
  const full = side((l) => l.entry.amount_cents);
  const own = side((l) => l.shareCents);
  return {
    id: a.id, label: a.label, kind: a.kind, shareNum: a.share_num, shareDen: a.share_den, counted: !a.self_managed,
    full: closeSums({ ...parts, incomeCents: full.in, expensesCents: full.out }),
    share: closeSums({ ...mapParts(parts, (c) => shareOf(c, a.share_num, a.share_den)), removedCents: parts.removedCents === null ? null : 0 - shareOf(0 - parts.removedCents, a.share_num, a.share_den), incomeCents: own.in, expensesCents: own.out }),
  };
}

/** Full value of an asset on a day: the last one stated on or before it. */
export const assetValueOn = (a: Asset, on: string): number | null => a.values.filter((v) => v.valued_on <= on).at(-1)?.value_cents ?? null;
/** From this day on an asset counts: held since, or known since. */
export const assetStart = (a: Asset) => a.found_on ?? a.held_from;

function assetFigures(books: Books, a: Asset, range: Range): ItemFigures {
  const start = assetStart(a);
  const at = (d: string) => assetValueOn(a, d);
  // Something new may get its first value only later in the range, for example with the bank's yearly letter.
  const first = () => at(start) ?? (start === books.booksFrom ? null : (a.values.find((v) => v.valued_on <= range.to)?.value_cents ?? null));
  const parts = span(books, range, { start, end: a.held_until, before: at, first, at });
  const sign = a.side === 'debt' ? -1 : 1;
  const signed = (f: (c: number) => number) => closeSums(mapParts(parts, (c) => 0 + sign * Math.sign(c) * f(Math.abs(c))));
  return {
    id: a.id, label: a.label, kind: a.kind, shareNum: a.share_num, shareDen: a.share_den, counted: books.balanceScope === 'all_assets',
    full: signed((c) => c),
    share: signed((c) => shareOf(c, a.share_num, a.share_den)),
  };
}

const SUM_KEYS = ['openingCents', 'addedCents', 'incomeCents', 'expensesCents', 'revaluedCents', 'removedCents', 'closingCents'] as const;

/** Everything a paper or the overview adds up for a range of days. A total is null while one of its parts is unknown. */
export function periodFigures(books: Books, range: Range): Figures {
  const accounts = books.accounts.filter((a) => inRange(range, a.tracked_from, a.closed_on)).map((a) => accountFigures(books, a, range));
  const assets = books.assets.filter((a) => inRange(range, assetStart(a), a.held_until)).map((a) => assetFigures(books, a, range));
  const counted = [...accounts, ...assets].filter((i) => i.counted);
  const totals = Object.fromEntries(SUM_KEYS.map((k) => [k, total(counted.map((i) => i.share[k]))])) as unknown as Sums;

  const lineOf = new Map(books.accounts.flatMap((a) => ledgerLines(books, a.id, range)).map((l) => [l.entry.id, l]));
  const byId = new Map(books.entries.map((e) => [e.id, e]));
  const outs: (number | null)[] = [];
  const ins: (number | null)[] = [];
  const differences: (number | null)[] = [];
  const inTransit: Figures['inTransit'] = [];
  for (const t of books.transfers) {
    const [out, into] = [byId.get(t.out_entry_id), byId.get(t.in_entry_id)];
    // A half that is only proposed does not count yet, and neither does the pair.
    if (!out || !into) continue;
    const [o, i] = [lineOf.get(out.id), lineOf.get(into.id)];
    if (o) outs.push(negate(o.shareCents));
    if (i) ins.push(i.shareCents);
    if (o && i) differences.push(total([o.shareCents, i.shareCents]));
    else if (o || i) inTransit.push({ transferId: t.id, amountCents: into.amount_cents, outOn: out.booked_on, inOn: into.booked_on });
  }
  return { range, accounts, assets, totals, ownTransfers: { incomeCents: total(ins), expensesCents: total(outs) }, transferShareDifferenceCents: total(differences), inTransit };
}

// ---- Balance check --------------------------------------------------------------------------------------------------

const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

function checkDay(books: Books, a: Account, on: string): Omit<AccountCheck, 'months'> {
  const hasLedger = a.ledger_from !== null && on >= a.ledger_from;
  const computedCents = hasLedger ? balanceOn(books, a, on) : null;
  const declared = declaredOn(books, a.id, on);
  const declaredCents = declared[0]?.cents ?? null;
  const contradiction = declared.some((d) => d.cents !== declaredCents);
  const differenceCents = computedCents === null || declaredCents === null ? null : declaredCents - computedCents;
  const state: CheckState = contradiction || (differenceCents ?? 0) !== 0 ? 'differs' : declaredCents === null || (hasLedger && computedCents === null) ? 'missing' : hasLedger ? 'match' : 'declared';
  const others = declared.length ? [] : books.statements.filter((s) => s.account_id === a.id).map((s) => s.covers_to).sort((x, y) => Math.abs(dayNumber(x) - dayNumber(on)) - Math.abs(dayNumber(y) - dayNumber(on)));
  return { accountId: a.id, day: on, state, computedCents, declaredCents, differenceCents, declared, otherDay: others[0] ?? null, openingMissing: hasLedger && computedCents === null };
}

/** One account at the end of a range. */
export function checkAccount(books: Books, a: Account, range: Range): AccountCheck {
  const day = a.closed_on !== null && a.closed_on <= range.to ? a.closed_on : range.to;
  const months: AccountCheck['months'] = [];
  if (a.ledger_from !== null) {
    const from = a.ledger_from > range.from ? a.ledger_from : range.from;
    for (let end = periodEnd(from, 1); end < day; end = periodEnd(addDays(end, 1), 1)) months.push({ day: end, state: checkDay(books, a, end).state });
  }
  return { ...checkDay(books, a, day), months };
}

/** Every account that counts in the range against what the bank says, with the likely causes of a difference. */
export async function balanceCheck(tx: Db, books: Books, range: Range): Promise<(AccountCheck & { causes: Cause[] })[]> {
  const out: (AccountCheck & { causes: Cause[] })[] = [];
  for (const a of books.accounts.filter((x) => !x.self_managed && inRange(range, x.tracked_from, x.closed_on))) {
    const check = checkAccount(books, a, range);
    out.push({ ...check, causes: check.state === 'differs' ? await causesOf(tx, books, check, range) : [] });
  }
  return out;
}
