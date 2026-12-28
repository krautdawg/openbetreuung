import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import type { Me } from '../../../../shared/auth.ts';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { Entry } from '../../../../shared/betreuung/entries.ts';
import type { Period } from '../../../../shared/betreuung/periods.ts';
import { ApiError, api } from '../../../lib/api.ts';
import { useText, type Tx } from '../../../lang/index.ts';

export const mayWrite = (me: Me) => me.permissions.ledger === 'write';
export const useAccounts = (id: string) => useQuery({ queryKey: ['ledger', id, 'accounts'], queryFn: () => api<Account[]>(`/guardianships/${id}/accounts`) });
export const usePeriods = (id: string) => useQuery({ queryKey: ['ledger', id, 'periods'], queryFn: () => api<Period[]>(`/guardianships/${id}/periods`) });

/** All bookings for a filter: a year of one person is a few hundred rows, so the pages are fetched one after another. */
export const useEntries = (id: string, filter: string, enabled = true) => useQuery({
  queryKey: ['ledger', id, 'entries', filter],
  enabled,
  queryFn: async () => {
    const items: Entry[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const page: { items: Entry[]; nextCursor: string | null } = await api(`/guardianships/${id}/entries?${filter}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      items.push(...page.items);
      cursor = page.nextCursor;
    }
    return items;
  },
});

/** One booking changes balances, periods, papers, deadlines and the counts of the rail: everything on screen is read again. */
export function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

/** Whether the server refused with this code: `refused(e, 'cash-below-zero')`. */
export const refused = (e: unknown, type: string) => e instanceof ApiError && e.problem.type.endsWith(`/${type}`);

/** What went wrong and what to do, in the server's words. */
export function Failed({ error }: { error: unknown }) {
  const tx = useText();
  if (!error) return null;
  const p = error instanceof ApiError ? error.problem : null;
  return (
    <div className="alert alert-error failed" role="alert">
      <TriangleAlert size={20} aria-hidden />
      <div><b>{p?.title ?? tx('ledger.failed')}</b>{p?.detail && <p>{p.detail}</p>}{p?.errors?.map((e) => <p key={e.field}>{e.message}</p>)}</div>
    </div>
  );
}

/** Who and what of a booking in two lines; the explanation of the person counts more than the words of the bank. */
export function wordsOf(e: Entry, tx: Tx) {
  const what = e.explanation ?? e.purpose;
  const title = e.counterparty ?? what ?? (e.category ? tx(`bt.category.${e.category}`) : tx('ledger.noWords'));
  return { title, more: e.counterparty ? what : e.explanation ? e.purpose : null };
}
