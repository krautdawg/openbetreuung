import type { Selectable } from 'kysely';
import type { FilingTable } from '../../db.ts';
import { assetStart, type Books, type Figures, periodFigures, type Sums } from '../balance.ts';

export type FilingRow = Selectable<FilingTable>;
type Paper = Pick<FilingRow, 'kind' | 'covers_from' | 'covers_to'>;

/** An inventory of something acquired or found later (§ 1835 (1) S. 3 BGB), not the opening of the books. */
export const isSupplement = (books: Pick<Books, 'booksFrom'>, p: Paper) => p.kind === 'inventory' && p.covers_to !== books.booksFrom;

const only = (closingCents: number | null): Sums => ({ openingCents: null, addedCents: null, incomeCents: null, expensesCents: null, revaluedCents: null, removedCents: null, closingCents });

/** A list for one day: every item keeps a single value, printed as its closing. */
function stock(f: Figures, keep: (id: string) => boolean, pick: keyof Sums): Figures {
  const list = (items: Figures['accounts']) => items.filter((i) => keep(i.id)).map((i) => ({ ...i, full: only(i.full[pick]), share: only(i.share[pick]) }));
  const [accounts, assets] = [list(f.accounts), list(f.assets)];
  const counted = [...accounts, ...assets].filter((i) => i.counted).map((i) => i.share.closingCents);
  return { ...f, accounts, assets, totals: only(counted.includes(null) ? null : counted.reduce<number>((n, c) => n + c!, 0)), ownTransfers: { incomeCents: null, expensesCents: null }, transferShareDifferenceCents: null, inTransit: [] };
}

/** The figures of a paper for its own days, or null for a report without figures. */
export function figuresOf(books: Books, p: Paper): Figures | null {
  switch (p.kind) {
    case 'account':
    case 'final_account':
      return periodFigures(books, { from: p.covers_from, to: p.covers_to });
    case 'overview': {
      const gone = new Set([...books.accounts.filter((a) => a.closed_on !== null && a.closed_on <= p.covers_to), ...books.assets.filter((a) => a.held_until !== null && a.held_until <= p.covers_to)].map((x) => x.id));
      return stock(periodFigures(books, { from: p.covers_to, to: p.covers_to }), (id) => !gone.has(id), 'closingCents');
    }
    case 'inventory': {
      // What stood there before the first booking of the day: the opening of the books, or what came in on that day.
      const here = new Set([...books.accounts.filter((a) => a.tracked_from === p.covers_to), ...books.assets.filter((a) => assetStart(a) === p.covers_to)].map((x) => x.id));
      return stock(periodFigures(books, { from: p.covers_to, to: p.covers_to }), (id) => here.has(id), isSupplement(books, p) ? 'addedCents' : 'openingCents');
    }
    default:
      return null;
  }
}
