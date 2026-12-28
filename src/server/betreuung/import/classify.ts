import { createHash } from 'node:crypto';
import type { Db } from '../../db.ts';
import type { ImportRow } from '../../../shared/betreuung/imports.ts';
import type { Account } from '../balance.ts';
import type { BankRow, ParsedFile } from './index.ts';

/** What is new in a bank file (design.md §3.6, steps 5 and 6). Nothing is ever dropped silently: what only looks alike is asked. */

const clean = (s: string | null) => (s ?? '').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');

/** What banks write where a booking has no reference ("NONREF" from SWIFT, "NOTPROVIDED" from SEPA). */
const NO_REF = new Set(['', 'NONREF', 'NOTPROVIDED']);

export function fingerprintOf(r: Pick<BankRow, 'bankRef' | 'bookedOn' | 'amountCents' | 'counterpartyIban' | 'purpose'>): string {
  // Day and amount belong to the reference: some banks repeat one for every booking of a kind.
  const basis = r.bankRef && !NO_REF.has(clean(r.bankRef)) ? `ref:${r.bankRef}|${r.bookedOn}|${r.amountCents}` : [r.bookedOn, r.amountCents, r.counterpartyIban ?? '', clean(r.purpose)].join('|');
  return createHash('sha256').update(basis).digest('hex');
}

/** Rows with fingerprint and running number among equal ones: two withdrawals of 50 euros on one day are 1 and 2. */
export function withOccurrence(rows: BankRow[]) {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const fingerprint = fingerprintOf(row);
    const occurrence = (seen.get(fingerprint) ?? 0) + 1;
    seen.set(fingerprint, occurrence);
    return { row, fingerprint, occurrence };
  });
}

const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

/** Is this day one on which the account keeps bookings? Without a ledger every day is: the person is asked first where it starts. */
export const inLedger = (a: Pick<Account, 'ledger_from' | 'closed_on'>, day: string) => (a.ledger_from === null || day >= a.ledger_from) && (a.closed_on === null || day <= a.closed_on);

export async function classify(tx: Db, account: Account, file: ParsedFile): Promise<ImportRow[]> {
  const entries = await tx.selectFrom('ledger_entry').select(['id', 'booked_on', 'amount_cents', 'counterparty', 'purpose', 'source', 'status', 'fingerprint', 'occurrence']).where('account_id', '=', account.id).orderBy('booked_on').orderBy('position').execute();
  const byFingerprint = new Map(entries.filter((e) => e.fingerprint).map((e) => [`${e.fingerprint}#${e.occurrence}`, e]));
  const rows = withOccurrence(file.rows).map(({ row, fingerprint, occurrence }) => ({ row, known: byFingerprint.get(`${fingerprint}#${occurrence}`) }));
  // A booking this file already accounts for is no candidate for another row, and each candidate is offered once.
  const used = new Set(rows.flatMap((r) => (r.known ? [r.known.id] : [])));
  return rows.map(({ row, known }) => {
    const base = { line: row.line, bookedOn: row.bookedOn, amountCents: row.amountCents, counterparty: row.counterparty, purpose: row.purpose, similarTo: null };
    if (known) return { ...base, state: 'known' };
    if (!inLedger(account, row.bookedOn)) return { ...base, state: 'outside' };
    const apart = (e: { booked_on: string }) => Math.abs(dayNumber(e.booked_on) - dayNumber(row.bookedOn));
    // The same words on another day are a second booking (every Monday 50 euros), unless a person typed the first.
    const alike = entries
      .filter((e) => !used.has(e.id) && e.status !== 'voided' && e.amount_cents === row.amountCents && apart(e) <= 3 && (e.source === 'manual' || apart(e) === 0 || clean(e.purpose) !== clean(row.purpose)))
      .sort((a, b) => apart(a) - apart(b))[0];
    if (!alike) return { ...base, state: 'new' };
    used.add(alike.id);
    return { ...base, state: 'similar', similarTo: { entryId: alike.id, bookedOn: alike.booked_on, amountCents: alike.amount_cents, counterparty: alike.counterparty, purpose: alike.purpose } };
  });
}
