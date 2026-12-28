import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ReceiptMode } from '../../../../shared/betreuung/common.ts';
import type { EntryDetail } from '../../../../shared/betreuung/entries.ts';
import type { Receipt } from '../../../../shared/betreuung/receipts.ts';
import { Field } from '../../../components/Field.tsx';
import { api, type ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useMe } from '../../../lib/session.tsx';
import { useText } from '../../../lang/index.ts';
import { Failure, mayWrite, Pick, PickFile, receiptUrl, relink, textIn, useAct, useReceiptUpload } from './parts.tsx';

const MODES: ReceiptMode[] = ['open', 'statement', 'none'];

/** Receipts of one booking inside the booking sheet (L2): link, upload, or the reason why there is none. */
export function EntryReceipts({ guardianshipId, entryId }: { guardianshipId: string; entryId: string }) {
  const tx = useText();
  const fmt = useFormat();
  const base = `/guardianships/${guardianshipId}`;
  const entry = useQuery<EntryDetail, ApiError>({ queryKey: ['evidence-entry', guardianshipId, entryId], queryFn: () => api(`${base}/entries/${entryId}`) });
  const receipts = useQuery<Receipt[], ApiError>({ queryKey: ['receipts', guardianshipId], queryFn: () => api(`${base}/receipts`) });
  const upload = useReceiptUpload(guardianshipId);
  const { busy, error, act } = useAct();
  const [picked, setPicked] = useState<ReceiptMode>();
  const me = useMe();
  if (entry.error || receipts.error) return <Failure error={entry.error ?? receipts.error} />;
  if (!entry.data || !receipts.data) return <div className="skeleton" style={{ height: 96 }} aria-busy="true" />;
  const e = entry.data;
  const own = receipts.data.filter((r) => r.entries.some((x) => x.id === entryId));
  // A receipt without a booking, or one for the whole year; the same amount first.
  const others = receipts.data.filter((r) => !own.includes(r) && (r.wholeYear || !r.entries.length)).sort((a, b) => Number(b.amountCents === Math.abs(e.amountCents)) - Number(a.amountCents === Math.abs(e.amountCents)));
  const write = mayWrite(me.data, 'ledger') && !e.locked && e.status !== 'voided';
  const mode = picked ?? e.receiptMode;

  return (
    <div className="ev-form">
      {e.receiptNumber !== null && own.length > 0 && <p>{tx(e.locked ? 'evidence.number.fixed' : 'evidence.number.provisional', { number: e.receiptNumber })}</p>}
      <Failure error={upload.error ?? error} shown={['reason']} />
      {own.length > 0 && (
        <ul className="rows ev-rows compact">
          {own.map((r) => (
            <li key={r.id}>
              <span className="what"><a className="open" href={receiptUrl(guardianshipId, r.id)} target="_blank" rel="noreferrer">{r.label}</a>{r.wholeYear && <small>{tx('evidence.wholeYear')}</small>}</span>
              {write && <button type="button" className="btn" disabled={busy} aria-label={tx('evidence.unlinkNamed', { label: r.label })} onClick={() => void act(() => relink(guardianshipId, entryId, (ids) => ids.filter((id) => id !== r.id)))}>{tx('evidence.unlink')}</button>}
            </li>
          ))}
        </ul>
      )}
      {!write && !own.length && <p>{tx(`evidence.mode.${e.receiptMode}`)}{e.noReceiptReason && `: ${e.noReceiptReason}`}</p>}
      {write && (
        <>
          <div className="acts">
            <PickFile camera busy={upload.busy} label={tx('evidence.photo')} onFile={(f) => void upload.send(f, { entryId, photo: true })} />
            <PickFile busy={upload.busy} label={tx('evidence.file')} onFile={(f) => void upload.send(f, { entryId })} />
          </div>
          {others.length > 0 && (
            <Pick label={tx('evidence.existing')} value="" disabled={busy} onChange={(ev) => { const id = ev.target.value; void act(() => relink(guardianshipId, entryId, (ids) => [...ids, id])); }}>
              <option value="" disabled>{tx('evidence.choose')}</option>
              {others.map((r) => <option key={r.id} value={r.id}>{[r.label, r.datedOn && fmt.day(r.datedOn), r.amountCents !== null && fmt.money(r.amountCents)].filter(Boolean).join(', ')}</option>)}
            </Pick>
          )}
          {!own.length && (
            <form className="ev-form" noValidate onSubmit={(ev) => {
              ev.preventDefault();
              const f = new FormData(ev.currentTarget);
              void act(() => api(`${base}/entries/${entryId}`, { method: 'PATCH', ifMatch: e.version, body: { receiptMode: mode, noReceiptReason: mode === 'none' ? textIn(f, 'reason', 3) : null } }), () => setPicked(undefined));
            }}>
              <fieldset className="choice">
                <legend>{tx('evidence.mode.title')}</legend>
                {MODES.map((m) => <label key={m}><input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setPicked(m)} /><span className="o">{tx(`evidence.mode.${m}`)}</span>{m !== 'open' && <span className="d">{tx(`evidence.mode.${m}.hint`)}</span>}</label>)}
              </fieldset>
              {mode === 'none' && <Field label={tx('evidence.reason')} name="reason" maxLength={300} defaultValue={e.noReceiptReason ?? ''} hint={tx('evidence.reason.hint')} error={error?.fieldError('reason') ?? error?.fieldError('noReceiptReason')} />}
              {picked !== undefined && <div className="acts"><button className="btn" disabled={busy}>{tx('shell.save')}</button></div>}
            </form>
          )}
        </>
      )}
    </div>
  );
}
