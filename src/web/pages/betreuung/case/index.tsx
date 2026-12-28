import { useState, type FormEvent, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ALLOWANCE_MODES, ALLOWANCE_PAYERS, BALANCE_SCOPES, END_REASONS, RELATIONSHIPS } from '../../../../shared/betreuung/common.ts';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { BetreuungSettings } from '../../../../shared/betreuung/duties.ts';
import type { Guardianship } from '../../../../shared/betreuung/guardianships.ts';
import { addDays, addMonthsKeepDay } from '../../../../shared/dates.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { AgentFactorHint } from '../../../components/SecondFactor.tsx';
import { api, ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText } from '../../../lang/index.ts';
import { useCaseId, type PageProps } from '../shared/case.ts';
import { State } from '../shared/figures.tsx';
import { COURT_FIELDS, GUARDIAN_FIELDS, INFORMED_FIELDS, ORDER_FIELDS, WARD_FIELDS } from './fields.ts';
import { CaseForm, Choice, ErrorNote, useAct, useCase, useDuties, type FieldDef } from './parts.tsx';

const one = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(', ');

/** /b/:id/angaben: every answer of the setup and the rest, reminders, agent access, and the end of the office. */
export function CaseDetails({ me }: PageProps) {
  const id = useCaseId();
  const tx = useText();
  const f = useFormat();
  const { data: g, isError } = useCase(id);
  useTitle(tx('case.details.title'));
  if (isError) return <div className="page"><p role="alert">{tx('shell.failed')}</p></div>;
  if (!g) return null;
  const p = g.person;
  const locked = me.permissions.guardianships !== 'write' || g.status === 'closed';
  const yesNo = [{ value: 'true', label: tx('case.yes') }, { value: 'false', label: tx('case.no') }];
  const empty = tx('case.details.empty');
  const tasks: FieldDef[] = [
    { name: 'relationship', kind: 'select', options: RELATIONSHIPS.map((r) => ({ value: r, label: tx(`bt.relationship.${r}`) })) },
    { name: 'includesAssets', kind: 'select', options: yesNo, hint: 'case.h.includesAssets' },
    { name: 'taskAreas', kind: 'lines', hint: 'case.h.taskAreas' }, { name: 'consentReservation', kind: 'area', hint: 'case.h.consentReservation' },
  ];
  const orders: FieldDef[] = [...ORDER_FIELDS, { name: 'balanceScope', kind: 'select', options: BALANCE_SCOPES.map((s) => ({ value: s, label: tx(`case.scope.${s}`) })), hint: 'case.h.balanceScope' }];
  const money: FieldDef[] = [
    { name: 'pocketMoneyCents', kind: 'money' }, { name: 'pocketMoneyAgreedOn', kind: 'date' },
    { name: 'allowanceMode', kind: 'select', options: ALLOWANCE_MODES.map((m) => ({ value: m, label: tx(`case.allowance.${m}`) })), hint: 'case.h.allowanceMode' },
    { name: 'allowancePayer', kind: 'select', options: ALLOWANCE_PAYERS.map((m) => ({ value: m, label: tx(`case.payer.${m}`) })), hint: 'case.h.allowancePayer' },
    { name: 'allowanceFirstClaimedOn', kind: 'date', hint: 'case.h.allowanceFirstClaimedOn' },
  ];
  const form = (fields: FieldDef[]) => <CaseForm key={g.version} g={g} fields={fields} disabled={locked} />;
  return (
    <div className="page">
      <PageHead title={tx('case.details.title')} intro={tx(locked ? (g.status === 'closed' ? 'case.details.closed' : 'case.details.reader') : 'case.details.intro')} />
      <div className="folds">
        <Fold title={tx('case.details.person')} line={one(`${p.firstName} ${p.lastName}`, p.birthDate && f.day(p.birthDate), p.street, [p.postalCode, p.city].filter(Boolean).join(' '))}>{form(WARD_FIELDS)}</Fold>
        <Fold title={tx('case.details.court')} line={one(g.courtName, g.fileNumber, g.effectiveOn && tx('case.details.since', { day: f.day(g.effectiveOn) })) || empty}>{form(COURT_FIELDS)}</Fold>
        <Fold title={tx('case.details.tasks')} line={one(g.relationship && tx(`bt.relationship.${g.relationship}`), g.includesAssets !== null && tx(g.includesAssets ? 'case.details.assets' : 'case.details.noAssets')) || empty}>{form(tasks)}</Fold>
        <Fold title={tx('case.details.orders')} line={tx(g.exempt ? 'case.details.exempt' : 'case.details.notExempt')}>{form(orders)}{g.exemptionLiftedOn && !locked && <StartLedger g={g} />}</Fold>
        <Fold title={tx('case.details.money')} line={tx(`case.allowance.${g.allowanceMode}`)}>{form(money)}</Fold>
        <Fold title={tx('case.details.guardian')} line={one(g.guardianName, g.guardianStreet, [g.guardianPostalCode, g.guardianCity].filter(Boolean).join(' ')) || empty}>{form(GUARDIAN_FIELDS)}</Fold>
        <Fold title={tx('case.details.informed')} line={g.informedOn ? tx('case.done', { day: f.day(g.informedOn) }) : (g.informedNotReason ?? empty)}><p className="case-lead">{tx('case.details.informed.why')}</p>{form(INFORMED_FIELDS)}</Fold>
        <SettingsFolds me={me} />
        {g.status !== 'setup' && <Fold title={tx('case.end.title')} line={g.endOn ? tx(`case.end.line.${g.status === 'closed' ? 'closed' : 'ended'}`, { reason: tx(`case.end.${g.endReason!}`), day: f.day(g.endOn) }) : tx('case.end.none')}>{me.permissions.guardianships === 'write' ? <Ending g={g} /> : <p>{tx('case.details.reader')}</p>}</Fold>}
      </div>
      <p className="case-note"><Link to={`/b/${id}/daten`}>{tx('case.details.data')}</Link></p>
    </div>
  );
}

function Fold({ title, line, children }: { title: string; line: string; children: ReactNode }) {
  return <details className="fold"><summary><h2>{title}</h2><p>{line}</p><ChevronDown size={22} aria-hidden /></summary><div className="fold-body">{children}</div></details>;
}

/** After the court lifted the exemption an account is owed: bookings begin the day after the last overview or on the day itself. */
function StartLedger({ g }: { g: Guardianship }) {
  const tx = useText();
  const f = useFormat();
  const act = useAct();
  const { data: duties } = useDuties(g.id);
  const { data: accounts } = useQuery({ queryKey: ['guardianships', g.id, 'accounts'], queryFn: () => api<Account[]>(`/guardianships/${g.id}/accounts`), retry: false });
  const without = accounts?.filter((a) => a.ledgerFrom === null && a.closedOn === null && a.kind !== 'care_home') ?? [];
  if (!without.length) return null;
  const last = duties?.filter((d) => d.ruleKey === 'overview' && d.doneOn).map((d) => d.occurrence).sort().at(-1);
  const lifted = g.exemptionLiftedOn!;
  const start = (from: string) => void act.run(async () => {
    // The account covers whole periods, so one has to end the day before; until then the overview counts.
    if (from === lifted && lifted > g.booksFrom!) await api(`/guardianships/${g.id}/periods`, { method: 'POST', body: { endsOn: addDays(lifted, -1) } }).catch((e: unknown) => { if (!(e instanceof ApiError && e.problem.type.endsWith('/period-exists'))) throw e; });
    for (const a of without) await api(`/guardianships/${g.id}/accounts/${a.id}`, { method: 'PATCH', body: { ledgerFrom: from }, ifMatch: a.version });
  });
  return (
    <div className="case-form case-note">
      <p>{tx('case.ledger.offer', { accounts: without.map((a) => a.label).join(', ') })}</p>
      <div className="actions-row">
        <button className="btn" disabled={act.busy} onClick={() => start(last ? addDays(last, 1) : g.booksFrom!)}>{tx('case.ledger.from', { day: f.day(last ? addDays(last, 1) : g.booksFrom) })}</button>
        {lifted > (last ? addDays(last, 1) : g.booksFrom!) && <button className="btn" disabled={act.busy} onClick={() => start(lifted)}>{tx('case.ledger.split', { day: f.day(lifted) })}</button>}
      </div>
      <ErrorNote error={act.error} />
    </div>
  );
}

/** Reminders and agent access hold for every guardianship of this installation. */
function SettingsFolds({ me }: PageProps) {
  const tx = useText();
  const qc = useQueryClient();
  const act = useAct();
  const { data: s } = useQuery({ queryKey: ['betreuung-settings'], queryFn: () => api<BetreuungSettings>('/betreuung-settings') });
  const [bad, setBad] = useState(false);
  if (!s) return null;
  const mayWrite = me.permissions.settings === 'write';
  const change = (body: object) => void act.run(() => api<BetreuungSettings>('/betreuung-settings', { method: 'PATCH', body, ifMatch: s.version }), (r) => qc.setQueryData(['betreuung-settings'], r));
  function reminders(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const days = String(data.get('days')).split(/[\s,;]+/).filter(Boolean).map(Number);
    const wrong = days.length > 5 || days.some((d) => !Number.isInteger(d) || d < 0 || d > 365);
    setBad(wrong);
    if (!wrong) change({ reminderMail: data.get('mail') === 'on', reminderDays: days });
  }
  return (
    <>
      <Fold title={tx('case.remind.title')} line={s.reminderMail && s.reminderDays.length ? tx('case.remind.on', { days: s.reminderDays.join(', ') }) : tx('case.remind.off')}>
        <form className="form case-form" onSubmit={reminders} noValidate key={s.version}>
          <p>{tx('case.remind.intro')}</p>
          <fieldset className="form" disabled={!mayWrite}>
            <div className="answers"><label><input type="checkbox" name="mail" defaultChecked={s.reminderMail} /><span>{tx('case.remind.mail')}</span></label></div>
            <Field label={tx('case.remind.days')} hint={tx('case.remind.days.hint')} name="days" defaultValue={s.reminderDays.join(', ')} error={bad ? tx('case.remind.days.bad') : undefined} />
            <ErrorNote error={act.error} />
            {mayWrite && <div className="actions-row"><button className="btn" disabled={act.busy} aria-busy={act.busy}>{tx('shell.save')}</button></div>}
          </fieldset>
        </form>
      </Fold>
      <Fold title={tx('case.agents.title')} line={tx(s.agentsEnabled ? 'case.agents.on' : 'case.agents.off')}>
        <div className="form case-form">
          <p>{tx('case.agents.what')}</p>
          <p>{tx('case.agents.data')}</p>
          <p>{tx('case.agents.limits')}</p>
          {!s.agentsEnabled && <AgentFactorHint me={me} />}
          <ErrorNote error={act.error} />
          {mayWrite ? <div className="actions-row"><button className="btn" disabled={act.busy} aria-busy={act.busy} onClick={() => change({ agentsEnabled: !s.agentsEnabled })}>{tx(s.agentsEnabled ? 'case.agents.turnOff' : 'case.agents.turnOn')}</button></div> : <p>{tx('case.details.reader')}</p>}
        </div>
      </Fold>
    </>
  );
}

/** Active: enter the end. Ended: take it back or close. Closed: open again with a reason. */
function Ending({ g }: { g: Guardianship }) {
  const tx = useText();
  const f = useFormat();
  const act = useAct();
  const [reason, setReason] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const post = (path: string, body: object = {}) => void act.run(() => api(`/guardianships/${g.id}/${path}`, { method: 'POST', body }));
  const read = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const data = new FormData(e.currentTarget); return (k: string) => String(data.get(k) ?? '').trim() || null; };

  if (g.status === 'active') return (
    <form className="form case-form" noValidate onSubmit={(e) => { const v = read(e); setEmpty(!reason); if (reason) post('end', { reason, endOn: v('endOn') ?? '', knownOn: v('knownOn') }); }}>
      <Choice legend={tx('case.end.reason')} name="reason" value={reason} onChange={setReason} options={END_REASONS.map((r) => ({ value: r, label: tx(`case.end.${r}`), hint: tx(`case.end.${r}.hint`) }))} />
      {empty && <p className="error" role="alert">{tx('case.setup.choose')}</p>}
      <Field label={tx('case.end.on')} hint={tx('case.end.on.hint')} name="endOn" type="date" max={todayLocal()} error={act.error?.fieldError('endOn')} />
      <Field label={tx('case.end.known')} hint={tx('case.end.known.hint')} name="knownOn" type="date" max={todayLocal()} error={act.error?.fieldError('knownOn')} />
      <ErrorNote error={act.error} shown={['endOn', 'knownOn']} />
      <div className="actions-row"><button className="btn" disabled={act.busy} aria-busy={act.busy}>{tx('case.end.enter')}</button></div>
    </form>
  );
  if (g.status === 'ended') return (
    <form className="form case-form" noValidate onSubmit={(e) => { const v = read(e); post('close', { certificateReturnedOn: v('certificateReturnedOn'), deleteAfter: v('deleteAfter') }); }}>
      <p>{tx('case.end.next')} <Link to={`/b/${g.id}/fristen`}>{tx('nav.duties')}</Link></p>
      <Field label={tx('case.f.certificateReturnedOn')} hint={tx('case.h.certificateReturnedOn')} name="certificateReturnedOn" type="date" max={todayLocal()} defaultValue={g.certificateReturnedOn ?? ''} error={act.error?.fieldError('certificateReturnedOn')} />
      <Field label={tx('case.f.deleteAfter')} hint={tx('case.h.deleteAfter')} name="deleteAfter" type="date" defaultValue={g.deleteAfter ?? addMonthsKeepDay(g.endOn!, 120)} error={act.error?.fieldError('deleteAfter')} />
      <ErrorNote error={act.error} shown={['certificateReturnedOn', 'deleteAfter']} />
      <div className="actions-row"><button className="btn" disabled={act.busy} aria-busy={act.busy}>{tx('case.end.close')}</button><button type="button" className="btn btn-ghost" disabled={act.busy} onClick={() => post('undo-end')}>{tx('case.end.undo')}</button></div>
    </form>
  );
  return (
    <form className="form case-form" noValidate onSubmit={(e) => { const v = read(e); post('reopen', { reason: v('reason') ?? '' }); }}>
      <State tone="ok">{tx('case.end.isClosed')}</State>
      {g.deleteAfter && <p>{tx('case.end.deleteOn', { day: f.day(g.deleteAfter) })}</p>}
      <Field label={tx('case.end.reopenReason')} name="reason" error={act.error?.fieldError('reason')} autoComplete="off" />
      <ErrorNote error={act.error} shown={['reason']} />
      <div className="actions-row"><button className="btn" disabled={act.busy} aria-busy={act.busy}>{tx('case.end.reopen')}</button></div>
    </form>
  );
}
