import type { Db } from '../../db.ts';
import { MONEY_FILINGS, type FilingKind } from '../../../shared/betreuung/common.ts';
import type { z } from 'zod';
import type { filingCreate } from '../../../shared/betreuung/filings.ts';
import { owedPapers } from '../../../shared/betreuung/owed.ts';
import { addDays } from '../../../shared/dates.ts';
import { notFound, Problem } from '../../http/problem.ts';
import type { Guardianship } from '../access.ts';
import { owedFacts, yearlyMoneyPapers } from './checks.ts';

const missingDay = () => new Problem(409, 'dates-missing', 'Dafür fehlt noch ein Datum in den Angaben zur Betreuung.', 'Trag den Beginn der Betreuung ein und, für die Papiere zum Schluss, den letzten Tag.');

const lastSubmitted = async (tx: Db, gid: string, kinds: readonly FilingKind[]) =>
  (await tx.selectFrom('filing').select('covers_to').where('guardianship_id', '=', gid).where('kind', 'in', kinds).where('status', '=', 'submitted').orderBy('covers_to', 'desc').executeTakeFirst())?.covers_to;

/** The days a new paper covers, and whether it is owed by the answers of the setup (design.md, "covers_from of a new paper"). */
export async function coversOf(tx: Db, g: Guardianship, input: z.infer<typeof filingCreate>): Promise<{ from: string; to: string; owed: boolean }> {
  const { kind } = input;
  const owedKeys = (on: string) => owedPapers(owedFacts(g), on).map((p) => p.key);
  const once = kind === 'inventory' || kind === 'initial_report';
  const start = kind === 'inventory' ? g.books_from : g.effective_on;
  if (once) {
    if (!start) throw missingDay();
    if (kind === 'inventory' && input.on) {
      if (input.on <= start) throw new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field: 'on', message: 'Eine Ergänzung beginnt nach dem ersten Tag des Vermögensverzeichnisses.' }] });
      return { from: input.on, to: input.on, owed: owedKeys(input.on).includes('inventory') };
    }
    return { from: start, to: start, owed: owedKeys(start).includes(kind) };
  }

  const periods = await tx.selectFrom('reporting_period_range').select(['id', 'starts_on', 'ends_on', 'set_by']).where('guardianship_id', '=', g.id).orderBy('ends_on').execute();
  /** The day after the last paper of these kinds that was handed in. */
  const since = async (kinds: readonly FilingKind[], first: string | null, to: string) => {
    const last = await lastSubmitted(tx, g.id, kinds);
    const from = last ? addDays(last, 1) : first;
    if (!from) throw missingDay();
    // The office ended inside a period that is already handed in: its cut-off stands, and the paper names the end day.
    return from > to ? { from: last!, to: last! } : { from, to };
  };
  const yearly = kind === 'annual_report' || kind === 'account' || (kind === 'overview' && !!input.periodId);
  if (yearly) {
    const p = periods.find((x) => x.id === input.periodId);
    if (!input.periodId) throw new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field: 'periodId', message: 'Bitte den Zeitraum wählen.' }] });
    if (!p) throw notFound('Zeitraum');
    const closing = p.set_by === 'end';
    if (kind === 'overview') {
      const range = await since(MONEY_FILINGS, g.books_from, p.ends_on);
      return { ...range, owed: closing ? owedKeys(p.ends_on).includes('final_overview') : yearlyMoneyPapers(g, periods).some((x) => x.kind === 'overview' && x.endsOn === p.ends_on) };
    }
    return { from: p.starts_on, to: p.ends_on, owed: !closing && owedKeys(p.ends_on).includes(kind) };
  }

  if (!g.end_on) throw missingDay();
  const owed = owedKeys(g.end_on);
  if (kind === 'final_account') return { ...(await since(MONEY_FILINGS, g.books_from, g.end_on)), owed: owed.includes('final_account') };
  if (kind === 'overview') return { ...(await since(MONEY_FILINGS, g.books_from, g.end_on)), owed: owed.includes('final_overview') };
  return { ...(await since(['annual_report'], g.effective_on, g.end_on)), owed: owed.includes(kind) };
}
