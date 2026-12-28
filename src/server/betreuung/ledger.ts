import type { Db } from '../db.ts';
import { versionOf } from '../http/concurrency.ts';
import { Problem } from '../http/problem.ts';
import { addDays, formatDate } from '../../shared/dates.ts';
import { lacksPurpose, type Entry as EntryDto } from '../../shared/betreuung/entries.ts';
import type { Category } from '../../shared/betreuung/categories.ts';
import type { Guardianship } from './access.ts';
import { ledgerLines, ledgerOpening, loadBooks, type Books, type Entry, type LedgerLine, type Range } from './balance.ts';
import { unlinkedTransfers } from './transfers.ts';

/** What the routes of accounts, bookings and cut-offs share (lane L2). */

export const invalid = (field: string, message: string) => new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field, message }] });

/** ob_is_locked of migration 1001 for a row already read: only for display, the database decides. */
export const isLocked = (g: Pick<Guardianship, 'locked_through' | 'correcting_from' | 'correcting_to'>, day: string) =>
  g.locked_through !== null && day <= g.locked_through && !(g.correcting_from !== null && g.correcting_to !== null && day >= g.correcting_from && day <= g.correcting_to);

const END_OF_TIME = '9999-12-31';
/** All periods in order, and the days after the last cut-off. */
export async function periodRanges(tx: Db, g: Pick<Guardianship, 'id' | 'books_from'>): Promise<Range[]> {
  const rows = await tx.selectFrom('reporting_period_range').select(['starts_on', 'ends_on']).where('guardianship_id', '=', g.id).orderBy('ends_on').execute();
  const last = rows.at(-1)?.ends_on;
  return [...rows.map((r) => ({ from: r.starts_on, to: r.ends_on })), { from: last ? addDays(last, 1) : (g.books_from ?? '0001-01-01'), to: END_OF_TIME }];
}

/** Bookings as the API sends them: running balance, share and receipt number come from the confirmed bookings of the whole guardianship. */
export async function entryViews(tx: Db, g: Guardianship, rows: Entry[], loaded?: Books): Promise<EntryDto[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const books = loaded ?? (await loadBooks(tx, g.id));
  const ranges = await periodRanges(tx, g);
  const lines = new Map<string, LedgerLine>();
  for (const accountId of new Set(rows.map((r) => r.account_id))) for (const range of ranges) for (const l of ledgerLines(books, accountId, range)) lines.set(l.entry.id, l);
  const own = new Set(books.accounts.filter((a) => a.share_num === a.share_den).map((a) => a.id));

  const transfers = await tx.selectFrom('transfer as t').innerJoin('ledger_entry as o', 'o.id', 't.out_entry_id').innerJoin('ledger_entry as i', 'i.id', 't.in_entry_id')
    .select(['t.id', 't.date_note', 'o.id as oId', 'o.account_id as oAccount', 'o.booked_on as oDay', 'i.id as iId', 'i.account_id as iAccount', 'i.booked_on as iDay'])
    .where('t.guardianship_id', '=', g.id).execute();
  const transferOf = new Map<string, EntryDto['transfer']>(transfers.flatMap((t) => [
    [t.oId, { id: t.id, otherEntryId: t.iId, otherAccountId: t.iAccount, otherBookedOn: t.iDay, dateNote: t.date_note }],
    [t.iId, { id: t.id, otherEntryId: t.oId, otherAccountId: t.oAccount, otherBookedOn: t.oDay, dateNote: t.date_note }],
  ]));
  const receipts = new Map((await tx.selectFrom('entry_receipt').select((eb) => ['entry_id', eb.fn.countAll<number>().as('n')]).where('entry_id', 'in', ids).groupBy('entry_id').execute()).map((r) => [r.entry_id, Number(r.n)]));
  const replaced = new Map((await tx.selectFrom('ledger_entry').select(['id', 'replaces_id']).where('replaces_id', 'in', ids).execute()).map((r) => [r.replaces_id, r.id]));
  const authors = [...new Set(rows.flatMap((r) => r.created_by ?? []))];
  const names = new Map(authors.length ? (await tx.selectFrom('app_user').select(['id', 'name']).where('id', 'in', authors).execute()).map((u) => [u.id, u.name]) : []);

  // A proposal names the agent, not only the person whose token it used.
  const proposals = rows.filter((r) => r.via_agent).map((r) => r.id);
  const agents = new Map(proposals.length ? (await tx.selectFrom('audit_event').select(['entity_id', 'actor_label']).where('organization_id', '=', g.organization_id).where('entity_type', '=', 'ledger_entry').where('action', '=', 'entry.created').where('entity_id', 'in', proposals).execute()).map((a) => [a.entity_id, a.actor_label.replace(/^API: /, '')]) : []);

  return rows.map((r) => {
    const line = lines.get(r.id);
    return {
      id: r.id, version: versionOf(r.updated_at), accountId: r.account_id, bookedOn: r.booked_on, valueOn: r.value_on, amountCents: r.amount_cents,
      shareCents: own.has(r.account_id) ? r.amount_cents : (line?.shareCents ?? null),
      balanceAfterCents: line?.balanceAfterCents ?? null, receiptNumber: line?.number ?? null,
      counterparty: r.counterparty, counterpartyIban: r.counterparty_iban, purpose: r.purpose, explanation: r.explanation, category: r.category as Category | null,
      status: r.status, source: r.source, viaAgent: r.via_agent, createdBy: agents.get(r.id) ?? (r.created_by ? (names.get(r.created_by) ?? null) : null),
      receiptMode: r.receipt_mode, noReceiptReason: r.no_receipt_reason, receiptCount: receipts.get(r.id) ?? 0, selfWithdrawn: r.self_withdrawn,
      transfer: transferOf.get(r.id) ?? null, replacesId: r.replaces_id, replacedById: replaced.get(r.id) ?? null, voidReason: r.void_reason,
      locked: isLocked(g, r.booked_on),
    };
  });
}

/**
 * What a person can still settle, by kind: confirmed bookings on open days without a receipt, without a word on what
 * they were for, or that look like a transfer without its other half. Nothing here blocks a paper by itself.
 */
export async function entryGaps(tx: Db, g: Guardianship, books: Books) {
  const linked = new Set(books.transfers.flatMap((t) => [t.out_entry_id, t.in_entry_id]));
  const proven = new Set((await tx.selectFrom('entry_receipt').select('entry_id').distinct().where('guardianship_id', '=', g.id).execute()).map((r) => r.entry_id));
  const { pairs, singles } = unlinkedTransfers(books);
  const halves = new Set([...pairs.flatMap((p) => [p.outId, p.inId]), ...singles]);
  const open = books.entries.filter((e) => !isLocked(g, e.booked_on));
  const single = open.filter((e) => !linked.has(e.id));
  return {
    receipt: g.receipts_waived_on ? [] : single.filter((e) => e.receipt_mode === 'open' && !proven.has(e.id)).map((e) => e.id),
    purpose: single.filter(lacksPurpose).map((e) => e.id),
    transfer: open.filter((e) => halves.has(e.id)).map((e) => e.id),
  };
}

/** Locks the accounts a change touches, always in the same order. */
export async function lockAccounts(tx: Db, ids: string[]) {
  await tx.selectFrom('money_account').select('id').where('id', 'in', ids).orderBy('id').forUpdate().execute();
}

/**
 * A cash box holds at least nothing at the end of every day. Call it after the change, in its transaction, with the
 * accounts locked (lockAccounts); accounts that are no cash box pass, and an unknown opening cannot be checked.
 */
export async function requireCash(tx: Db, guardianshipId: string, accountIds: string[]) {
  const books = await loadBooks(tx, guardianshipId);
  for (const a of books.accounts.filter((x) => x.kind === 'cash' && accountIds.includes(x.id))) {
    let running = ledgerOpening(books, a);
    if (running === null) continue;
    const entries = books.entries.filter((e) => e.account_id === a.id);
    entries.forEach((e, i) => {
      running! += e.amount_cents;
      if (running! >= 0 || entries[i + 1]?.booked_on === e.booked_on) return;
      const missingCents = -running!;
      const euro = (missingCents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 });
      throw new Problem(409, 'cash-below-zero', 'So viel Geld war nicht in der Barkasse.', `Am ${formatDate(e.booked_on)} würden ${euro} € fehlen. Trag zuerst die Abhebung nach, mit der das Geld in die Kasse kam.`, { accountId: a.id, day: e.booked_on, missingCents });
    });
  }
}
