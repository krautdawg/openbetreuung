import { audit } from '../audit.ts';
import type { Db } from '../db.ts';
import { addDays, addMonthsKeepDay } from '../../shared/dates.ts';
import { orgToday } from '../tenant.ts';

/** The last day of the twelve months that begin on `from`. */
export const yearEnd = (from: string) => addDays(addMonthsKeepDay(from, 12), -1);

/**
 * An active guardianship always has a cut-off on or after today: one year after the last, or after the first day of the
 * books, as a suggestion. Called on activation and every hour. Returns the days added.
 */
export async function ensureNextCutoff(tx: Db, guardianshipId: string, today: string): Promise<string[]> {
  const g = await tx.selectFrom('guardianship').select(['organization_id', 'status', 'books_from']).where('id', '=', guardianshipId).forUpdate().executeTakeFirst();
  if (g?.status !== 'active' || !g.books_from) return [];
  const last = await tx.selectFrom('reporting_period').select('ends_on').where('guardianship_id', '=', guardianshipId).orderBy('ends_on', 'desc').limit(1).executeTakeFirst();
  const added: string[] = [];
  let end = last?.ends_on;
  while (!end || end < today) {
    end = yearEnd(end ? addDays(end, 1) : g.books_from);
    const p = await tx.insertInto('reporting_period').values({ organization_id: g.organization_id, guardianship_id: guardianshipId, ends_on: end, set_by: 'suggestion' }).returning('id').executeTakeFirstOrThrow();
    await audit(tx, g.organization_id, null, { action: 'period.created', entityType: 'reporting_period', entityId: p.id, guardianshipId, diff: { endsOn: [null, end], setBy: [null, 'suggestion'] } });
    added.push(end);
  }
  return added;
}

/** Hourly housekeeping: every active guardianship whose last cut-off is over, each in its own transaction. */
export async function ensureCutoffs(db: Db) {
  const due = await db.selectFrom('guardianship').select(['id', 'organization_id']).where('status', '=', 'active').execute();
  for (const g of due) {
    const today = await orgToday(db, g.organization_id);
    await db.transaction().execute((tx) => ensureNextCutoff(tx, g.id, today));
  }
}
