import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { FILING_KINDS, type FilingKind } from '../../../../shared/betreuung/common.ts';
import type { Filing, FilingDetail } from '../../../../shared/betreuung/filings.ts';
import type { Guardianship } from '../../../../shared/betreuung/guardianships.ts';
import type { Period } from '../../../../shared/betreuung/periods.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useCaseId, type PageProps } from '../shared/case.ts';
import { Paper } from './Paper.tsx';
import { ErrorNote, isProblem, PaperState, useWrite } from './parts.tsx';

/** /b/:id/papiere/:filingId? The papers by period, or one of them. */
export function Papers({ me }: PageProps) {
  const { filingId } = useParams<{ filingId?: string }>();
  return filingId ? <Paper key={filingId} me={me} filingId={filingId} /> : <PaperList me={me} />;
}

type Listed = Filing & { older: Filing[] };
type Begin = { kind: FilingKind; periodId?: string; on?: string; anyway?: boolean };
interface Row { kind: FilingKind; f?: Listed; begin?: Begin }
const YEARLY: readonly FilingKind[] = ['annual_report', 'account', 'overview'];

/** Puts every paper into its period, with the owed ones that nobody has begun yet. */
function groupPapers(all: Listed[], owed: Guardianship['owed'], periods: Period[], today: string, endOn: string | null) {
  const rest = [...all];
  const take = (match: (f: Listed) => boolean) => {
    // The list comes newest first; for papers of the start the oldest one is meant.
    const i = rest.findLastIndex(match);
    return i < 0 ? undefined : rest.splice(i, 1)[0];
  };
  const row = (kind: FilingKind, f: Listed | undefined, begin: Begin): Row => ({ kind, f, ...(!f && { begin }) });
  const once = owed.filter((o) => o.when === 'once').map((o) => row(o.kind, take((f) => f.kind === o.kind), { kind: o.kind }));
  const years = periods.filter((p) => p.startsOn <= today).toSorted((a, b) => b.endsOn.localeCompare(a.endsOn)).map((p) => {
    const kinds = owed.filter((o) => o.when === 'yearly').map((o) => o.kind);
    const rows = kinds.map((kind) => row(kind, take((f) => f.kind === kind && f.coversTo === p.endsOn), { kind, periodId: p.id }));
    // Begun although not owed, or owed when it was begun.
    for (let f = take((x) => YEARLY.includes(x.kind) && x.coversTo === p.endsOn); f; f = take((x) => YEARLY.includes(x.kind) && x.coversTo === p.endsOn)) rows.push({ kind: f.kind, f });
    return { p, rows };
  });
  // Handed in for a year that the end lies in: that overview is corrected, not begun a second time.
  const end = owed.filter((o) => o.when === 'end').map((o) => row(o.kind, take((f) => f.kind === o.kind) ?? all.find((f) => f.kind === 'overview' && f.kind === o.kind && endOn !== null && f.coversTo >= endOn), { kind: o.kind }));
  return { once, years, end, rest: rest.map((f): Row => ({ kind: f.kind, f })) };
}

function PaperList({ me }: PageProps) {
  const id = useCaseId();
  const tx = useText();
  const fmt = useFormat();
  const go = useNavigate();
  const write = useWrite();
  const [adding, setAdding] = useState(false);
  useTitle(tx('nav.papers'));
  const papers = useQuery({ queryKey: ['guardianships', id, 'filings'], queryFn: () => api<Listed[]>(`/guardianships/${id}/filings`) });
  const { data: g, isError: noCase } = useQuery({ queryKey: ['guardianships', id], queryFn: () => api<Guardianship>(`/guardianships/${id}`) });
  const { data: periods, isError: noPeriods } = useQuery({ queryKey: ['guardianships', id, 'periods'], queryFn: () => api<Period[]>(`/guardianships/${id}/periods`) });
  const mayWrite = me.permissions.filings === 'write' && g?.status !== 'closed';
  const today = todayLocal();
  const groups = papers.data && groupPapers(papers.data, g?.owed ?? [], periods ?? [], today, g?.endOn ?? null);
  const begin = (body: Begin) => void write.run(() => api<FilingDetail>(`/guardianships/${id}/filings`, { method: 'POST', body }), (f) => go(`/b/${id}/papiere/${f.id}`));

  const rowsOf = groups && [...groups.once, ...groups.years.toReversed().filter((y) => y.p.endsOn < today).flatMap((y) => y.rows), ...groups.end];
  const first = rowsOf?.find((r) => r.begin)?.begin;
  const list = (rows: Row[], to?: string) => (
    <ul className="rows papers">
      {rows.map((r) => (
        <li key={r.f?.id ?? r.kind}>
          <b>{r.f ? <Link to={`/b/${id}/papiere/${r.f.id}`}>{tx(`bt.paper.${r.kind}`)}</Link> : tx(`bt.paper.${r.kind}`)}</b>
          <PaperState f={r.f} />
          {r.f && (r.f.edition > 1 || r.kind === 'inventory') && <small>{[r.kind === 'inventory' && tx('papers.asOf', { day: fmt.day(r.f.coversTo) }), r.f.edition > 1 && tx('papers.edition', { n: r.f.edition })].filter(Boolean).join(', ')}</small>}
          {r.f?.older.map((o) => <small key={o.id}><Link to={`/b/${id}/papiere/${o.id}`}>{tx('papers.edition', { n: o.edition })}</Link>, {tx('papers.state.submitted', { day: fmt.day(o.submittedOn) })}</small>)}
          {r.begin && mayWrite && <button className={r.begin === first ? 'btn btn-primary' : 'btn'} disabled={write.busy} onClick={() => begin(r.begin!)} aria-label={`${tx(`bt.paper.${r.kind}`)}${to ? `, ${tx('papers.until', { day: fmt.day(to) })}` : ''}: ${tx('papers.begin')}`}>{tx('papers.begin')}</button>}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="page paper-page">
      <PageHead title={tx('nav.papers')} intro={tx('papers.intro')} />
      {papers.isError && <p role="alert">{tx('shell.failed')}</p>}
      {(noCase || noPeriods) && <p role="alert">{tx('papers.noPeriods')}</p>}
      {!adding && <ErrorNote error={write.error} />}
      {papers.isPending && <div className="skeleton" aria-hidden />}
      {groups && !rowsOf?.length && !groups.years.length && !groups.rest.length && <p>{tx('papers.none')}</p>}
      {groups?.end.length ? <section className="section"><h2>{tx('papers.list.end')}</h2>{list(groups.end)}</section> : null}
      {groups?.years.map(({ p, rows }) => (
        <section className="section" key={p.id}>
          <h2>{tx('papers.list.year', { from: fmt.day(p.startsOn), to: fmt.day(p.endsOn) })}</h2>
          {p.endsOn >= today && <p className="paper-lead">{tx('papers.running', { day: fmt.day(p.endsOn) })}</p>}
          {list(rows, p.endsOn)}
        </section>
      ))}
      {groups?.once.length ? <section className="section"><h2>{tx('papers.list.once')}</h2>{list(groups.once)}</section> : null}
      {groups?.rest.length ? <section className="section"><h2>{tx('papers.list.rest')}</h2>{list(groups.rest)}</section> : null}
      {mayWrite && papers.data && <div className="actions-row section"><button className="btn" onClick={() => { write.clear(); setAdding(true); }}>{tx('papers.other')}</button></div>}
      <Sheet title={tx('papers.other')} open={adding} onClose={() => setAdding(false)}>
        {adding && <OtherPaper periods={periods ?? []} write={write} onBegin={begin} />}
      </Sheet>
    </div>
  );
}

/** A paper the setup does not call for, or a supplement of the inventory. */
function OtherPaper({ periods, write, onBegin }: { periods: Period[]; write: ReturnType<typeof useWrite>; onBegin: (b: Begin) => void }) {
  const tx = useText();
  const fmt = useFormat();
  const [kind, setKind] = useState<FilingKind>('inventory');
  const refused = isProblem(write.error, 'not-owed');
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    onBegin({ kind, ...(d.get('periodId') ? { periodId: String(d.get('periodId')) } : {}), ...(d.get('on') ? { on: String(d.get('on')) } : {}), ...(refused && { anyway: true }) });
  }
  return (
    <form className="form paper-form" onSubmit={submit} onChange={write.clear} noValidate>
      <div className="field"><label htmlFor="paper-kind">{tx('papers.which')}</label><select id="paper-kind" className="select" value={kind} onChange={(e) => setKind(e.target.value as FilingKind)}>{FILING_KINDS.map((k) => <option key={k} value={k}>{tx(`bt.paper.${k}`)}</option>)}</select></div>
      {YEARLY.includes(kind) && <div className="field"><label htmlFor="paper-period">{tx('papers.period')}</label><select id="paper-period" name="periodId" className="select">{kind === 'overview' && <option value="">{tx('papers.period.end')}</option>}{periods.map((p) => <option key={p.id} value={p.id}>{tx('papers.range', { from: fmt.day(p.startsOn), to: fmt.day(p.endsOn) })}</option>)}</select></div>}
      {kind === 'inventory' && <Field label={tx('papers.supplementOn')} hint={tx('papers.supplementOn.hint')} name="on" type="date" max={todayLocal()} error={write.error?.fieldError('on')} />}
      <ErrorNote error={write.error} />
      <div className="actions-row"><button className="btn btn-primary" disabled={write.busy} aria-busy={write.busy}>{tx(refused ? 'papers.beginAnyway' : 'papers.begin')}</button></div>
    </form>
  );
}
