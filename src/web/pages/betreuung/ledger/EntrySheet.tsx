import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { Category } from '../../../../shared/betreuung/categories.ts';
import type { EntryDetail } from '../../../../shared/betreuung/entries.ts';
import { Field } from '../../../components/Field.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useText, type TextKey } from '../../../lang/index.ts';
import { EntryReceipts } from '../receipts/EntryReceipts.tsx';
import { State } from '../shared/figures.tsx';
import { CategorySelect } from './EntryForm.tsx';
import { Failed, usePeriods, useRefresh, wordsOf } from './data.tsx';

/** One booking: what it was for, its receipt, its other half, its history, and what may still be done with it. */
export function EntrySheet({ guardianshipId, entryId, accounts, write, onClose, onOpen, onEdit }: { guardianshipId: string; entryId: string; accounts: Account[]; write: boolean; onClose: () => void; onOpen: (id: string) => void; onEdit: (e: EntryDetail) => void }) {
  const tx = useText();
  const entry = useQuery({ queryKey: ['ledger', guardianshipId, 'entry', entryId], queryFn: () => api<EntryDetail>(`/guardianships/${guardianshipId}/entries/${entryId}`) });
  return (
    <Sheet title={entry.data ? wordsOf(entry.data, tx).title : tx('ledger.entry')} open onClose={onClose}>
      <Failed error={entry.error} />
      {entry.data && <Body key={entry.data.id} e={entry.data} {...{ guardianshipId, accounts, write, onClose, onOpen, onEdit }} />}
    </Sheet>
  );
}

function Body({ e, guardianshipId, accounts, write, onClose, onOpen, onEdit }: Omit<Parameters<typeof EntrySheet>[0], 'entryId'> & { e: EntryDetail }) {
  const tx = useText();
  const f = useFormat();
  const refresh = useRefresh();
  const periods = usePeriods(guardianshipId);
  const [explanation, setExplanation] = useState(e.explanation ?? '');
  const [category, setCategory] = useState<Category | ''>(e.category ?? '');
  const [selfWithdrawn, setSelfWithdrawn] = useState(e.selfWithdrawn);
  const [dateNote, setDateNote] = useState(e.transfer?.dateNote ?? '');
  const [other, setOther] = useState('');
  const [reason, setReason] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const path = `/guardianships/${guardianshipId}`;
  const account = accounts.find((a) => a.id === e.accountId);
  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? '';
  const can = write && !e.locked && e.status !== 'voided';
  const cashOut = account?.kind === 'cash' && e.amountCents < 0 && e.status !== 'voided';
  const period = periods.data?.find((p) => p.startsOn <= e.bookedOn && e.bookedOn <= p.endsOn);

  async function run(work: () => Promise<unknown>, after: string | (() => void)) {
    setBusy(true);
    setError(null);
    setDone('');
    try {
      await work();
      await refresh();
      if (typeof after === 'string') setDone(after);
      else after();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  const saveNotes = (ev: FormEvent) => {
    ev.preventDefault();
    void run(() => api(`${path}/entries/${e.id}`, { method: 'PATCH', ifMatch: e.version, body: { explanation, category: category || null, selfWithdrawn } }), tx('ledger.saved'));
  };
  const [out, into] = e.amountCents < 0 ? [e.id, e.transfer?.otherEntryId] : [e.transfer?.otherEntryId, e.id];

  return (
    <div className="entry-sheet">
      <Failed error={error} />
      <p role="status" className={done ? 'alert alert-ok' : 'sr-only'}>{done}</p>
      <section className="sheet-section">
        <p className="amount">{f.money(e.amountCents, true)}</p>
        {e.status === 'proposed' && <State tone="todo">{e.createdBy && e.viaAgent ? tx('ledger.proposedBy', { name: e.createdBy }) : tx('ledger.proposed')}</State>}
        {e.status === 'voided' && <State tone="warn">{tx('ledger.voided', { reason: e.voidReason ?? '' })}</State>}
        {e.locked && <p><State tone="todo">{tx('ledger.locked')}</State> <Link to={`/b/${guardianshipId}/papiere`}>{tx('ledger.locked.link')}</Link></p>}
        <dl className="facts">
          <dt>{tx('ledger.form.day')}</dt><dd>{f.day(e.bookedOn)}</dd>
          <dt>{tx('ledger.form.account')}</dt><dd>{account?.label}{e.receiptNumber !== null && `, ${tx('ledger.number', { n: e.receiptNumber })}`}</dd>
          {e.purpose && <><dt>{tx(e.source === 'import' ? 'ledger.bankWords' : 'ledger.form.purpose')}</dt><dd className="wrap">{e.purpose}</dd></>}
          {e.shareCents !== null && e.shareCents !== e.amountCents && <><dt>{tx('ledger.share')}</dt><dd>{f.money(e.shareCents, true)}</dd></>}
          {e.balanceAfterCents !== null && <><dt>{tx('ledger.balanceAfter')}</dt><dd>{f.money(e.balanceAfterCents)}</dd></>}
        </dl>
        {e.raw && <details className="reveal"><summary>{tx('ledger.raw')}</summary><dl className="facts">{Object.entries(e.raw).filter(([, v]) => v).map(([k, v]) => <div key={k} className="pair"><dt>{k}</dt><dd className="wrap">{v}</dd></div>)}</dl></details>}
      </section>

      {can ? (
        <form className="sheet-section form" onSubmit={saveNotes}>
          <h3>{tx('ledger.purpose.title')}</h3>
          <Field label={tx('ledger.explanation')} maxLength={500} value={explanation} onChange={(ev) => setExplanation(ev.target.value)} hint={tx('ledger.explanationHint')} />
          {!e.transfer && <CategorySelect amountCents={e.amountCents} value={category} onChange={setCategory} />}
          {e.amountCents < 0 && account?.kind !== 'cash' && !e.transfer && <label className="check"><input type="checkbox" checked={selfWithdrawn} onChange={(ev) => setSelfWithdrawn(ev.target.checked)} />{tx('ledger.form.selfWithdrawn')}</label>}
          <div><button className="btn" disabled={busy}>{tx('shell.save')}</button></div>
        </form>
      ) : (e.explanation || e.category) && <section className="sheet-section"><h3>{tx('ledger.purpose.title')}</h3>{e.explanation && <p>{e.explanation}</p>}{e.category && <p>{tx(`bt.category.${e.category}`)}</p>}</section>}
      {e.selfWithdrawn && <section className="sheet-section"><a href={`/api/v1${path}/self-withdrawals.pdf?from=${period?.startsOn ?? e.bookedOn}&to=${period?.endsOn ?? e.bookedOn}`}>{tx('ledger.selfWithdrawn.pdf')}</a></section>}

      {e.transfer && (
        <section className="sheet-section form">
          <h3>{tx('bt.category.transfer')}</h3>
          <p>{tx(e.amountCents < 0 ? 'ledger.transfer.toAccount' : 'ledger.transfer.fromAccount', { account: label(e.transfer.otherAccountId), day: f.day(e.transfer.otherBookedOn) })} <button className="linklike tap" onClick={() => onOpen(e.transfer!.otherEntryId)}>{tx('ledger.transfer.other')}</button></p>
          {e.transfer.otherBookedOn !== e.bookedOn && (
            <>
              <State tone="warn">{tx('ledger.transfer.days')}</State>
              {can ? <><Field label={tx('ledger.transfer.note')} minLength={3} maxLength={300} value={dateNote} onChange={(ev) => setDateNote(ev.target.value)} hint={tx('ledger.transfer.noteHint')} /><div><button className="btn" disabled={busy || dateNote.trim().length < 3} onClick={() => void run(() => api(`${path}/transfers`, { method: 'POST', body: { outEntryId: out, inEntryId: into, dateNote } }), tx('ledger.saved'))}>{tx('shell.save')}</button></div></> : e.transfer.dateNote && <p>{e.transfer.dateNote}</p>}
            </>
          )}
          {can && <div><button className="btn btn-ghost" disabled={busy} onClick={() => void run(() => api(`${path}/transfers/${e.transfer!.id}`, { method: 'DELETE' }), tx('ledger.transfer.undone'))}>{tx('ledger.transfer.undo')}</button></div>}
        </section>
      )}
      {!e.transfer && can && e.status === 'confirmed' && accounts.some((a) => a.id !== e.accountId && a.ledgerFrom) && (
        <details className="sheet-section reveal"><summary>{tx('ledger.transfer.was')}</summary>
          <form className="form" onSubmit={(ev) => { ev.preventDefault(); void run(() => api(`${path}/transfers`, { method: 'POST', body: { entryId: e.id, otherAccountId: other } }), tx('ledger.transfer.done')); }}>
            <label className="field"><span className="label">{tx(e.amountCents < 0 ? 'ledger.form.to' : 'ledger.form.from')}</span>
              <select className="select" required value={other} onChange={(ev) => setOther(ev.target.value)}><option value="" disabled>{tx('ledger.form.choose')}</option>{accounts.filter((a) => a.id !== e.accountId && a.ledgerFrom).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
              <span className="hint">{tx('ledger.transfer.wasHint')}</span>
            </label>
            <div><button className="btn" disabled={busy}>{tx('ledger.transfer.make')}</button></div>
          </form>
        </details>
      )}

      {e.status !== 'voided' && (
        <section className="sheet-section">
          <h3>{tx('ledger.receipt')}</h3>
          {cashOut && <p><a href={`/api/v1${path}/entries/${e.id}/cash-receipt.pdf`}>{tx('ledger.receipt.pdf')}</a></p>}
          <EntryReceipts guardianshipId={guardianshipId} entryId={e.id} />
        </section>
      )}

      <section className="sheet-section">
        <h3>{tx('ledger.history')}</h3>
        {(e.replacesId || e.replacedById) && <p><button className="linklike tap" onClick={() => onOpen((e.replacesId ?? e.replacedById)!)}>{tx(e.replacesId ? 'ledger.history.before' : 'ledger.history.after')}</button></p>}
        <ul className="history">{e.history.map((h) => <li key={`${h.at}${h.action}`}>{tx(`settings.action.${h.action}` as TextKey)}<small>{f.dateTime(h.at)}, {h.actor}</small></li>)}</ul>
      </section>

      {can && (reason === null ? (
        <div className="actions-row">
          {e.status === 'proposed' && <button className="btn btn-primary" disabled={busy} onClick={() => void run(() => api(`${path}/entries/confirm`, { method: 'POST', body: { ids: [e.id] } }), onClose)}>{tx('ledger.confirm')}</button>}
          {e.source === 'manual' && <button className="btn" onClick={() => onEdit(e)}>{tx(e.status === 'proposed' ? 'ledger.change' : 'ledger.correct')}</button>}
          {e.status === 'confirmed' && <button className="btn btn-danger" onClick={() => setReason('')}>{tx('ledger.void')}</button>}
          {e.status === 'proposed' && e.source === 'manual' && <button className="btn btn-danger" disabled={busy} onClick={() => void run(() => api(`${path}/entries/${e.id}`, { method: 'DELETE' }), onClose)}>{tx('ledger.discard')}</button>}
        </div>
      ) : (
        <form className="form void" onSubmit={(ev) => { ev.preventDefault(); void run(() => api(`${path}/entries/${e.id}/void`, { method: 'POST', body: { reason } }), () => setReason(null)); }}>
          <Field label={tx('ledger.void.reason')} required minLength={3} maxLength={300} autoFocus value={reason} onChange={(ev) => setReason(ev.target.value)} hint={tx('ledger.void.hint')} />
          <div className="actions-row"><button className="btn btn-danger" disabled={busy}>{tx('ledger.void')}</button><button type="button" className="btn btn-ghost" onClick={() => setReason(null)}>{tx('shell.cancel')}</button></div>
        </form>
      ))}
    </div>
  );
}
