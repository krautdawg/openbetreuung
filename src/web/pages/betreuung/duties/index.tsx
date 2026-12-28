import { useState, type FormEvent } from 'react';
import { CalendarDays, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { IN_FINAL_ACCOUNT, type Duty } from '../../../../shared/betreuung/duties.ts';
import { ASK_FIRST, TELL_AT_ONCE } from '../../../../shared/betreuung/law.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText } from '../../../lang/index.ts';
import { DueText, ErrorNote, isOpen, Law, OriginText, useAct, useCase, useDuties, useDutyTitle } from '../case/parts.tsx';
import { useCaseId, type PageProps } from '../shared/case.ts';
import { State } from '../shared/figures.tsx';

const keyOf = (d: Duty) => `${d.ruleKey}/${d.occurrence}`;

/** /b/:id/fristen: what is due, who set the date, and what the court must hear at once. */
export function Duties({ me }: PageProps) {
  const id = useCaseId();
  const tx = useText();
  const { data: g } = useCase(id);
  const { data, isError } = useDuties(id);
  const [edit, setEdit] = useState<Duty | 'new' | null>(null);
  useTitle(tx('nav.duties'));
  const mayWrite = me.permissions.guardianships === 'write' && g?.status !== 'closed';
  const open = data?.filter(isOpen) ?? [];
  const settled = data?.filter((d) => !isOpen(d)) ?? [];
  const row = (d: Duty) => <Row key={keyOf(d)} d={d} base={`/b/${id}`} onEdit={mayWrite && d.ruleKey !== 'deletion_review' ? () => setEdit(d) : undefined} />;
  return (
    <div className="page">
      <PageHead
        title={tx('nav.duties')} intro={tx('case.duties.intro')}
        actions={<>
          <a className="btn" href={`/api/v1/guardianships/${id}/calendar.ics`} download="Fristen.ics"><CalendarDays size={20} aria-hidden />{tx('case.duties.calendar')}</a>
          {mayWrite && <button className="btn" onClick={() => setEdit('new')}><Plus size={20} aria-hidden />{tx('case.duties.add')}</button>}
        </>}
      />
      {isError && <p role="alert">{tx('shell.failed')}</p>}
      {data && (open.length ? <ul className="rows" aria-label={tx('case.duties.open')}>{open.map(row)}</ul> : <p className="case-lead">{tx('case.duties.none')}</p>)}
      {settled.length > 0 && <details className="done-list"><summary>{tx('case.duties.settled', { count: settled.length })}</summary><ul className="rows">{settled.map(row)}</ul></details>}

      <section className="case-section" aria-labelledby="sofort">
        <h2 id="sofort">{tx('case.now.title')}</h2>
        <p className="case-lead">{tx('case.now.intro')}</p>
        <ul className="rows tell">{TELL_AT_ONCE.map((t) => <li key={t.key}><span>{tx(`case.now.${t.key}`)}</span><small><Law law={t.law} url={t.url} /></small></li>)}</ul>
      </section>
      <section className="case-section" aria-labelledby="vorher">
        <h2 id="vorher">{tx('case.first.title')}</h2>
        <p className="case-lead">{tx('case.first.intro')}</p>
        <ul className="rows tell">{ASK_FIRST.map((t) => <li key={t.key}><span>{tx(`case.first.${t.key}`)}</span><small><Law law={t.law} url={t.url} /></small></li>)}</ul>
        <AsOf asOf={ASK_FIRST[0].asOf} />
      </section>

      <Sheet title={edit === 'new' ? tx('case.duties.add') : tx('case.duty.edit')} open={edit !== null} onClose={() => setEdit(null)}>
        {edit === 'new' ? <OwnDuty id={id} onDone={() => setEdit(null)} /> : edit && <MarkForm key={keyOf(edit)} id={id} d={edit} closing={g?.endReason === 'guardian_change'} onDone={() => setEdit(null)} />}
      </Sheet>
    </div>
  );
}

function AsOf({ asOf }: { asOf: string }) {
  const tx = useText();
  const f = useFormat();
  return <p className="case-note">{tx('case.first.end', { day: f.day(asOf) })}</p>;
}

function Row({ d, base, onEdit }: { d: Duty; base: string; onEdit?: () => void }) {
  const tx = useText();
  const f = useFormat();
  const title = useDutyTitle()(d);
  return (
    <li className="duty">
      <b>{d.filingId ? <Link to={`${base}/papiere/${d.filingId}`}>{title}</Link> : title}{d.subject && `: ${d.subject}`}{/^\d{4}-/.test(d.occurrence) && !['bank_export', 'own'].includes(d.ruleKey) && <span className="muted"> {tx('case.duty.for', { day: f.day(d.occurrence) })}</span>}</b>
      {d.doneOn ? <State tone="ok">{tx('case.done', { day: f.day(d.doneOn) })}</State> : d.notNeededReason ? <span>{tx('case.duty.notNeeded', { reason: d.notNeededReason === IN_FINAL_ACCOUNT ? tx('case.duty.inFinalAccount') : d.notNeededReason })}</span> : <DueText d={d} />}
      {d.amountCents !== null && <span>{tx('case.duty.amount', { amount: f.money(d.amountCents) })}</span>}
      {isOpen(d) && d.hint && <span>{tx(`case.hint.${d.hint}`)}</span>}
      <OriginText d={d} />
      {d.note && <p className="remark">{d.note}</p>}
      {onEdit && <button className="btn" onClick={onEdit} aria-label={`${tx('case.duty.enter')}: ${title}`}>{tx('case.duty.enter')}</button>}
    </li>
  );
}

const day = (data: FormData, name: string) => String(data.get(name) ?? '') || null;
const words = (data: FormData, name: string) => String(data.get(name) ?? '').trim() || null;

/** What a person knows about a deadline: the date in the letter, done, not needed, a note. */
function MarkForm({ id, d, closing, onDone }: { id: string; d: Duty; closing: boolean; onDone: () => void }) {
  const tx = useText();
  const act = useAct();
  const title = useDutyTitle()(d);
  const [state, setState] = useState(d.notNeededReason ? 'not' : d.doneOn && d.id ? 'done' : 'open');
  const court = d.origin === 'court' && d.ruleKey !== 'review';
  const own = d.ruleKey === 'own';
  // The paper itself says when it was handed in; here it can only be marked by hand.
  const byPaper = !!d.doneOn && !!d.filingId;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const body = { courtDueOn: day(data, 'courtDueOn'), courtLetterOn: day(data, 'courtLetterOn'), note: words(data, 'note'), doneOn: state === 'done' ? (day(data, 'doneOn') ?? todayLocal()) : null, notNeededReason: state === 'not' ? words(data, 'notNeededReason') ?? '' : null };
    void act.run(() => api(`/guardianships/${id}/duties/${keyOf(d)}`, { method: 'PUT', body }), onDone);
  }
  return (
    <form className="form case-form" onSubmit={submit} noValidate>
      <p><b>{title}</b> <DueText d={d} /></p>
      <Field label={tx(own ? 'case.duty.dueOn' : 'case.duty.courtDueOn')} hint={own ? undefined : tx('case.duty.courtDueOn.hint')} name="courtDueOn" type="date" defaultValue={court || own ? d.dueOn : ''} error={act.error?.fieldError('courtDueOn')} />
      {!own && <Field label={tx('case.duty.courtLetterOn')} name="courtLetterOn" type="date" defaultValue={d.courtLetterOn ?? ''} error={act.error?.fieldError('courtLetterOn')} />}
      {!byPaper && (
        <div className="field">
          <label htmlFor="duty-state">{tx('case.duty.state')}</label>
          <select id="duty-state" className="select" value={state} onChange={(e) => setState(e.target.value)}>
            <option value="open">{tx('case.duty.state.open')}</option><option value="done">{tx('case.duty.state.done')}</option><option value="not">{tx('case.duty.state.not')}</option>
          </select>
        </div>
      )}
      {state === 'done' && !byPaper && <Field label={tx('case.duty.doneOn')} name="doneOn" type="date" max={todayLocal()} defaultValue={d.doneOn ?? todayLocal()} error={act.error?.fieldError('doneOn')} />}
      {state === 'not' && <Field label={tx('case.duty.reason')} hint={tx('case.duty.reason.hint')} name="notNeededReason" defaultValue={d.notNeededReason ?? ''} error={act.error?.fieldError('notNeededReason')} />}
      <Note value={d.note} />
      <ErrorNote error={act.error} shown={['courtDueOn', 'courtLetterOn', 'doneOn', 'notNeededReason']} />
      <div className="actions-row">
        <button className="btn btn-primary" aria-busy={act.busy} disabled={act.busy}>{tx('shell.save')}</button>
        {closing && d.ruleKey === 'account' && isOpen(d) && <button type="button" className="btn" disabled={act.busy} onClick={() => void act.run(() => api(`/guardianships/${id}/duties/${keyOf(d)}`, { method: 'PUT', body: { courtDueOn: court ? d.dueOn : null, courtLetterOn: d.courtLetterOn, note: d.note, doneOn: null, notNeededReason: IN_FINAL_ACCOUNT } }), onDone)}>{tx('case.duty.toFinalAccount')}</button>}
        {own && d.id && <button type="button" className="btn btn-danger" disabled={act.busy} onClick={() => void act.run(() => api(`/guardianships/${id}/duties/${d.id}`, { method: 'DELETE' }), onDone)}>{tx('case.delete')}</button>}
      </div>
    </form>
  );
}

function OwnDuty({ id, onDone }: { id: string; onDone: () => void }) {
  const tx = useText();
  const act = useAct();
  return (
    <form className="form case-form" noValidate onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); void act.run(() => api(`/guardianships/${id}/duties`, { method: 'POST', body: { title: words(data, 'title') ?? '', dueOn: day(data, 'dueOn') ?? '', note: words(data, 'note') } }), onDone); }}>
      <Field label={tx('case.duty.title')} hint={tx('case.duty.title.hint')} name="title" error={act.error?.fieldError('title')} autoComplete="off" />
      <Field label={tx('case.duty.dueOn')} name="dueOn" type="date" error={act.error?.fieldError('dueOn')} />
      <Note value={null} />
      <ErrorNote error={act.error} shown={['title', 'dueOn']} />
      <div className="actions-row"><button className="btn btn-primary" aria-busy={act.busy} disabled={act.busy}>{tx('shell.save')}</button></div>
    </form>
  );
}

function Note({ value }: { value: string | null }) {
  const tx = useText();
  return <div className="field"><label htmlFor="duty-note">{tx('case.duty.note')}</label><textarea id="duty-note" name="note" className="textarea" maxLength={500} defaultValue={value ?? ''} /></div>;
}
