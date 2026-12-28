import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Entry } from '../../../../shared/betreuung/entries.ts';
import type { Receipt } from '../../../../shared/betreuung/receipts.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api, type ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useText } from '../../../lang/index.ts';
import { DeleteButton, Failure, receiptUrl, relink, useAct } from './parts.tsx';

/** One receipt: what it shows, what it is, and the bookings it belongs to. */
export function ReceiptSheet({ guardianshipId, receipt: r, write: mayChange, onClose }: { guardianshipId: string; receipt: Receipt; write: boolean; onClose: () => void }) {
  const tx = useText();
  const fmt = useFormat();
  const base = `/guardianships/${guardianshipId}`;
  const { busy, error, act } = useAct();
  const [q, setQ] = useState('');
  const write = mayChange && !r.locked;
  // Without a search: the bookings that still wait for a receipt.
  const found = useQuery<{ items: Entry[] }, ApiError>({ queryKey: ['evidence-candidates', guardianshipId, q], enabled: mayChange, placeholderData: (prev) => prev, queryFn: () => api(`${base}/entries?${q ? new URLSearchParams({ q }) : 'open=receipt'}`) });
  const same = (e: Entry) => Math.abs(e.amountCents) === r.amountCents;
  const candidates = (found.data?.items ?? []).filter((e) => e.status !== 'voided' && !e.locked && !r.entries.some((x) => x.id === e.id)).sort((a, b) => Number(same(b)) - Number(same(a))).slice(0, 12);
  const link = (entryId: string, on: boolean) => act(() => relink(guardianshipId, entryId, (ids) => (on ? [...ids, r.id] : ids.filter((id) => id !== r.id))));

  return (
    <Sheet title={r.label} open onClose={onClose}>
      <div className="ev-form">
        {r.mimeType.startsWith('image/') && <img className="preview" src={receiptUrl(guardianshipId, r.id)} alt={tx('evidence.previewOf', { label: r.label })} />}
        <a className="btn" href={receiptUrl(guardianshipId, r.id)} target="_blank" rel="noreferrer">{tx('evidence.openFile', { size: fmt.bytes(r.sizeBytes) })}</a>
        <Failure error={error} shown={['label', 'datedOn', 'amountCents']} />
        {r.locked && <p>{tx('evidence.locked')}</p>}

        <section aria-labelledby="ev-linked" className="ev-form">
          <h3 id="ev-linked">{tx('evidence.linked')}</h3>
          {r.entries.length === 0 ? <p>{tx('evidence.linked.none')}</p> : (
            <ul className="rows ev-rows compact">
              {r.entries.map((e) => (
                <li key={e.id}>
                  <span className="what"><b>{fmt.day(e.bookedOn)}, {fmt.money(e.amountCents)}</b><small>{e.purpose ?? tx('evidence.noPurpose')}</small></span>
                  {write && <button type="button" className="btn" disabled={busy} aria-label={tx('evidence.unlinkNamed', { label: `${fmt.day(e.bookedOn)}, ${fmt.money(e.amountCents)}` })} onClick={() => void link(e.id, false)}>{tx('evidence.unlink')}</button>}
                </li>
              ))}
            </ul>
          )}
          {mayChange && (!r.entries.length || r.wholeYear) && (
            <>
              <Field label={tx('evidence.search')} type="search" value={q} onChange={(ev) => setQ(ev.target.value)} hint={tx(r.wholeYear ? 'evidence.search.hintYear' : 'evidence.search.hint')} />
              <Failure error={found.error} />
              {found.data && !candidates.length && <p>{tx('evidence.search.none')}</p>}
              {candidates.length > 0 && (
                <ul className="rows ev-rows compact" aria-label={tx('evidence.candidates')}>
                  {candidates.map((e) => (
                    <li key={e.id}>
                      <span className="what"><b>{e.counterparty ?? e.explanation ?? e.purpose ?? tx('evidence.noPurpose')}</b><small>{fmt.day(e.bookedOn)}, {fmt.money(e.amountCents)}{same(e) && `. ${tx('evidence.sameAmount')}`}</small></span>
                      <button type="button" className="btn" disabled={busy} aria-label={tx('evidence.linkNamed', { label: `${fmt.day(e.bookedOn)}, ${fmt.money(e.amountCents)}` })} onClick={() => void link(e.id, true)}>{tx('evidence.link')}</button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>

        {write && (
          <>
            <hr />
            <form key={r.version} className="ev-form" noValidate onSubmit={(ev) => {
              ev.preventDefault();
              const f = new FormData(ev.currentTarget);
              const amount = String(f.get('amountCents') ?? '');
              void act(() => api(`${base}/receipts/${r.id}`, { method: 'PATCH', ifMatch: r.version, body: { label: f.get('label'), datedOn: f.get('datedOn') || null, amountCents: amount === '' ? null : Number(amount), wholeYear: f.get('wholeYear') === 'on' } }));
            }}>
              <h3>{tx('evidence.details')}</h3>
              <Field label={tx('evidence.label')} name="label" maxLength={200} defaultValue={r.label} error={error?.fieldError('label')} />
              <div className="form-row">
                <Field label={tx('evidence.datedOn')} name="datedOn" type="date" defaultValue={r.datedOn ?? ''} error={error?.fieldError('datedOn')} />
                <MoneyField label={tx('evidence.amount')} name="amountCents" defaultCents={r.amountCents ?? undefined} error={error?.fieldError('amountCents')} />
              </div>
              <label className="check"><input type="checkbox" name="wholeYear" defaultChecked={r.wholeYear} />{tx('evidence.wholeYear.ask')}</label>
              <div className="acts">
                <button className="btn btn-primary" disabled={busy}>{tx('shell.save')}</button>
                <DeleteButton label={tx('evidence.delete')} busy={busy} onDelete={() => void act(() => api(`${base}/receipts/${r.id}`, { method: 'DELETE' }), onClose)} />
              </div>
            </form>
          </>
        )}
      </div>
    </Sheet>
  );
}
