import { useRef, useState, type FormEvent } from 'react';
import { categoriesFor, type Category } from '../../../../shared/betreuung/categories.ts';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { Entry } from '../../../../shared/betreuung/entries.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { ApiError, api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { text, useText } from '../../../lang/index.ts';
import { Failed, refused, useRefresh } from './data.tsx';

export type Mode = 'income' | 'expense' | 'transfer';
interface Draft { mode: Mode; accountId: string; toId: string; bookedOn: string; cents: number | null; counterparty: string; purpose: string; category: Category | ''; selfWithdrawn: boolean }

/** Accounts whose bookings are kept here on that day. */
const open = (accounts: Account[], day: string) => accounts.filter((a) => a.ledgerFrom !== null && (!day || (day >= a.ledgerFrom && (!a.closedOn || day <= a.closedOn))));

/** Enter a booking; with `entry`, change a proposal or replace a confirmed booking by a corrected one. */
export function EntryForm({ guardianshipId, accounts, accountId, entry, onClose }: { guardianshipId: string; accounts: Account[]; accountId: string; entry?: Entry; onClose: (saved: string | null) => void }) {
  const tx = useText();
  const f = useFormat();
  const refresh = useRefresh();
  const correcting = entry?.status === 'confirmed';
  const [d, setD] = useState<Draft>(entry
    ? { mode: entry.amountCents > 0 ? 'income' : 'expense', accountId: entry.accountId, toId: '', bookedOn: entry.bookedOn, cents: Math.abs(entry.amountCents), counterparty: entry.counterparty ?? '', purpose: entry.purpose ?? '', category: entry.category ?? '', selfWithdrawn: entry.selfWithdrawn }
    : { mode: 'expense', accountId, toId: '', bookedOn: todayLocal(), cents: null, counterparty: '', purpose: '', category: '', selfWithdrawn: false });
  /** The expense that waits while the missing withdrawal is entered. */
  const [waiting, setWaiting] = useState<Draft | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  /** First half of a transfer already booked: a second try adds only the other half. */
  const half = useRef<string | null>(null);
  const [round, setRound] = useState(0);
  const set = (change: Partial<Draft>) => { setD({ ...d, ...change }); setNote(''); };
  const path = `/guardianships/${guardianshipId}`;
  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? '';
  const choices = open(accounts, d.bookedOn);
  const cash = accounts.find((a) => a.id === d.accountId)?.kind === 'cash';
  const fieldError = (name: string) => (error instanceof ApiError ? error.fieldError(name) : undefined);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const amountCents = d.cents === null ? 0 : d.mode === 'income' ? d.cents : -d.cents;
      const booking = { bookedOn: d.bookedOn, amountCents, counterparty: d.counterparty || null, purpose: d.purpose || null, category: d.category || null, selfWithdrawn: d.mode === 'expense' && !cash && d.selfWithdrawn };
      let saved: string;
      if (entry) {
        saved = correcting
          ? (await api<Entry>(`${path}/entries/${entry.id}/correct`, { method: 'POST', body: { ...booking, reason } })).id
          : (await api<Entry>(`${path}/entries/${entry.id}`, { method: 'PATCH', ifMatch: entry.version, body: booking })).id;
      } else if (d.mode === 'transfer') {
        // The words go into German papers, whatever language the page shows.
        half.current ??= (await api<Entry>(`${path}/entries`, { method: 'POST', body: { accountId: d.accountId, bookedOn: d.bookedOn, amountCents, category: 'transfer', purpose: text('de', 'ledger.transfer.words', { account: label(d.toId) }) } })).id;
        await api(`${path}/transfers`, { method: 'POST', body: { entryId: half.current, otherAccountId: d.toId } });
        saved = half.current;
        half.current = null;
      } else {
        saved = (await api<Entry>(`${path}/entries`, { method: 'POST', body: { ...booking, accountId: d.accountId } })).id;
      }
      await refresh();
      if (waiting) {
        setD(waiting);
        setWaiting(null);
        setNote(tx('ledger.form.withdrawalDone'));
        setRound(round + 1);
      } else onClose(saved);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  /** Same form, now for the withdrawal that brought the money into the cash box. */
  function addWithdrawal() {
    const { missingCents, accountId: box, day } = (error as ApiError).problem as unknown as { missingCents: number; accountId: string; day: string };
    const from = open(accounts, day).find((a) => a.kind === 'current') ?? open(accounts, day).find((a) => a.id !== box);
    setWaiting(d);
    setD({ mode: 'transfer', accountId: from?.id ?? '', toId: box, bookedOn: day, cents: missingCents, counterparty: '', purpose: '', category: '', selfWithdrawn: false });
    setError(null);
    setRound(round + 1);
  }

  const title = tx(waiting ? 'ledger.form.withdrawal' : correcting ? 'ledger.form.correct' : entry ? 'ledger.form.change' : 'ledger.form.new');
  const account = (key: 'accountId' | 'toId', caption: string) => (
    <label className="field"><span className="label">{caption}</span>
      <select className="select" required disabled={!!half.current} value={d[key]} onChange={(e) => set({ [key]: e.target.value })}>
        <option value="" disabled>{tx('ledger.form.choose')}</option>
        {choices.filter((a) => key === 'accountId' || a.id !== d.accountId).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
      </select>
    </label>
  );
  return (
    <Sheet title={title} open onClose={() => onClose(null)}>
      <form className="form" key={round} onSubmit={submit}>
        {note && <p className="alert alert-ok" role="status">{note}</p>}
        {waiting && <p className="quiet">{tx('ledger.form.withdrawalNote', { amount: f.money(waiting.cents ?? 0) })}</p>}
        <Failed error={error} />
        {refused(error, 'cash-below-zero') && !entry && d.mode !== 'transfer' && <button type="button" className="btn btn-primary" onClick={addWithdrawal}>{tx('ledger.form.withdrawal')}</button>}
        {!waiting && (
          <div className="segmented modes" role="group" aria-label={tx('ledger.form.mode')}>
            {(['expense', 'income', ...(entry || accounts.filter((a) => a.ledgerFrom).length < 2 ? [] : ['transfer'])] as Mode[]).map((m) => <button key={m} type="button" aria-pressed={d.mode === m} disabled={!!half.current} onClick={() => set({ mode: m, category: '' })}>{tx(`ledger.form.${m}`)}</button>)}
          </div>
        )}
        {entry ? <p className="quiet">{tx('ledger.form.on', { account: label(entry.accountId) })}</p> : d.mode === 'transfer' ? <>{account('accountId', tx('ledger.form.from'))}{account('toId', tx('ledger.form.to'))}</> : account('accountId', tx('ledger.form.account'))}
        <div className="form-row">
          <Field label={tx('ledger.form.day')} type="date" required value={d.bookedOn} disabled={!!half.current} onChange={(e) => set({ bookedOn: e.target.value })} error={fieldError('bookedOn')} />
          <MoneyField label={tx('ledger.form.amount')} name="amount" defaultCents={d.cents ?? undefined} onCents={(cents) => set({ cents })} error={fieldError('amountCents')} />
        </div>
        {d.mode !== 'transfer' && (
          <>
            <Field label={tx(d.mode === 'income' ? 'ledger.form.payer' : 'ledger.form.payee')} maxLength={300} value={d.counterparty} onChange={(e) => set({ counterparty: e.target.value })} />
            <Field label={tx('ledger.form.purpose')} maxLength={500} value={d.purpose} onChange={(e) => set({ purpose: e.target.value })} hint={tx('ledger.form.purposeHint')} />
            <CategorySelect amountCents={d.mode === 'income' ? 1 : -1} value={d.category} onChange={(category) => set({ category })} />
            {d.mode === 'expense' && !cash && <label className="check"><input type="checkbox" checked={d.selfWithdrawn} onChange={(e) => set({ selfWithdrawn: e.target.checked })} />{tx('ledger.form.selfWithdrawn')}</label>}
          </>
        )}
        {correcting && <Field label={tx('ledger.form.reason')} required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} hint={tx('ledger.form.reasonHint')} error={fieldError('reason')} />}
        <div className="actions-row">
          <button className="btn btn-primary" disabled={busy} aria-busy={busy}>{tx(entry ? 'shell.save' : 'ledger.form.enter')}</button>
          <button type="button" className="btn btn-ghost" onClick={() => { if (waiting) { setD(waiting); setWaiting(null); setError(null); setRound(round + 1); } else onClose(null); }}>{tx('shell.cancel')}</button>
        </div>
      </form>
    </Sheet>
  );
}

/** Categories that fit the sign first, the rest behind them: a refund may lie on the other side. */
export function CategorySelect({ amountCents, value, onChange, disabled }: { amountCents: number; value: Category | ''; onChange: (c: Category | '') => void; disabled?: boolean }) {
  const tx = useText();
  const options = (sign: number) => categoriesFor(sign).map((c) => <option key={c} value={c}>{tx(`bt.category.${c}`)}</option>);
  return (
    <label className="field"><span className="label">{tx('ledger.category')}</span>
      <select className="select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Category | '')}>
        <option value="">{tx('ledger.category.none')}</option>
        {options(amountCents)}
        {value === 'transfer' && <option value="transfer">{tx('bt.category.transfer')}</option>}
        <optgroup label={tx(amountCents > 0 ? 'ledger.form.expense' : 'ledger.form.income')}>{options(-amountCents)}</optgroup>
      </select>
    </label>
  );
}
