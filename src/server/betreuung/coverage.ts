import type { AccountCoverage } from '../../shared/betreuung/figures.ts';
import { addDays, maxDate, minDate } from '../../shared/dates.ts';
import type { Books, Range } from './balance.ts';

/**
 * Days of the range no bank statement covers, one item per account with a bank (design.md §3.7): the union of the bank's
 * PDFs against the days the account counts. Cash, the pocket money account of a care home and an account the person
 * manages alone have no statements to file, so they are not in the list.
 */
export function coverageOf(books: Books, range: Range): AccountCoverage[] {
  return books.accounts
    .filter((a) => a.kind !== 'cash' && a.kind !== 'care_home' && !a.self_managed && a.tracked_from <= range.to && (a.closed_on === null || a.closed_on >= range.from))
    .map((a) => {
      const end = a.closed_on === null ? range.to : minDate(a.closed_on, range.to);
      let next = maxDate(a.tracked_from, range.from);
      const missing: Range[] = [];
      const pdfs = books.statements.filter((s) => s.account_id === a.id && s.source === 'statement').map((s) => ({ from: s.covers_from!, to: s.covers_to }));
      for (const s of pdfs.sort((x, y) => (x.from < y.from ? -1 : 1))) {
        if (next > end) break;
        if (s.to < next) continue;
        if (s.from > next) missing.push({ from: next, to: minDate(addDays(s.from, -1), end) });
        next = addDays(s.to, 1);
      }
      if (next <= end) missing.push({ from: next, to: end });
      return { accountId: a.id, complete: missing.length === 0, missing };
    });
}
