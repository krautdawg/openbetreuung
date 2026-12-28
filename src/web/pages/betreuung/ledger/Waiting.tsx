import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { ENTRY_GAPS, Entry, transferSuggestions } from '../../../../shared/betreuung/entries.ts';
import type { z } from 'zod';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useText } from '../../../lang/index.ts';
import { State } from '../shared/figures.tsx';
import { Failed, useEntries, useRefresh, wordsOf } from './data.tsx';

export type WaitingKind = 'proposed' | (typeof ENTRY_GAPS)[number];
export const WAITING: WaitingKind[] = ['proposed', 'transfer', 'purpose', 'receipt'];
export const filterOf = (kind: WaitingKind) => (kind === 'proposed' ? 'status=proposed' : `open=${kind}`);

/** One kind of open question over all accounts, each settled where it stands. */
export function Waiting({ guardianshipId, kind, accounts, write, onOpen }: { guardianshipId: string; kind: WaitingKind; accounts: Account[]; write: boolean; onOpen: (id: string) => void }) {
  const tx = useText();
  const refresh = useRefresh();
  const entries = useEntries(guardianshipId, filterOf(kind));
  const pairs = useQuery({ queryKey: ['ledger', guardianshipId, 'suggestions'], queryFn: () => api<z.infer<typeof transferSuggestions>>(`/guardianships/${guardianshipId}/transfers/suggestions`), enabled: kind === 'transfer' });
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const path = `/guardianships/${guardianshipId}`;
  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? '';

  async function run(work: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await refresh();
      setDone(message);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const confirm = (ids: string[]) => run(() => api(`${path}/entries/confirm`, { method: 'POST', body: { ids } }), tx('ledger.confirmed'));
  const items = entries.data ?? [];
  const list = kind === 'transfer' ? pairs : entries;
  const empty = list.isSuccess && (kind === 'transfer' ? !pairs.data!.pairs.length && !pairs.data!.singles.length : !items.length);

  return (
    <section aria-labelledby="waiting" className="open-list">
      <div className="split head">
        <div><h2 id="waiting">{tx(`ledger.waiting.${kind}`)}</h2><p className="quiet">{tx(`ledger.waiting.${kind}.why`)}</p></div>
        {kind === 'proposed' && write && items.length > 1 && <button className="btn btn-primary" disabled={busy} onClick={() => void confirm(items.map((e) => e.id))}>{tx('ledger.confirmAll', { count: items.length })}</button>}
      </div>
      <Failed error={error ?? list.error} />
      <p role="status" className={done ? 'alert alert-ok' : 'sr-only'}>{done}</p>
      {list.isPending && <div className="skeleton" />}
      {empty && <State tone="ok">{tx('ledger.waiting.none')}</State>}
      {!empty && (
        <ul className="asks">
          {kind === 'proposed' && items.map((e) => <Line key={e.id} e={e} account={label(e.accountId)} onOpen={onOpen} more={e.viaAgent && e.createdBy ? tx('ledger.proposedBy', { name: e.createdBy }) : undefined}>{write && <button className="btn" disabled={busy} onClick={() => void confirm([e.id])}>{tx('ledger.confirm')}</button>}</Line>)}
          {kind === 'receipt' && items.map((e) => <Line key={e.id} e={e} account={label(e.accountId)} onOpen={onOpen}><button className="btn" onClick={() => onOpen(e.id)}>{tx(write ? 'ledger.receipt.add' : 'ledger.open')}</button></Line>)}
          {kind === 'purpose' && items.map((e) => <Line key={e.id} e={e} account={label(e.accountId)} onOpen={onOpen}>{write && <Explain label={tx('ledger.explanationFor', { what: wordsOf(e, tx).title })} busy={busy} onSave={(explanation) => run(() => api(`${path}/entries/${e.id}`, { method: 'PATCH', ifMatch: e.version, body: { explanation } }), tx('ledger.saved'))} />}</Line>)}
          {kind === 'transfer' && pairs.data?.pairs.map((p) => (
            <li key={p.out.id}>
              <div><Pair out={p.out} into={p.in} label={label} />{p.out.bookedOn !== p.in.bookedOn && <State tone="warn">{tx('ledger.transfer.days')}</State>}</div>
              {write && <button className="btn" disabled={busy} onClick={() => void run(() => api(`${path}/transfers`, { method: 'POST', body: { outEntryId: p.out.id, inEntryId: p.in.id } }), tx('ledger.transfer.done'))}>{tx('ledger.transfer.link')}</button>}
            </li>
          ))}
          {kind === 'transfer' && pairs.data?.singles.map((e) => <Line key={e.id} e={e} account={label(e.accountId)} onOpen={onOpen} more={tx('ledger.transfer.single')}><button className="btn" onClick={() => onOpen(e.id)}>{tx(write ? 'ledger.transfer.make' : 'ledger.open')}</button></Line>)}
        </ul>
      )}
    </section>
  );
}

function Pair({ out, into, label }: { out: Entry; into: Entry; label: (id: string) => string }) {
  const tx = useText();
  const f = useFormat();
  return <><b>{tx('ledger.transfer.pair', { amount: f.money(into.amountCents), from: label(out.accountId), to: label(into.accountId) })}</b><small>{tx('ledger.transfer.pairDays', { out: f.day(out.bookedOn), in: f.day(into.bookedOn) })}</small></>;
}

function Line({ e, account, more, onOpen, children }: { e: Entry; account: string; more?: string; onOpen: (id: string) => void; children: ReactNode }) {
  const tx = useText();
  const f = useFormat();
  const w = wordsOf(e, tx);
  return (
    <li>
      <button className="who-btn" onClick={() => onOpen(e.id)}>
        <b>{w.title} <span className="n">{f.money(e.amountCents, true)}</span></b>
        <small>{f.day(e.bookedOn)}, {account}{w.more && `, ${w.more}`}</small>
        {more && <small>{more}</small>}
      </button>
      {children}
    </li>
  );
}

function Explain({ label, busy, onSave }: { label: string; busy: boolean; onSave: (words: string) => Promise<void> }) {
  const tx = useText();
  const [words, setWords] = useState('');
  return (
    <form className="explain" onSubmit={(e) => { e.preventDefault(); void onSave(words); }}>
      <input className="input" aria-label={label} placeholder={tx('ledger.explanationExample')} required maxLength={500} value={words} onChange={(e) => setWords(e.target.value)} />
      <button className="btn" disabled={busy}>{tx('shell.save')}</button>
    </form>
  );
}
