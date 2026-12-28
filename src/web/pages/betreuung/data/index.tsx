import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Download } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ADMIN_ROLE } from '../../../../shared/access.ts';
import type { DeletionCheck } from '../../../../shared/betreuung/data.ts';
import { Field } from '../../../components/Field.tsx';
import { isActive, useJobs } from '../../../components/JobTray.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText } from '../../../lang/index.ts';
import { useAction } from '../import/useAction.ts';
import { isLocked, useCaseId, type PageProps } from '../shared/case.ts';
import './data.css';

const COUNTS = ['accounts', 'entries', 'receipts', 'statements', 'assets', 'contacts', 'papers', 'files'] as const;

/** /b/:id/daten: take everything along, and delete it by hand (design.md §3.9). */
export function CaseData({ me }: PageProps) {
  const tx = useText();
  const id = useCaseId();
  useTitle(tx('data.title'));
  const check = useQuery({ queryKey: ['deletion-check', id], queryFn: () => api<DeletionCheck>(`/guardianships/${id}/deletion-check`), enabled: !isLocked(me), retry: false });
  return (
    <div className="page case-data">
      <PageHead title={tx('data.title')} intro={tx('data.intro')} />
      {check.error && <div className="alert alert-error" role="alert">{check.error.message}</div>}
      {check.isLoading && <div className="skeleton" style={{ height: 200 }} aria-hidden />}
      {check.data && (
        <>
          <Export id={id} check={check.data} canWrite={me.permissions.exports === 'write'} />
          <Deletion id={id} check={check.data} admin={me.roles.includes(ADMIN_ROLE)} />
        </>
      )}
    </div>
  );
}

function Export({ id, check, canWrite }: { id: string; check: DeletionCheck; canWrite: boolean }) {
  const tx = useText();
  const f = useFormat();
  const qc = useQueryClient();
  const { busy, error, run } = useAction();
  const job = useJobs().data?.find((j) => j.kind === 'guardianship_export' && j.resultPath === `/b/${id}/daten`);
  const running = job && isActive(job) ? job : undefined;
  // The finished file appears here as soon as the job is through.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) void qc.invalidateQueries({ queryKey: ['deletion-check', id] });
    wasRunning.current = !!running;
  }, [running, qc, id]);
  const last = check.lastExport;
  const file = last && `/guardianships/${id}/export/${last.fileId}`;

  return (
    <section className="section" aria-labelledby="ex-title">
      <h2 id="ex-title">{tx('data.export.title')}</h2>
      <p>{tx('data.export.what')}</p>
      {!canWrite && <p className="muted">{tx('data.export.notYours')}</p>}
      {error && <div className="alert alert-error" role="alert"><b>{error.title}</b> {error.detail}</div>}
      {canWrite && (
        <div className="actions-row">
          <button className="btn btn-primary" disabled={busy || !!running} aria-busy={busy || !!running} onClick={() => void run(async () => { await api(`/guardianships/${id}/export`, { method: 'POST' }); await qc.invalidateQueries({ queryKey: ['jobs'] }); })}>{running ? tx('data.export.running', { progress: running.progress }) : tx(last ? 'data.export.again' : 'data.export.create')}</button>
        </div>
      )}
      {canWrite && last && (
        <div className="last-export">
          <div>
            <b>{tx('data.export.from', { date: f.dateTime(last.createdAt) })}</b>
            <small>{tx('data.export.until', { size: f.bytes(last.sizeBytes), date: f.date(last.expiresAt) })}</small>
          </div>
          {/* The check asks for a fresh confirmation when it is needed; then the browser fetches the file itself. */}
          <button className="btn" disabled={busy} onClick={() => void run(async () => { await api(`${file}?check=true`); window.location.assign(`/api/v1${file}`); })}><Download size={20} aria-hidden />{tx('data.export.download')}</button>
        </div>
      )}
    </section>
  );
}

function Deletion({ id, check, admin }: { id: string; check: DeletionCheck; admin: boolean }) {
  const tx = useText();
  const f = useFormat();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const { busy, error, run } = useAction();
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await api(`/guardianships/${id}/delete`, { method: 'POST', body: { confirmName: name } });
      await navigate('/', { replace: true });
      // Nothing of the person stays in the memory of the page either.
      qc.removeQueries({ predicate: (q) => q.queryKey.includes(id) });
      await qc.invalidateQueries();
    });
  }
  const field = error?.field('confirmName');
  return (
    <section className="section" aria-labelledby="del-title">
      <h2 id="del-title">{tx('data.delete.title')}</h2>
      <p>{tx('data.delete.what', { name: check.personName })}</p>
      <p className="muted">{check.deleteAfter ? tx('data.delete.after', { day: f.day(check.deleteAfter) }) : tx('data.delete.afterNone')}</p>
      <ul className="rows goes" aria-label={tx('data.delete.goes')}>
        {COUNTS.map((c) => <li key={c}><span>{tx(`data.delete.${c}`)}</span><span className="n">{f.num(check.counts[c])}</span></li>)}
      </ul>
      {check.blockers.length > 0 ? (
        <div className="alert alert-warn"><b>{tx('data.delete.blocked')}</b><ul>{check.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>
      ) : !admin ? <p>{tx('data.delete.notYours')}</p> : (
        <form onSubmit={submit}>
          {!check.lastExport && <div className="alert alert-warn">{tx('data.delete.exportFirst')}</div>}
          <Field label={tx('data.delete.name', { name: check.personName })} value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} error={field} required />
          {error && !field && <div className="alert alert-error" role="alert"><b>{error.title}</b> {error.detail}</div>}
          <div className="actions-row"><button className="btn btn-danger" disabled={busy || !name.trim()} aria-busy={busy}>{tx('data.delete.do')}</button></div>
        </form>
      )}
    </section>
  );
}
