import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { Download, Printer } from 'lucide-react';
import type { Me } from '../../../../shared/auth.ts';
import { SUBMITTED_VIA } from '../../../../shared/betreuung/common.ts';
import type { FilingContent, FilingDetail, PaperCheck } from '../../../../shared/betreuung/filings.ts';
import { Field } from '../../../components/Field.tsx';
import { isActive, useJobs, type Job } from '../../../components/JobTray.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { useText, type TextKey } from '../../../lang/index.ts';
import { api, uploadFile } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useCaseId } from '../shared/case.ts';
import { Addition, State } from '../shared/figures.tsx';
import { cleaned, Editor } from './Editor.tsx';
import { ErrorNote, PaperState, useWrite } from './parts.tsx';

/** One paper: the sum, what is still missing, the texts, the preview; after that printing, handing in and corrections. */
export function Paper({ me, filingId }: { me: Me; filingId: string }) {
  const id = useCaseId();
  const tx = useText();
  const fmt = useFormat();
  const url = `/guardianships/${id}/filings/${filingId}`;
  const { data: f, isError } = useQuery({ queryKey: ['guardianships', id, 'filings', filingId], queryFn: () => api<FilingDetail>(url) });
  const name = f ? (f.facts.supplement ? tx('papers.supplement') : tx(`bt.paper.${f.kind}`)) : tx('nav.papers');
  const back = <Link to={`/b/${id}/papiere`}>{tx('papers.back')}</Link>;
  useTitle(name);
  if (!f) return <div className="page"><PageHead title={name} intro={back} />{isError ? <p role="alert">{tx('shell.failed')}</p> : <div className="skeleton" aria-hidden />}</div>;

  const mayWrite = me.permissions.filings === 'write';
  // The PDF carries the birth date; who may not see it gets no PDF (the server refuses too).
  const mayPrint = !me.restricted.includes('birth_date');
  const range = f.coversFrom === f.coversTo ? tx('papers.asOf', { day: fmt.day(f.coversTo) }) : tx('papers.range', { from: fmt.day(f.coversFrom), to: fmt.day(f.coversTo) });
  const pdf = f.status === 'draft' ? `/api/v1${url}/draft.pdf?v=${encodeURIComponent(f.version)}` : `/api/v1${url}/file?inline=true`;
  const title = f.status === 'draft' ? tx('papers.title.draft', { paper: name }) : f.status === 'final' ? tx('papers.title.final', { paper: name }) : name;
  return (
    <div className="page paper-page">
      <PageHead title={title} intro={<>{range}{f.edition > 1 && `, ${tx('papers.edition', { n: f.edition })}`}<br />{back}</>} />
      {f.outdated && <div className="paper-note"><PaperState f={f} /><p>{tx('papers.outdated.why')}</p></div>}
      {f.correctionReason && <p className="paper-note">{tx('papers.correctionReason', { reason: f.correctionReason })}</p>}
      <div className="final">
        <div>
          <Sum f={f} />
          {f.status === 'draft' ? <Draft id={id} url={url} f={f} mayWrite={mayWrite} mayPrint={mayPrint} pdf={pdf} /> : <Finished id={id} url={url} f={f} mayWrite={mayWrite} mayPrint={mayPrint} pdf={pdf} />}
        </div>
        {mayPrint && <Preview pdf={pdf} name={name} draft={f.status === 'draft'} />}
      </div>
    </div>
  );
}

/** The signature: the addition of the whole paper. Two strokes only when every account matches the bank or the count. */
function Sum({ f }: { f: FilingDetail }) {
  const tx = useText();
  const fmt = useFormat();
  if (!f.figures) return null;
  const t = f.figures.totals;
  const own = f.facts.accounts.filter((a) => !a.selfManaged);
  const isAccount = f.kind === 'account' || f.kind === 'final_account';
  const proven = isAccount && own.length > 0 && own.every((a) => a.proven);
  const moves: [TextKey, number | null][] = [['bt.sum.added', t.addedCents], ['bt.sum.income', t.incomeCents], ['bt.sum.expenses', t.expensesCents && -t.expensesCents], ['bt.sum.revalued', t.revaluedCents], ['bt.sum.removed', t.removedCents]];
  const lines = isAccount
    ? [{ label: tx('bt.sum.opening', { day: fmt.day(f.coversFrom) }), cents: t.openingCents, balance: true }, ...moves.filter(([k, c]) => c !== 0 || k === 'bt.sum.income' || k === 'bt.sum.expenses').map(([k, cents]) => ({ label: tx(k), cents }))]
    : [];
  return (
    <div className="add--big">
      <Addition lines={lines} total={{ label: tx(isAccount ? 'bt.sum.opening' : 'papers.net', { day: fmt.day(f.coversTo) }), cents: t.closingCents, state: proven ? 'match' : 'declared' }} word={isAccount && <State tone={proven ? 'ok' : 'todo'}>{tx(proven ? 'papers.allMatch' : 'bt.check.computed')}</State>} />
    </div>
  );
}

const WIDE = '(min-width: 1081px)';
/** On a wide screen the paper lies beside the work; a phone opens it on its own page. */
function Preview({ pdf, name, draft }: { pdf: string; name: string; draft: boolean }) {
  const tx = useText();
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const m = matchMedia(WIDE);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  if (!wide) return null;
  return (
    <figure className="paper-sheet">
      <iframe src={`${pdf}#toolbar=0&navpanes=0&view=FitH`} title={tx('papers.preview.of', { paper: name })} />
      <figcaption>{tx(draft ? 'papers.preview.draft' : 'papers.preview.court')}</figcaption>
    </figure>
  );
}

// ---- A draft --------------------------------------------------------------------------------------------------------

interface PartProps { id: string; url: string; f: FilingDetail; mayWrite: boolean; mayPrint: boolean; pdf: string }

/** Where each open point is solved. */
function checkLink(c: PaperCheck, id: string): string | null {
  const b = `/b/${id}`;
  const account = `${b}/buchungen${c.accountId ? `/${c.accountId}` : ''}`;
  switch (c.key) {
    case 'balance-differs': case 'ledger-missing': case 'transfer-dates': case 'transfer-unlinked': case 'self-withdrawal': case 'duplicates': case 'in-transit': case 'closed-with-money': return account;
    case 'balance-missing': case 'coverage-gap': return `${b}/belege?view=statements`;
    case 'proposed-entries': return `${account}?status=proposed`;
    case 'vague-purpose': return `${account}?open=purpose`;
    case 'no-receipt': return `${b}/belege`;
    case 'previous-open': case 'opening-differs': case 'inventory-open': return `${b}/papiere`;
    case 'value-missing': case 'group-unanswered': case 'regular-missing': return `${b}/vermoegen`;
    case 'pocket-money': return `${b}/angaben`;
    case 'no-contacts': return `${b}/kontakte`;
    case 'period-too-long': return `${b}/zeitraeume`;
    // Answered on this page, or only by waiting.
    case 'answers-missing': case 'not-discussed': case 'self-managed-proof': case 'period-running': case 'agent-text': return null;
  }
}

function useCheckText(f: FilingDetail) {
  const tx = useText();
  const fmt = useFormat();
  return (c: PaperCheck) => {
    const items = c.key === 'answers-missing' ? c.items?.map((k) => tx(`papers.section.${k}` as TextKey)) : c.key === 'group-unanswered' || c.key === 'regular-missing' ? c.items?.map((k) => tx(`papers.group.${k}` as TextKey))
      : c.key === 'opening-differs' ? c.items?.map((n) => fmt.money(Number(n)))
      : c.key === 'coverage-gap' ? c.items?.flatMap((d, i, all) => (i % 2 ? [] : [tx('papers.range', { from: fmt.day(d), to: fmt.day(all[i + 1]) })])) : c.items;
    const n = c.entryIds?.length ?? 0;
    const key = c.key === 'balance-differs' && c.amountCents === undefined ? 'balance-differs.two' : n === 1 && c.key !== 'duplicates' ? `${c.key}.one` : c.key;
    return tx(`papers.check.${key}` as TextKey, { account: f.facts.accounts.find((a) => a.id === c.accountId)?.label ?? '', day: fmt.day(c.day), amount: fmt.money(Math.abs(c.amountCents ?? 0)), count: n, items: items?.join('; ') ?? '', opening: items?.[0] ?? '', closing: items?.[1] ?? '' });
  };
}

function Draft({ id, url, f, mayWrite, mayPrint, pdf }: PartProps) {
  const tx = useText();
  const go = useNavigate();
  const qc = useQueryClient();
  const write = useWrite();
  const say = useCheckText(f);
  const [content, setContent] = useState<FilingContent>(f.content);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dirty = JSON.stringify(cleaned(content)) !== JSON.stringify(cleaned(f.content));
  useEffect(() => {
    if (!dirty) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', stay);
    return () => removeEventListener('beforeunload', stay);
  }, [dirty]);

  const blockers = f.checks.filter((c) => c.severity === 'blocker');
  const warnings = Map.groupBy(f.checks.filter((c) => c.severity === 'warning'), (c) => c.key);
  const save = async () => {
    const after = await api<FilingDetail>(url, { method: 'PATCH', body: { content: cleaned(content) }, ifMatch: f.version });
    qc.setQueryData(['guardianships', id, 'filings', f.id], after);
    return after;
  };
  const line = (c: PaperCheck) => {
    const to = checkLink(c, id);
    return <span>{say(c)}{to && <> <Link to={to}>{tx(`papers.go.${c.key}` as TextKey)}</Link></>}</span>;
  };
  return (
    <>
      <section className="section" aria-labelledby="offen">
        <h2 id="offen">{tx(blockers.length ? 'papers.open' : 'papers.open.none')}</h2>
        {blockers.length > 0 ? (
          <ul className="rows checks">
            {blockers.map((c, i) => <li key={i}><State tone={c.key === 'balance-differs' ? 'warn' : 'todo'}>{tx(`papers.point.${c.key}` as TextKey)}</State>{line(c)}</li>)}
          </ul>
        ) : <p><State tone="ok">{tx('papers.open.none.word')}</State></p>}
        {mayPrint && <div className="actions-row"><a className="btn" href={pdf} target="_blank" rel="noreferrer">{tx('papers.preview')}</a></div>}
      </section>

      <section className="section" aria-labelledby="text">
        <h2 id="text">{tx('papers.write')}</h2>
        <form onSubmit={(e) => { e.preventDefault(); void write.run(save, () => setSaved(true)); }} noValidate>
          <fieldset className="bare" disabled={!mayWrite}>
            <Editor f={f} content={content} onChange={(c) => { setContent(c); setSaved(false); }} />
          </fieldset>
          {mayWrite && <div className="actions-row"><button className={blockers.length ? 'btn btn-primary' : 'btn'} disabled={write.busy || !dirty} aria-busy={write.busy}>{tx('shell.save')}</button><span role="status">{saved && !dirty && <State tone="ok">{tx('papers.saved')}</State>}</span></div>}
        </form>
      </section>

      {mayWrite && (
        <section className="section" aria-labelledby="fertig">
          <h2 id="fertig">{tx('papers.finish')}</h2>
          {warnings.size > 0 && (
            <fieldset className="ticks">
              <legend>{tx('papers.warnings')}</legend>
              {[...warnings].map(([key, list]) => (
                <div className="warning" key={key}>
                  {list.map((c, i) => <p key={i}>{line(c)}</p>)}
                  <label><input type="checkbox" checked={seen.has(key)} onChange={(e) => setSeen((s) => { const n = new Set(s); if (e.target.checked) n.add(key); else n.delete(key); return n; })} /><span>{tx('papers.warning.ok')}</span><span className="sr-only">: {list.map(say).join(' ')}</span></label>
                </div>
              ))}
            </fieldset>
          )}
          <p className="paper-lead">{tx(blockers.length ? 'papers.finish.later' : 'papers.finish.what')}</p>
          <ErrorNote error={write.error} />
          <div className="actions-row">
            {blockers.length === 0 && <button className="btn btn-primary" disabled={write.busy || [...warnings.keys()].some((k) => !seen.has(k))} aria-busy={write.busy} onClick={() => void write.run(async () => { if (dirty) await save(); return api<FilingDetail>(`${url}/finalise`, { method: 'POST', body: { confirmedChecks: [...warnings.keys()] } }); }, (after) => qc.setQueryData(['guardianships', id, 'filings', f.id], after))}>{tx('papers.finalise')}</button>}
            {deleting ? <><button className="btn btn-danger" disabled={write.busy} onClick={() => void write.run(() => api(url, { method: 'DELETE' }), () => go(`/b/${id}/papiere`))}>{tx('papers.delete.sure')}</button><button className="btn btn-ghost" onClick={() => setDeleting(false)}>{tx('shell.cancel')}</button></> : <button className="btn btn-ghost" onClick={() => setDeleting(true)}>{tx('papers.delete')}</button>}
          </div>
        </section>
      )}
    </>
  );
}

// ---- A finished paper -----------------------------------------------------------------------------------------------

function Finished({ id, url, f, mayWrite, mayPrint, pdf }: PartProps) {
  const tx = useText();
  const fmt = useFormat();
  const go = useNavigate();
  const qc = useQueryClient();
  const write = useWrite();
  const [sheet, setSheet] = useState<'submit' | 'correct' | null>(null);
  const key = ['guardianships', id, 'filings', f.id];
  const post = (step: string, body?: object, then?: (after: FilingDetail) => void) => void write.run(() => api<FilingDetail>(`${url}/${step}`, { method: 'POST', body }), then ?? ((after) => { qc.setQueryData(key, after); setSheet(null); }));
  const submitted = f.status === 'submitted';
  const isAccount = f.kind === 'account' || f.kind === 'final_account';

  // The folder is made in the background; when its job ends, this page learns that it is there.
  const { data: jobs } = useJobs();
  const job = jobs?.find((j) => j.kind === 'filing_pack' && j.resultPath.endsWith(f.id));
  const packing = !!job && isActive(job);
  useEffect(() => {
    if (job?.status === 'done') void qc.invalidateQueries({ queryKey: ['guardianships', id, 'filings', f.id] });
  }, [job?.id, job?.status, qc, id, f.id]);

  function form(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    if (sheet === 'submit') post('submit', { submittedOn: String(d.get('submittedOn')), via: d.get('via') });
    else post('correct', { reason: String(d.get('reason')).trim() }, (after) => go(`/b/${id}/papiere/${after.id}`));
  }
  const own = f.facts.accounts.filter((a) => !a.selfManaged && a.kind !== 'cash');
  return (
    <>
      {submitted && <p className="paper-state"><State tone="ok">{tx('papers.submitted', { day: fmt.day(f.submittedOn), via: tx(`papers.via.${f.submittedVia!}`) })}</State></p>}
      <div className="actions-row paper-acts">
        {mayPrint && <a className={submitted ? 'btn' : 'btn btn-primary'} href={pdf} target="_blank" rel="noreferrer"><Printer size={20} aria-hidden />{tx('papers.print')}</a>}
        {mayWrite && <button className="btn" onClick={() => { write.clear(); setSheet('submit'); }}>{tx(submitted ? 'papers.submit.change' : 'papers.submit')}</button>}
      </div>
      {!sheet && <ErrorNote error={write.error} />}

      {!submitted && (
        <section className="section" aria-labelledby="umschlag">
          <h2 id="umschlag">{tx('papers.envelope')}</h2>
          <ul className="rows env">
            <li><b>{tx(isAccount ? 'papers.env.sheets' : `bt.paper.${f.kind}`)}</b><State tone="todo">{tx('papers.env.sign')}</State></li>
            {own.length > 0 && <li><b>{tx('papers.env.statements')}</b><State tone={own.every((a) => a.proven) ? 'ok' : 'todo'}>{tx(!own.every((a) => a.proven) ? 'papers.env.statements.check' : isAccount ? 'papers.env.statements.ok' : 'papers.env.statements.day', { from: fmt.day(f.coversFrom), to: fmt.day(f.coversTo) })}</State><small>{tx('papers.env.statements.why')}</small></li>}
            {f.facts.receipts > 0 && <li><b>{tx(f.facts.receipts === 1 ? 'papers.env.receipt' : 'papers.env.receipts', { n: f.facts.receipts })}</b><State tone="ok">{tx('papers.env.numbered')}</State></li>}
            {isAccount && f.facts.accounts.filter((a) => a.selfManaged).map((a) => <li key={a.id}><b>{a.label}</b><State tone="todo">{tx('papers.env.declaration')}</State></li>)}
            {f.facts.filledGroups.length > 0 && !isAccount && <li><b>{tx('papers.env.evidence')}</b><State tone="todo">{tx('papers.env.evidence.what')}</State></li>}
          </ul>
        </section>
      )}

      {isAccount && mayPrint && (
        <section className="section" aria-labelledby="mappe">
          <h2 id="mappe">{tx('papers.pack')}</h2>
          <p className="paper-lead">{tx('papers.pack.what')}</p>
          <div className="actions-row">
            {f.facts.packCreatedAt && <a className="btn" href={`/api/v1${url}/pack`}><Download size={20} aria-hidden />{tx('papers.pack.load', { when: fmt.dateTime(f.facts.packCreatedAt) })}</a>}
            {mayWrite && <button className="btn" disabled={packing || write.busy} aria-busy={packing} onClick={() => void write.run(() => api<Job>(`${url}/pack`, { method: 'POST' }), () => void qc.invalidateQueries({ queryKey: ['jobs'] }))}>{tx(packing ? 'papers.pack.busy' : f.facts.packCreatedAt ? 'papers.pack.again' : 'papers.pack.make')}</button>}
            <a className="btn btn-ghost" href={`/api/v1${url}/table.xlsx`}>{tx('papers.table')}</a>
          </div>
        </section>
      )}

      {mayWrite && (submitted ? (
        <section className="section" aria-labelledby="danach">
          <h2 id="danach">{tx('papers.after')}</h2>
          <ul className="rows papers">
            <li><b>{tx('papers.proof')}</b><State tone={f.hasProof ? 'ok' : 'todo'}>{tx(f.hasProof ? 'papers.proof.there' : 'papers.proof.none')}</State><small>{tx('papers.proof.hint')}</small>
              <label className="btn pick-file">{tx(f.hasProof ? 'papers.proof.replace' : 'papers.proof.add')}<input type="file" className="sr-only" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={write.busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void write.run(() => uploadFile<FilingDetail>(`${url}/proof`, file, {}), (after) => qc.setQueryData(key, after)); }} /></label></li>
            <li><b>{tx('papers.correct')}</b><span>{tx('papers.correct.what')}</span><button className="btn" onClick={() => { write.clear(); setSheet('correct'); }}>{tx('papers.correct.begin')}</button></li>
          </ul>
        </section>
      ) : (
        <section className="section" aria-labelledby="doch">
          <h2 id="doch">{tx('papers.reopen')}</h2>
          <p className="paper-lead">{tx('papers.reopen.what')}</p>
          <div className="actions-row"><button className="btn" disabled={write.busy} onClick={() => post('reopen')}>{tx('papers.reopen.do')}</button></div>
        </section>
      ))}

      <Sheet title={tx(sheet === 'correct' ? 'papers.correct' : 'papers.submit')} open={sheet !== null} onClose={() => setSheet(null)}>
        {sheet && (
          <form className="form paper-form" onSubmit={form} noValidate>
            {sheet === 'submit' ? (
              <>
                <Field label={tx('papers.submittedOn')} name="submittedOn" type="date" max={todayLocal()} defaultValue={f.submittedOn ?? todayLocal()} />
                <div className="field"><label htmlFor="paper-via">{tx('papers.via')}</label><select id="paper-via" name="via" className="select" defaultValue={f.submittedVia ?? 'post'}>{SUBMITTED_VIA.map((v) => <option key={v} value={v}>{tx(`papers.via.${v}`)}</option>)}</select></div>
                <p>{tx('papers.submit.what')}</p>
              </>
            ) : (
              <>
                <p>{tx('papers.correct.how')}</p>
                <Field label={tx('papers.reason')} hint={tx('papers.reason.hint')} name="reason" maxLength={500} autoComplete="off" />
              </>
            )}
            <ErrorNote error={write.error} />
            <div className="actions-row"><button className="btn btn-primary" disabled={write.busy} aria-busy={write.busy}>{tx(sheet === 'submit' ? 'papers.submit.do' : 'papers.correct.begin')}</button></div>
          </form>
        )}
      </Sheet>
    </>
  );
}
