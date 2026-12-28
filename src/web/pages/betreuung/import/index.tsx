import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Upload } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { BalanceCheck } from '../../../../shared/betreuung/figures.ts';
import type { ImportPreview, ImportRun } from '../../../../shared/betreuung/imports.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { api, uploadFile } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText } from '../../../lang/index.ts';
import { isLocked, useCaseId, type PageProps } from '../shared/case.ts';
import { CheckWord, State, Stroke } from '../shared/figures.tsx';
import { Mapping } from './Mapping.tsx';
import { Preview } from './Preview.tsx';
import { useAction } from './useAction.ts';
import './import.css';

/** /b/:id/import/:accountId: a bank file is read, looked at and only then entered (design.md §3.6). */
export function BankImport({ me }: PageProps) {
  const tx = useText();
  const id = useCaseId();
  const accountId = useParams<{ accountId: string }>().accountId!;
  const qc = useQueryClient();
  useTitle(tx('data.import.title'));
  const canWrite = me.permissions.ledger === 'write' && !isLocked(me);
  const runs = useQuery({ queryKey: ['imports', id, accountId], queryFn: () => api<ImportRun[]>(`/guardianships/${id}/imports?accountId=${accountId}`), enabled: !isLocked(me), retry: false });
  const accounts = useQuery({ queryKey: ['import-accounts', id], queryFn: () => api<Account[]>(`/guardianships/${id}/accounts`), enabled: !isLocked(me), retry: false });
  const account = accounts.data?.find((a) => a.id === accountId);
  const open = runs.data?.find((r) => r.status === 'preview');
  const preview = useQuery({ queryKey: ['import', id, open?.id], queryFn: () => api<ImportPreview>(`/guardianships/${id}/imports/${open!.id}`), enabled: !!open, retry: false });
  const [done, setDone] = useState<ImportRun>();
  const [remap, setRemap] = useState(false);

  // Bookings and balances changed: everything that adds them up is read again.
  const refresh = () => qc.invalidateQueries();
  // Right after booking or discarding, the list may still name the run while its answer has no rows any more.
  const p = open && preview.data?.id === open.id && preview.data.status === 'preview' ? preview.data : undefined;
  const failed = runs.error ?? preview.error;
  const shared = { path: `/guardianships/${id}/imports/${open?.id}`, refresh };

  return (
    <div className="page">
      <PageHead title={tx('data.import.title')} intro={account && [account.label, account.bankName, account.iban?.replace(/(.{4})(?=.)/g, '$1 ')].filter(Boolean).join(', ')} />
      {failed && <div className="alert alert-error" role="alert">{failed.message}</div>}
      {done && <Done run={done} accountId={accountId} />}
      {p && canWrite && !accounts.isPending && (p.needsMapping || remap
        ? <Mapping key={p.id} preview={p} {...shared} onDone={() => setRemap(false)} />
        : <Preview key={p.id} preview={p} account={account} {...shared} onDone={setDone} onRemap={p.format === 'mapping' ? () => setRemap(true) : undefined} />)}
      {open && !p && !failed && <div className="skeleton" style={{ height: 240 }} aria-hidden />}
      {!open && runs.data && canWrite && <UploadBox path={`/guardianships/${id}/accounts/${accountId}/imports`} again={runs.data.length > 0} onDone={async () => { setDone(undefined); setRemap(false); await refresh(); }} />}
      {!canWrite && runs.data && <p>{tx('data.import.readOnly')}</p>}
      <Runs runs={runs.data?.filter((r) => r.status !== 'preview') ?? []} canWrite={canWrite} refresh={async () => { setDone(undefined); await refresh(); }} />
    </div>
  );
}

function UploadBox({ path, again, onDone }: { path: string; again: boolean; onDone: () => Promise<unknown> }) {
  const tx = useText();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const { busy, error, run } = useAction();
  const send = (file: File | undefined) => {
    if (file) void run(async () => { await uploadFile(path, file, {}); await onDone(); }).then(() => { if (input.current) input.current.value = ''; });
  };
  return (
    <section aria-labelledby="up-title">
      <h2 id="up-title" className={again ? undefined : 'sr-only'} style={again ? { margin: 'var(--s-7) 0 var(--s-4)' } : undefined}>{tx(again ? 'data.import.next' : 'data.import.choose')}</h2>
      {error && <div className="alert alert-error" role="alert" style={{ marginBottom: 'var(--s-4)' }}><b>{error.title}</b> {error.detail}</div>}
      <div className="upload" data-over={over} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files[0]); }}>
        <p>{tx('data.import.how')}</p>
        <input ref={input} type="file" accept=".csv,.xlsx,.ods,.xml,.txt,text/csv,text/xml" className="sr-only" tabIndex={-1} aria-label={tx('data.import.choose')} onChange={(e) => send(e.target.files?.[0])} />
        <button className={again ? 'btn' : 'btn btn-primary'} aria-busy={busy} disabled={busy} onClick={() => input.current?.click()}><Upload size={20} aria-hidden />{tx(busy ? 'data.import.reading' : 'data.import.choose')}</button>
        <p className="muted" style={{ fontSize: 'var(--text-sm)' }}>{tx('data.import.banks')}</p>
        <p className="muted" style={{ fontSize: 'var(--text-sm)' }}>{tx('data.import.pdf')}</p>
      </div>
    </section>
  );
}

/** What the import did, with the balance check of the server: only that one may draw the second stroke. */
function Done({ run, accountId }: { run: ImportRun; accountId: string }) {
  const tx = useText();
  const f = useFormat();
  const id = useCaseId();
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus(), [run.id]);
  const check = useQuery({ queryKey: ['import-check', id, run.id], queryFn: () => api<BalanceCheck>(`/guardianships/${id}/balance-check?on=${run.coversTo}`), retry: false }).data?.accounts.find((c) => c.accountId === accountId);
  const n = run.counts.new ?? 0;
  return (
    <section className="review" aria-labelledby="done-title">
      <h2 id="done-title" ref={head} tabIndex={-1}>{n === 0 ? tx('data.import.done.none') : n === 1 ? tx('data.import.done.one') : tx('data.import.done.many', { n: f.num(n) })}</h2>
      <p>{tx('data.import.done.next')}</p>
      {check && check.computedCents !== null && <div className="add"><div className="total"><dt>{tx('bt.sum.closing', { day: f.day(check.day) })}</dt><dd><Stroke cents={check.computedCents} state={check.state} draw /></dd><dd className="word"><CheckWord check={check} /></dd></div></div>}
      <div className="actions-row"><Link className="btn btn-primary" to={`/b/${id}/buchungen/${accountId}`}>{tx('data.import.done.ledger')}</Link></div>
    </section>
  );
}

function Runs({ runs, canWrite, refresh }: { runs: ImportRun[]; canWrite: boolean; refresh: () => Promise<unknown> }) {
  const tx = useText();
  const f = useFormat();
  const id = useCaseId();
  const [asked, setAsked] = useState<string>();
  const { busy, error, run } = useAction();
  if (!runs.length) return null;
  return (
    <section className="section" aria-labelledby="runs-title">
      <h2 id="runs-title">{tx('data.import.runs')}</h2>
      <ul className="rows runs">
        {runs.map((r) => (
          <li key={r.id}>
            <div>
              <b>{r.coversFrom && r.coversTo ? tx('data.import.range', { from: f.day(r.coversFrom), to: f.day(r.coversTo) }) : r.fileName}</b>
              <small>{r.fileName}, {tx('data.import.entered', { n: f.num(r.counts.new ?? 0), day: f.date(r.committedAt ?? r.createdAt) })}</small>
            </div>
            {r.status === 'undone' ? <State tone="todo">{tx('data.import.undone')}</State> : canWrite && asked !== r.id && <button className="btn" onClick={() => setAsked(r.id)}>{tx('data.import.undo')}</button>}
            {asked === r.id && r.status === 'committed' && (
              <div role="group" aria-label={tx('data.import.undo')} style={{ gridColumn: '1 / -1' }}>
                <p>{tx('data.import.undo.ask')}</p>
                {error && <div className="alert alert-error" role="alert" style={{ marginTop: 'var(--s-3)' }}><b>{error.title}</b> {error.detail}</div>}
                <div className="actions-row">
                  <button className="btn btn-danger" disabled={busy} aria-busy={busy} onClick={() => void run(async () => { await api(`/guardianships/${id}/imports/${r.id}/undo`, { method: 'POST' }); setAsked(undefined); await refresh(); })}>{tx('data.import.undo.yes')}</button>
                  <button className="btn" disabled={busy} onClick={() => setAsked(undefined)}>{tx('data.import.undo.no')}</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
