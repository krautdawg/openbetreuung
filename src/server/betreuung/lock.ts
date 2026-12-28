import { sql } from 'kysely';
import type { Db } from '../db.ts';
import { MONEY_FILINGS, paperTotals, type BalanceScope, type FilingKind, type FilingStatus } from '../../shared/betreuung/common.ts';
import type { Figures } from '../../shared/betreuung/figures.ts';
import { addDays } from '../../shared/dates.ts';
import { periodLocked } from './refusals.ts';

/**
 * The chain of papers (design.md, "Rules the database does not hold"). The locks themselves live in the database: the
 * trigger filing_locks (migration 1003) derives them from the papers, and no route writes them.
 */
export interface ChainLink {
  filingId: string;
  kind: FilingKind;
  coversFrom: string;
  coversTo: string;
  version: number;
  status: FilingStatus;
  /** As printed; null for a paper without an opening (Vermögensübersicht). */
  openingCents: number | null;
  closingCents: number | null;
  /** The printed opening no longer equals the closing of the paper before: this one needs its own correction, the oldest first. */
  outdated: boolean;
}

interface Printed extends Omit<ChainLink, 'outdated'> { scope: BalanceScope | null; figures: Pick<Figures, 'accounts' | 'assets'> | null }

/** Newest finished version of the opening inventory and of every money paper, in order. It reads `totals`, `balanceScope` and `figures` of a snapshot, nothing else. */
async function printedPapers(tx: Db, guardianshipId: string) {
  const { books_from } = await tx.selectFrom('guardianship').select('books_from').where('id', '=', guardianshipId).executeTakeFirstOrThrow();
  const rows = await tx
    .selectFrom('filing')
    .distinctOn(['covers_to', 'kind'])
    .select(['id', 'kind', 'covers_from', 'covers_to', 'version', 'status', sql<unknown>`snapshot -> 'totals'`.as('totals'), sql<BalanceScope | null>`snapshot ->> 'balanceScope'`.as('scope'), sql<Printed['figures']>`snapshot -> 'figures'`.as('figures')])
    .where('guardianship_id', '=', guardianshipId)
    .where('kind', 'in', ['inventory', ...MONEY_FILINGS])
    .where('status', '<>', 'draft')
    .orderBy('covers_to')
    .orderBy('kind')
    .orderBy('version', 'desc')
    .execute();
  const all = rows.map((r): Printed => ({ filingId: r.id, kind: r.kind, coversFrom: r.covers_from, coversTo: r.covers_to, version: r.version, status: r.status, scope: r.scope, figures: r.figures, ...(paperTotals.safeParse(r.totals).data ?? { openingCents: null, closingCents: null }) }));
  // A supplement for something acquired later is an inventory too, but not the opening of the books.
  return { inventory: all.find((r) => r.kind === 'inventory' && r.coversTo === books_from), papers: all.filter((r) => r.kind !== 'inventory') };
}

/** The closing of a printed paper as a paper with this scope counts it: with or without assets and debts beside the accounts. */
function closingIn(p: Printed, scope: BalanceScope | null) {
  if (!p.figures || !p.scope || !scope || p.scope === scope) return p.closingCents;
  const items = [...p.figures.accounts.filter((i) => i.counted), ...(scope === 'all_assets' ? p.figures.assets : [])].map((i) => i.share.closingCents);
  return items.includes(null) ? null : items.reduce<number>((n, c) => n + c!, 0);
}

/** The finished paper whose closing is the opening of a paper from this day on; none when the days before stand in no paper. */
function before(from: string, { inventory, papers }: Awaited<ReturnType<typeof printedPapers>>) {
  return papers.findLast((p) => p.coversTo === addDays(from, -1)) ?? (inventory?.coversTo === from ? inventory : undefined);
}

/** What the paper before says about the day this one begins: as printed, and counted in this one's scope. */
export async function closingBefore(tx: Db, guardianshipId: string, from: string, scope: BalanceScope) {
  const p = before(from, await printedPapers(tx, guardianshipId));
  return p && { coversTo: p.coversTo, scope: p.scope, printedCents: p.closingCents, cents: closingIn(p, scope) };
}

/** Newest finished version of every money paper, in order. */
export async function paperChain(tx: Db, guardianshipId: string): Promise<ChainLink[]> {
  const all = await printedPapers(tx, guardianshipId);
  return all.papers.map(({ scope, figures: _, ...p }) => {
    const prev = before(p.coversFrom, all);
    const closing = prev ? closingIn(prev, scope) : null;
    return { ...p, outdated: p.openingCents !== null && closing !== null && p.openingCents !== closing };
  });
}

/** Refuses a change on a locked day before the trigger does, and names the paper this day stands in. */
export async function requireOpenDay(tx: Db, guardianshipId: string, day: string) {
  const { rows } = await sql<{ locked: boolean }>`select ob_is_locked(${guardianshipId}, ${day}) as locked`.execute(tx);
  if (!rows[0]!.locked) return;
  const papers = tx.selectFrom('filing').select(['id', 'kind', 'covers_to']).where('guardianship_id', '=', guardianshipId).where('kind', 'in', MONEY_FILINGS).where('status', '<>', 'draft').where('covers_to', '>=', day);
  throw periodLocked(await papers.orderBy('covers_to').orderBy('version', 'desc').executeTakeFirst());
}
