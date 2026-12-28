import type { Account, Books, Entry, Range } from './balance.ts';

/** Two halves further apart than this are no likely pair. */
const MAX_DAYS = 10;
const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
/** Bookings of this account can exist on that day. */
const isLedgerDay = (a: Account, day: string) => a.ledger_from !== null && day >= a.ledger_from && (a.closed_on === null || day <= a.closed_on);
const CASH = /geldautomat|bargeld|barabhebung|barauszahlung|abhebung/i;
const OWN = /umbuchung|übertrag|eigenes konto/i;

/**
 * Bookings that look like a transfer between own accounts and are not linked: likely pairs (equal amounts within ten
 * days, the closest days first), and halves without a partner. Only accounts whose bookings are kept here can hold a
 * half. The paper checks (L5) read it too.
 */
export function unlinkedTransfers(books: Books, range?: Range): { pairs: { outId: string; inId: string }[]; singles: string[] } {
  const linked = new Set(books.transfers.flatMap((t) => [t.out_entry_id, t.in_entry_id]));
  const counted = new Map(books.accounts.filter((a) => !a.self_managed).map((a) => [a.id, a]));
  // Money the person took out alone never reached a cash box of the guardian.
  const free = books.entries.filter((e) => !linked.has(e.id) && !e.self_withdrawn && counted.has(e.account_id));
  const inRange = (e: Entry) => !range || (e.booked_on >= range.from && e.booked_on <= range.to);
  // A category other than "transfer" says what it was; one half may still wait for its answer.
  const undecided = (e: Entry) => e.category === null || e.category === 'transfer';

  const candidates = free.filter((e) => e.amount_cents < 0).flatMap((out) => free
    .filter((into) => into.amount_cents === -out.amount_cents && into.account_id !== out.account_id && (undecided(out) || undecided(into)))
    .map((into) => ({ out, into, days: Math.abs(dayNumber(out.booked_on) - dayNumber(into.booked_on)) }))
    .filter((c) => c.days <= MAX_DAYS))
    .sort((a, b) => a.days - b.days);
  const used = new Set<string>();
  const pairs: { outId: string; inId: string }[] = [];
  for (const { out, into } of candidates) {
    if (used.has(out.id) || used.has(into.id)) continue;
    used.add(out.id).add(into.id);
    if (inRange(out) || inRange(into)) pairs.push({ outId: out.id, inId: into.id });
  }

  const looksOwn = (e: Entry) => {
    const others = [...counted.values()].filter((a) => a.id !== e.account_id && isLedgerDay(a, e.booked_on));
    if (e.counterparty_iban && others.some((a) => a.iban === e.counterparty_iban)) return true;
    if (!undecided(e) || !others.length) return false;
    const words = `${e.counterparty ?? ''} ${e.purpose ?? ''} ${e.explanation ?? ''}`;
    return e.category === 'transfer' || OWN.test(words) || (CASH.test(words) && others.some((a) => a.kind === 'cash'));
  };
  return { pairs, singles: free.filter((e) => !used.has(e.id) && inRange(e) && looksOwn(e)).map((e) => e.id) };
}
