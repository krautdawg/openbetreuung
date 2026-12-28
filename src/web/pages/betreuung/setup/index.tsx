import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { RELATIONSHIPS, type Relationship } from '../../../../shared/betreuung/common.ts';
import { SETUP_STEPS, type Guardianship, type GuardianshipPatch } from '../../../../shared/betreuung/guardianships.ts';
import { isExempt } from '../../../../shared/betreuung/owed.ts';
import { addMonthsKeepDay } from '../../../../shared/dates.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText, type TextKey } from '../../../lang/index.ts';
import { COURT_FIELDS, ORDER_FIELDS, WARD_FIELDS } from '../case/fields.ts';
import { changes, Choice, DueText, ErrorNote, Fields, isOpen, Law, useAct, useCase, useDuties, useDutyTitle } from '../case/parts.tsx';
import { AccountSetup } from '../ledger/AccountSetup.tsx';
import { isLocked, useGuardianships, type PageProps } from '../shared/case.ts';
import { State } from '../shared/figures.tsx';

const NEW = '/betreuungen/neu';
const mayWrite = ({ me }: PageProps) => me.permissions.guardianships === 'write';

/** /betreuungen: every guardianship with its next deadline, or the way to the first one. */
export function Guardianships({ me }: PageProps) {
  const tx = useText();
  const dutyTitle = useDutyTitle();
  const { data, isPending, enabled, isError } = useGuardianships(me);
  useTitle(tx('case.list.title'));
  const add = <Link className="btn btn-primary" to={NEW}><Plus size={20} aria-hidden />{tx('case.setup.title')}</Link>;
  if (!enabled) return <div className="page"><PageHead title={tx('case.list.title')} /></div>;
  if (isError) return <div className="page"><PageHead title={tx('case.list.title')} /><p role="alert">{tx('shell.failed')}</p></div>;
  if (isPending) return null;
  if (!data.length) return <div className="page"><PageHead title={tx('case.list.empty')} intro={tx('case.list.emptyIntro')} />{mayWrite({ me }) && add}</div>;
  return (
    <div className="page">
      <PageHead title={tx('case.list.title')} actions={mayWrite({ me }) && add} />
      <ul className="rows list-cases">
        {data.map((g) => (
          <li key={g.id} className="duty">
            <b>{g.personName}</b>
            {g.fileNumber && <span>{g.fileNumber}</span>}
            {g.status === 'setup' ? <State tone="todo">{tx('case.status.setup')}</State> : g.status !== 'active' ? <span>{tx(`case.status.${g.status}`)}</span> : null}
            {g.nextDuty && <span>{tx('case.list.next', { duty: dutyTitle(g.nextDuty) })} <DueText d={g.nextDuty} /></span>}
            {g.balanceState && <State tone={g.balanceState === 'match' ? 'ok' : g.balanceState === 'differs' ? 'warn' : 'todo'}>{tx(`case.balance.${g.balanceState}`)}</State>}
            <Link className="btn" to={g.status === 'setup' ? `${NEW}?id=${g.id}` : `/b/${g.id}`} aria-label={`${tx(g.status === 'setup' ? 'case.list.resume' : 'case.list.open')}: ${g.personName}`}>{tx(g.status === 'setup' ? 'case.list.resume' : 'case.list.open')}<ChevronRight size={18} aria-hidden /></Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

type StepKey = (typeof SETUP_STEPS)[number];
interface StepProps { g: Guardianship; go: (to: StepKey) => void; back: ReactNode }

/** /betreuungen/neu: one question per step, each answer saved at once; `?id=` resumes at the first question without an answer. */
export function SetupWizard({ me }: PageProps) {
  const tx = useText();
  const navigate = useNavigate();
  const [query, setQuery] = useSearchParams();
  const id = query.get('id');
  const { data: g, isError } = useCase(isLocked(me) ? null : id);
  useTitle(tx('case.setup.title'));
  // A new question starts at the top, for the eyes and for a screen reader.
  const heading = useRef<HTMLParagraphElement>(null);
  const shown = query.get('frage');
  useEffect(() => {
    if (!shown) return;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [shown]);

  if (isLocked(me) || !mayWrite({ me })) return <div className="page"><PageHead title={tx('case.setup.title')} intro={isLocked(me) ? undefined : tx('case.setup.noRight')} /></div>;
  if (isError) return <div className="page"><PageHead title={tx('case.setup.title')} /><p role="alert">{tx('shell.failed')}</p></div>;
  if (id && !g) return null;

  const steps = SETUP_STEPS.filter((s) => s !== 'accounts' || g?.includesAssets !== false);
  const asked = steps.find((s) => s === query.get('frage'));
  const step: StepKey = !g ? 'person' : (asked ?? steps.find((s) => !g.setupSteps.find((x) => x.key === s)!.done) ?? 'result');
  const go = (to: StepKey, of = g?.id) => setQuery({ ...(of ? { id: of } : {}), frage: to });
  const before = steps[steps.indexOf(step) - 1];
  const back = before && <button type="button" className="btn btn-ghost" onClick={() => go(before)}>{tx('case.setup.back')}</button>;
  const name = g ? `${g.person.firstName} ${g.person.lastName}` : '';
  const props = g && { g, back, go: (to: StepKey) => go(to) };

  return (
    <div className="page setup">
      <p className="setup-step" ref={heading} tabIndex={-1}>{tx('case.setup.step', { n: steps.indexOf(step) + 1, total: steps.length })}</p>
      {/* A new question is a new page for screen readers and for what was typed. */}
      <div key={`${id}-${step}`}>
        <PageHead title={tx(`case.setup.${step}.title`, { name })} intro={tx(`case.setup.${step}.intro`, { name })} />
        {step === 'person' || !props ? <PersonStep g={g} go={go} /> : step === 'relationship' ? <RelationshipStep {...props} /> : step === 'assets' ? <AssetsStep {...props} /> : step === 'court_orders' ? <OrdersStep {...props} /> : step === 'court' ? <CourtStep {...props} /> : step === 'result' ? <ResultStep {...props} /> : (
          <><AccountSetup guardianshipId={props.g.id} onDone={() => void navigate(`/b/${props.g.id}`)} /><div className="actions-row">{back}<Link className="btn" to={`/b/${props.g.id}`}>{tx('case.setup.later')}</Link></div></>
        )}
      </div>
      {g?.status === 'setup' && <p className="setup-saved">{tx('case.setup.saved')}</p>}
    </div>
  );
}

function Next({ busy, back, label = 'case.setup.next' }: { busy: boolean; back?: ReactNode; label?: TextKey }) {
  const tx = useText();
  return <div className="actions-row"><button className="btn btn-primary" aria-busy={busy} disabled={busy}>{tx(label)}</button>{back}</div>;
}
const save = (g: Guardianship, body: GuardianshipPatch) => (Object.keys(body).length ? api<Guardianship>(`/guardianships/${g.id}`, { method: 'PATCH', body, ifMatch: g.version }) : Promise.resolve(g));

function PersonStep({ g, go }: { g?: Guardianship; go: (to: StepKey, id?: string) => void }) {
  const act = useAct();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body = changes(e.currentTarget, WARD_FIELDS, g);
    void act.run(() => (g ? save(g, body) : api<Guardianship>('/guardianships', { method: 'POST', body })), (r) => go('relationship', r.id));
  }
  return (
    <form className="form case-form" onSubmit={submit} noValidate>
      <Fields fields={WARD_FIELDS} g={g} error={act.error} />
      <ErrorNote error={act.error} shown={WARD_FIELDS.map((f) => f.name)} />
      <Next busy={act.busy} />
    </form>
  );
}

/** A question with one answer: saved with "Weiter", which waits for an answer. */
function Question({ options, legend, start, busy, back, error, onSubmit, children }: { options: Parameters<typeof Choice>[0]['options']; legend: string; start: string | null; busy: boolean; back: ReactNode; error: ReturnType<typeof useAct>['error']; onSubmit: (value: string, form: HTMLFormElement) => void; children?: (value: string | null) => ReactNode }) {
  const tx = useText();
  const [value, setValue] = useState(start);
  const [empty, setEmpty] = useState(false);
  return (
    <form className="form case-form" noValidate onSubmit={(e) => { e.preventDefault(); if (value === null) setEmpty(true); else onSubmit(value, e.currentTarget); }}>
      <Choice legend={legend} name="answer" options={options} value={value} onChange={(v) => { setValue(v); setEmpty(false); }} />
      {children?.(value)}
      {empty && <p className="error" role="alert">{tx('case.setup.choose')}</p>}
      <ErrorNote error={error} />
      <Next busy={busy} back={back} />
    </form>
  );
}

function RelationshipStep({ g, go, back }: StepProps) {
  const tx = useText();
  const act = useAct();
  return <Question legend={tx('case.setup.relationship.legend')} options={RELATIONSHIPS.map((r) => ({ value: r, label: tx(`bt.relationship.${r}`) }))} start={g.relationship} busy={act.busy} back={back} error={act.error} onSubmit={(v) => void act.run(() => save(g, { relationship: v as Relationship }), () => go('assets'))} />;
}

function AssetsStep({ g, go, back }: StepProps) {
  const tx = useText();
  const act = useAct();
  const options = [{ value: 'true', label: tx('case.setup.assets.yes') }, { value: 'false', label: tx('case.setup.assets.no') }];
  return <Question legend={tx('case.setup.assets.legend')} options={options} start={g.includesAssets === null ? null : String(g.includesAssets)} busy={act.busy} back={back} error={act.error} onSubmit={(v) => void act.run(() => save(g, { includesAssets: v === 'true' }), () => go('court_orders'))} />;
}

function OrdersStep({ g, go, back }: StepProps) {
  const tx = useText();
  const act = useAct();
  const byLaw = isExempt({ relationship: g.relationship, courtExemptOn: null, exemptionLiftedOn: null }, todayLocal());
  // Only what can still differ: a daughter needs no exemption from the court, and without assets there is no account at all.
  const fields = ORDER_FIELDS.filter((f) => (f.name === 'initialReportRequestedOn' ? g.relationship !== 'none' : g.includesAssets !== false && (f.name === 'courtExemptOn' ? !byLaw : f.name === 'exemptionLiftedOn' ? byLaw : f.name !== 'balanceScope')));
  const known = fields.some((f) => { const v = g[f.name as keyof Guardianship]; return v !== null && v !== 1; });
  const answered = g.setupSteps.find((s) => s.key === 'court_orders')!.done;
  const options = [{ value: 'no', label: tx('case.setup.court_orders.no') }, { value: 'yes', label: tx('case.setup.court_orders.yes') }];
  return (
    <Question
      legend={tx('case.setup.court_orders.legend')} options={options} start={known ? 'yes' : answered ? 'no' : null} busy={act.busy} back={back} error={act.error}
      onSubmit={(v, form) => {
        const none = Object.fromEntries(fields.filter((f) => f.name !== 'overviewIntervalYears' && g[f.name as keyof Guardianship] !== null).map((f) => [f.name, null]));
        const body = v === 'yes' ? changes(form, fields, g) : { ...none, ...(g.overviewIntervalYears > 1 ? { overviewIntervalYears: 1 } : {}) };
        void act.run(() => save(g, { ...body, courtOrdersAnswered: true }), () => go('court'));
      }}
    >
      {(v) => v === 'yes' && <Fields fields={fields} g={g} error={act.error} />}
    </Question>
  );
}

function CourtStep({ g, go, back }: StepProps) {
  const tx = useText();
  const act = useAct();
  const f = useFormat();
  const { data: duties } = useDuties(g.id);
  const filed = duties?.find((d) => d.ruleKey === 'inventory')?.doneOn ?? null;
  const started = g.booksFrom === null ? null : g.booksFrom === g.effectiveOn ? 'new' : 'running';
  const [since, setSince] = useState(started);
  const [handedIn, setHandedIn] = useState<string | null>(started === 'running' ? 'yes' : null);
  const [effective, setEffective] = useState(g.effectiveOn ?? '');
  const [missing, setMissing] = useState<string>();
  const fields = COURT_FIELDS.filter((x) => ['courtName', 'fileNumber', 'land'].includes(x.name));
  const later = since === 'running' && (g.includesAssets === false || handedIn === 'yes');
  if (!duties) return null;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const booksFrom = later ? String(data.get('booksFrom')) : effective;
    const inventoryOn = later && g.includesAssets ? String(data.get('inventoryOn')) : null;
    const gap = !effective ? 'effectiveOn' : !since ? 'since' : since === 'running' && g.includesAssets && !handedIn ? 'handedIn' : !booksFrom ? 'booksFrom' : inventoryOn === '' ? 'inventoryOn' : undefined;
    setMissing(gap);
    if (gap) return;
    const body = { ...changes(e.currentTarget, fields, g), effectiveOn: effective, booksFrom };
    void act.run(async () => {
      await save(g, body);
      // The day of the hand-in is what lets the books begin later; taken back, the inventory is owed again.
      if (g.includesAssets && inventoryOn !== filed) {
        const d = duties?.find((x) => x.ruleKey === 'inventory');
        await api(`/guardianships/${g.id}/duties/inventory/once`, { method: 'PUT', body: { courtDueOn: d?.origin === 'court' ? d.dueOn : null, courtLetterOn: d?.courtLetterOn ?? null, note: d?.note ?? null, notNeededReason: null, doneOn: inventoryOn } });
      }
    }, () => go('result'));
  }
  const need = (key: string) => (missing === key ? tx('case.setup.needed') : act.error?.fieldError(key));
  return (
    <form className="form case-form" onSubmit={submit} noValidate>
      <Fields fields={fields} g={g} error={act.error} />
      <Field label={tx('case.f.effectiveOn')} hint={tx('case.h.effectiveOn')} name="effectiveOn" type="date" max={todayLocal()} value={effective} onChange={(e) => setEffective(e.target.value)} error={need('effectiveOn')} />
      <Choice legend={tx('case.setup.court.since')} name="since" value={since} onChange={setSince} options={[{ value: 'new', label: tx('case.setup.court.new'), hint: tx('case.setup.court.newHint') }, { value: 'running', label: tx('case.setup.court.running'), hint: tx('case.setup.court.runningHint') }]} />
      {need('since') && <p className="error" role="alert">{need('since')}</p>}
      {since === 'running' && g.includesAssets && <Choice legend={tx('case.setup.court.handedIn')} name="handedIn" value={handedIn} onChange={setHandedIn} options={[{ value: 'yes', label: tx('case.setup.court.handedInYes') }, { value: 'no', label: tx('case.setup.court.handedInNo') }]} />}
      {need('handedIn') && <p className="error" role="alert">{need('handedIn')}</p>}
      {later && g.includesAssets && <Field label={tx('case.setup.court.inventoryOn')} name="inventoryOn" type="date" max={todayLocal()} defaultValue={filed ?? ''} error={need('inventoryOn')} />}
      {later && <Field label={tx('case.f.booksFrom')} hint={tx('case.h.booksFrom')} name="booksFrom" type="date" defaultValue={g.booksFrom !== g.effectiveOn ? (g.booksFrom ?? '') : ''} error={need('booksFrom')} />}
      {since === 'running' && handedIn === 'no' && g.includesAssets && <p>{effective ? tx('case.setup.court.fromStart', { day: f.day(effective) }) : tx('case.setup.court.fromStartOpen')}</p>}
      <ErrorNote error={act.error} shown={['effectiveOn', 'booksFrom', ...fields.map((x) => x.name)]} />
      <Next busy={act.busy} back={back} />
    </form>
  );
}

const STEP_OF: Record<string, StepKey> = { relationship: 'relationship', includesAssets: 'assets', effectiveOn: 'court', booksFrom: 'court' };

function ResultStep({ g, go, back }: StepProps) {
  const tx = useText();
  const f = useFormat();
  const act = useAct();
  const navigate = useNavigate();
  const { data: duties } = useDuties(g.id);
  const assets = g.includesAssets === true;
  if (!duties) return null;
  const first = act.error?.problem.errors?.[0]?.field;
  return (
    <form className="case-form" onSubmit={(e) => { e.preventDefault(); void act.run(() => api(`/guardianships/${g.id}/activate`, { method: 'POST' }), () => (assets ? go('accounts') : void navigate(`/b/${g.id}`))); }}>
      <ul className="rows">
        {g.owed.filter((p) => p.when !== 'end').map((p) => {
          const d = duties.find((x) => x.ruleKey === p.key);
          return (
            <li key={p.key}>
              <b>{tx(`bt.paper.${p.kind}`)}</b>
              <span>{tx(`case.paper.${p.kind as 'inventory' | 'initial_report' | 'annual_report' | 'account' | 'overview'}`)}</span>
              {d && (isOpen(d) ? <span>{p.when === 'yearly' ? tx('case.setup.result.first') : ''} <DueText d={d} /></span> : <State tone="ok">{tx('case.done', { day: f.day(d.doneOn) })}</State>)}
              <small><Law law={p.law} url={p.url} /></small>
            </li>
          );
        })}
      </ul>
      {assets && <p className="case-note">{tx(g.exempt ? 'case.setup.result.exempt' : 'case.setup.result.notExempt')} <Law law="§ 1859 BGB" url="https://www.gesetze-im-internet.de/bgb/__1859.html" /></p>}
      <p className="case-note">{tx('case.setup.result.court')}</p>
      {g.booksFrom && <p className="case-note">{tx('case.setup.result.year', { from: f.day(g.booksFrom), next: f.day(addMonthsKeepDay(g.booksFrom, 12)) })}</p>}
      <ErrorNote error={act.error} />
      {first && STEP_OF[first] && <p><button type="button" className="btn" onClick={() => go(STEP_OF[first]!)}>{tx('case.setup.toMissing')}</button></p>}
      {g.status === 'setup' ? <Next busy={act.busy} back={back} label={assets ? 'case.setup.result.confirm' : 'case.setup.result.finish'} /> : <div className="actions-row">{assets ? <button type="button" className="btn btn-primary" onClick={() => go('accounts')}>{tx('case.setup.next')}</button> : <Link className="btn btn-primary" to={`/b/${g.id}`}>{tx('case.list.open')}</Link>}{back}</div>}
    </form>
  );
}
