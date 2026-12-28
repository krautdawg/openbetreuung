import { z } from 'zod';
import { addDays, maxDate, minDate } from '../../shared/dates.ts';
import type { AccountCheck, Cause, Range } from '../../shared/betreuung/figures.ts';
import type { Db } from '../db.ts';
import { balanceOn, declaredOn, ledgerOpening, type Books, type Entry } from './balance.ts';
import { unlinkedTransfers } from './transfers.ts';

/** Two equal bookings at most this many days apart may be one entered twice. */
const TWICE_DAYS = 5;
/** What an import left out, as lane L3 keeps it in `import_run.counts` next to the numbers (the rows themselves are cleared on commit). */
const leftOut = z.object({ pending: z.number().optional(), skipped: z.array(z.object({ reason: z.string(), bookedOn: z.string(), amountCents: z.number() })).optional() });

/** The amount with two neighbouring digits exchanged: 4500 → 5400, 4050. */
function swaps(amount: number): number[] {
  const digits = String(Math.abs(amount));
  return Array.from({ length: digits.length - 1 }, (_, i) => Math.sign(amount) * Number(digits.slice(0, i) + digits[i + 1] + digits[i] + digits.slice(i + 2)));
}

/**
 * Likely causes of a difference (design.md §3.4): first what explains the amount to the cent, then what may play a part.
 * Everything before the last month end that matched the bank is out of the question.
 */
export async function causesOf(tx: Db, books: Books, check: AccountCheck, range: Range): Promise<Cause[]> {
  const a = books.accounts.find((x) => x.id === check.accountId);
  const missing = check.differenceCents;
  if (!a?.ledger_from || !missing) return [];
  const matched = check.months.findLast((m) => m.state === 'match')?.day;
  const start = matched ? addDays(matched, 1) : maxDate(a.ledger_from, range.from);
  const within = (day: string | null) => day !== null && day >= start && day <= check.day;
  const entries = books.entries.filter((e) => e.account_id === a.id && within(e.booked_on));
  const exact: Cause[] = [];
  const maybe: Cause[] = [];
  const cause = (key: Cause['key'], more: Partial<Cause> = {}): Cause => ({ key, amountCents: null, entryIds: [], importId: null, from: null, to: null, ...more });

  // The balance was already off when the days in question began.
  const before = (day: string) => (day === a.ledger_from ? ledgerOpening(books, a) : balanceOn(books, a, addDays(day, -1)));
  const printed = books.statements.filter((s) => s.account_id === a.id && s.opening_cents !== null && within(s.covers_from)).map((s) => ({ day: s.covers_from!, cents: s.opening_cents! }));
  const eve = matched || start === a.ledger_from ? undefined : declaredOn(books, a.id, addDays(start, -1))[0];
  if (eve) printed.unshift({ day: start, cents: eve.cents });
  const gap = printed.find((p) => before(p.day) !== null && p.cents - before(p.day)! === missing);
  if (gap) exact.push(cause('opening_gap', { amountCents: missing, from: gap.day, to: gap.day }));

  const runs = await tx.selectFrom('import_run').select(['id', 'covers_from', 'covers_to', 'counts']).where('account_id', '=', a.id).where('status', '=', 'committed').orderBy('covers_from').execute();
  for (const r of runs) {
    const { pending, skipped } = leftOut.safeParse(r.counts).data ?? {};
    const row = skipped?.find((s) => s.reason === 'pending' && s.amountCents === missing && within(s.bookedOn));
    if (row) exact.push(cause('pending_skipped', { amountCents: missing, importId: r.id, from: row.bookedOn, to: row.bookedOn }));
    else if (pending && !skipped && r.covers_from !== null && r.covers_to !== null && r.covers_from <= check.day && r.covers_to >= start) maybe.push(cause('pending_skipped', { importId: r.id, from: r.covers_from, to: r.covers_to }));
  }

  // Two equal rows of one bank file are two bookings; anything else may be the same one twice.
  const twice = entries.filter((e) => e.amount_cents === -missing).flatMap((e, i, list) => {
    const next = list[i + 1];
    return next && next.booked_on <= addDays(e.booked_on, TWICE_DAYS) && (e.import_run_id === null || e.import_run_id !== next.import_run_id) ? [e.id, next.id] : [];
  });
  if (twice.length) exact.push(cause('duplicate', { amountCents: missing, entryIds: [...new Set(twice)] }));

  const other = new Map(books.entries.filter((e) => e.account_id !== a.id && e.amount_cents === -missing && within(e.booked_on)).map((e) => [e.id, e]));
  const halves = unlinkedTransfers(books).singles.filter((id) => other.has(id));
  if (halves.length) exact.push(cause('transfer_half', { amountCents: missing, entryIds: halves }));

  const proposed = await tx.selectFrom('ledger_entry').select(['id', 'amount_cents']).where('account_id', '=', a.id).where('status', '=', 'proposed').where('booked_on', '>=', start).where('booked_on', '<=', check.day).orderBy('booked_on').orderBy('position').execute();
  const one = proposed.find((p) => p.amount_cents === missing);
  if (one) exact.push(cause('proposals', { amountCents: missing, entryIds: [one.id] }));
  else if (proposed.length) (proposed.reduce((n, p) => n + p.amount_cents, 0) === missing ? exact : maybe).push(cause('proposals', { entryIds: proposed.map((p) => p.id) }));

  // The bank's own rows have the right sign and the right digits.
  const typed = entries.filter((e) => e.source === 'manual');
  const ids = (list: Entry[]) => list.map((e) => e.id);
  const signs = typed.filter((e) => e.amount_cents * -2 === missing);
  if (signs.length) exact.push(cause('wrong_sign', { amountCents: missing / -2, entryIds: ids(signs) }));
  const swapped = typed.filter((e) => swaps(e.amount_cents).some((s) => s - e.amount_cents === missing));
  if (swapped.length) exact.push(cause('swapped_digits', { amountCents: missing, entryIds: ids(swapped) }));
  else if (missing % 9 === 0 && !exact.length) maybe.push(cause('swapped_digits', { amountCents: missing }));

  // Days between the files, and after the last one. Before the first file the bookings came by hand.
  let covered: string | null = null;
  const files = runs.flatMap((r) => (r.covers_from !== null && r.covers_to !== null ? [{ from: r.covers_from, to: r.covers_to }] : []));
  for (const f of [...files, { from: addDays(check.day, 1), to: check.day }]) {
    if (covered !== null) {
      const from = maxDate(addDays(covered, 1), start);
      const to = minDate(addDays(f.from, -1), check.day);
      if (from <= to) maybe.push(cause('import_gap', { from, to }));
    }
    covered = covered === null ? f.to : maxDate(covered, f.to);
  }
  return [...exact, ...maybe];
}
