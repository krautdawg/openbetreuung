import { sql } from 'kysely';
import { addDays } from '../../shared/dates.ts';
import type { Db } from '../db.ts';
import { notFound } from '../http/problem.ts';
import { can, type Actor, type Module } from '../policy.ts';
import { orgToday } from '../tenant.ts';
import { loadBooks } from './balance.ts';
import { dutiesFor } from './duties.ts';
import { entryGaps } from './ledger.ts';

/** Deadlines this many days ahead count as work that waits. */
const SOON_DAYS = 28;

/**
 * Waiting work of one guardianship for `GET /overview/counts`: the numbers in the navigation. null = no guardianship
 * asked for, or no right to read the module (a missing second factor closes these modules too).
 */
export async function caseCounts(db: Db, actor: Actor, id: string | undefined) {
  const none = { dueSoon: null, openEntries: null, proposals: null, openPapers: null };
  if (!id) return none;
  const g = await db.selectFrom('guardianship').selectAll().where('id', '=', id).where('organization_id', '=', actor.organizationId).executeTakeFirst();
  if (!g) throw notFound('Betreuung');
  const reads = (m: Module) => can(actor, m, 'read') && !(actor.mfa?.required && !actor.mfa.enrolled);
  const n = async (q: ReturnType<typeof sql<{ n: number }>>) => (await q.execute(db)).rows[0]!.n;
  const soon = addDays(await orgToday(db, actor.organizationId), SOON_DAYS);
  const [cases, ledger, filings] = [reads('guardianships'), reads('ledger'), reads('filings')];
  const [duties, openEntries, entries, contacts, openPapers] = await Promise.all([
    cases ? dutiesFor(db, id, await orgToday(db, actor.organizationId)) : null,
    ledger ? loadBooks(db, id).then(async (books) => { const gaps = await entryGaps(db, g, books); return new Set([...gaps.receipt, ...gaps.purpose, ...gaps.transfer]).size; }) : null,
    ledger ? n(sql`select count(*)::int as n from ledger_entry where guardianship_id = ${id} and status = 'proposed'`) : null,
    cases ? n(sql`select count(*)::int as n from contact_note where guardianship_id = ${id} and status = 'proposed'`) : null,
    filings ? n(sql`select count(*)::int as n from filing where guardianship_id = ${id} and status <> 'submitted'`) : null,
  ]);
  return {
    dueSoon: duties && duties.filter((d) => d.doneOn === null && d.notNeededReason === null && d.dueOn <= soon).length,
    openEntries,
    proposals: entries === null && contacts === null ? null : (entries ?? 0) + (contacts ?? 0),
    openPapers,
  };
}
