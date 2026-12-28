import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import type { Entry } from '../../../../shared/betreuung/entries.ts';
import type { Receipt } from '../../../../shared/betreuung/receipts.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api, type ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText } from '../../../lang/index.ts';
import { useCaseId, type PageProps } from '../shared/case.ts';
import { EntryReceipts } from './EntryReceipts.tsx';
import { Failure, mayWrite, PickFile, useReceiptUpload } from './parts.tsx';
import { ReceiptSheet } from './ReceiptSheet.tsx';
import { Statements } from './Statements.tsx';

/** Bookings shown here before the ledger takes over. */
const SOME = 8;

/** /b/:id/belege: receipts, and with ?view=statements the statements of the bank. */
export function Receipts({ me }: PageProps) {
  const tx = useText();
  const id = useCaseId();
  const [params] = useSearchParams();
  const statements = params.get('view') === 'statements';
  useTitle(tx(statements ? 'evidence.view.statements' : 'nav.receipts'));
  const write = mayWrite(me, 'ledger');
  return (
    <div className="page ev">
      <PageHead title={tx('nav.receipts')} />
      <nav className="switch" aria-label={tx('evidence.view')}>
        <Link to="?" aria-current={statements ? undefined : 'page'}>{tx('evidence.view.receipts')}</Link>
        <Link to="?view=statements" aria-current={statements ? 'page' : undefined}>{tx('evidence.view.statements')}</Link>
      </nav>
      {statements ? <Statements guardianshipId={id} write={write} /> : <ReceiptList guardianshipId={id} write={write} />}
    </div>
  );
}

function ReceiptList({ guardianshipId, write }: { guardianshipId: string; write: boolean }) {
  const tx = useText();
  const fmt = useFormat();
  const base = `/guardianships/${guardianshipId}`;
  const upload = useReceiptUpload(guardianshipId);
  const [receiptId, setReceiptId] = useState<string>();
  const [entry, setEntry] = useState<Entry>();
  const receipts = useQuery<Receipt[], ApiError>({ queryKey: ['receipts', guardianshipId], queryFn: () => api(`${base}/receipts`) });
  const open = useQuery<{ items: Entry[]; nextCursor: string | null }, ApiError>({ queryKey: ['evidence-candidates', guardianshipId, ''], queryFn: () => api(`${base}/entries?open=receipt`) });
  if (receipts.error) return <Failure error={receipts.error} />;
  if (!receipts.data) return <div className="skeleton" style={{ height: 240, marginTop: 'var(--s-6)' }} aria-busy="true" />;
  const loose = receipts.data.filter((r) => !r.entries.length);
  const filed = receipts.data.filter((r) => r.entries.length);
  const waiting = open.data?.items.filter((e) => e.status !== 'voided') ?? [];
  const chosen = receipts.data.find((r) => r.id === receiptId);
  const whatOf = (e: Entry) => e.counterparty ?? e.explanation ?? e.purpose ?? tx('evidence.noPurpose');
  const added = (r: Receipt) => setReceiptId(r.id);

  const row = (r: Receipt) => (
    <li key={r.id}>
      <span className="what">
        <button type="button" className="open" onClick={() => setReceiptId(r.id)}>{r.label}</button>
        <small>{[r.datedOn ? fmt.day(r.datedOn) : tx('evidence.addedOn', { day: fmt.date(r.createdAt) }), r.wholeYear && tx('evidence.wholeYear'), r.entries.length === 1 && tx('evidence.for', { what: r.entries[0]!.purpose ?? fmt.day(r.entries[0]!.bookedOn) }), r.entries.length > 1 && tx('evidence.forMany', { count: r.entries.length })].filter(Boolean).join(', ')}</small>
      </span>
      <span className="side">{r.amountCents !== null ? <span className="n">{fmt.money(r.amountCents)}</span> : r.entries.length === 1 && <span className="n">{fmt.money(Math.abs(r.entries[0]!.amountCents))}</span>}</span>
    </li>
  );

  return (
    <>
      {write && (
        <section aria-labelledby="ev-add">
          <h2 id="ev-add">{tx('evidence.add.title')}</h2>
          <p>{tx('evidence.add.intro')}</p>
          <Failure error={upload.error} />
          <div className="acts">
            <PickFile camera primary busy={upload.busy} label={tx('evidence.photo')} onFile={(f) => void upload.send(f, { photo: true }, added)} />
            <PickFile busy={upload.busy} label={tx('evidence.file')} onFile={(f) => void upload.send(f, {}, added)} />
          </div>
        </section>
      )}

      {loose.length > 0 && (
        <section aria-labelledby="ev-loose">
          <h2 id="ev-loose">{tx('evidence.loose.title')}</h2>
          <p>{tx('evidence.loose.intro')}</p>
          <ul className="rows ev-rows compact">{loose.map(row)}</ul>
        </section>
      )}

      <section aria-labelledby="ev-open">
        <h2 id="ev-open">{tx('evidence.open.title')}</h2>
        <Failure error={open.error} />
        {open.data && !waiting.length && <p>{tx('evidence.open.none')}</p>}
        {waiting.length > 0 && (
          <>
            <p>{tx('evidence.open.intro')}</p>
            <ul className="rows ev-rows">
              {waiting.slice(0, SOME).map((e) => (
                <li key={e.id}>
                  <span className="what"><b>{whatOf(e)}</b><small>{fmt.day(e.bookedOn)}{e.counterparty && (e.explanation ?? e.purpose) && `. ${e.explanation ?? e.purpose}`}</small></span>
                  <span className="side">
                    <span className="n">{fmt.money(e.amountCents)}</span>
                    {write && (
                      <span className="acts">
                        <PickFile camera busy={upload.busy} label={tx('evidence.photo.short')} name={tx('evidence.photoFor', { what: whatOf(e), day: fmt.day(e.bookedOn) })} onFile={(f) => void upload.send(f, { entryId: e.id, photo: true })} />
                        <button type="button" className="btn" aria-label={tx('evidence.settleNamed', { what: whatOf(e), day: fmt.day(e.bookedOn) })} onClick={() => setEntry(e)}>{tx('evidence.settle')}</button>
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {(waiting.length > SOME || open.data?.nextCursor) && <p className="ev-note" style={{ marginTop: 'var(--s-4)' }}><Link to={`/b/${guardianshipId}/buchungen?open=receipt`}>{tx('evidence.open.all')}</Link></p>}
          </>
        )}
      </section>

      <section aria-labelledby="ev-filed">
        <h2 id="ev-filed">{tx('evidence.filed.title')}</h2>
        {filed.length ? <ul className="rows ev-rows compact">{filed.map(row)}</ul> : <p>{tx('evidence.filed.none')}</p>}
      </section>

      {chosen && <ReceiptSheet key={chosen.id} guardianshipId={guardianshipId} receipt={chosen} write={write} onClose={() => setReceiptId(undefined)} />}
      {entry && (
        <Sheet title={whatOf(entry)} open onClose={() => setEntry(undefined)}>
          <p style={{ marginBottom: 'var(--s-5)' }}>{fmt.day(entry.bookedOn)}, {fmt.money(entry.amountCents)}</p>
          <EntryReceipts guardianshipId={guardianshipId} entryId={entry.id} />
        </Sheet>
      )}
    </>
  );
}
