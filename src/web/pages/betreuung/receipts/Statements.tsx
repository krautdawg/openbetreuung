import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { Range } from '../../../../shared/betreuung/figures.ts';
import type { Period } from '../../../../shared/betreuung/periods.ts';
import type { Coverage, Statement } from '../../../../shared/betreuung/statements.ts';
import { periodEnd, minDate } from '../../../../shared/dates.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api, uploadFile, type ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useText } from '../../../lang/index.ts';
import { State } from '../shared/figures.tsx';
import { centsIn, checkSize, dayIn, DeleteButton, Failure, Pick, PickFile, useAct, useSpan } from './parts.tsx';

type Task = { account: Account; file?: File; existing?: Statement; gap?: Range };

/** The bank's statements per account, the days without one, and balances typed or counted by hand. */
export function Statements({ guardianshipId, write }: { guardianshipId: string; write: boolean }) {
  const tx = useText();
  const base = `/guardianships/${guardianshipId}`;
  const [periodId, setPeriodId] = useState('');
  const [task, setTask] = useState<Task>();
  const span = useSpan();
  const accounts = useQuery<Account[], ApiError>({ queryKey: ['accounts', guardianshipId], queryFn: () => api(`${base}/accounts`) });
  const statements = useQuery<Statement[], ApiError>({ queryKey: ['statements', guardianshipId], queryFn: () => api(`${base}/statements`) });
  const periods = useQuery<Period[], ApiError>({ queryKey: ['periods', guardianshipId], queryFn: () => api(`${base}/periods`) });
  const coverage = useQuery<Coverage, ApiError>({ queryKey: ['coverage', guardianshipId, periodId], placeholderData: (prev) => prev, queryFn: () => api(`${base}/statements/coverage${periodId ? `?periodId=${periodId}` : ''}`) });

  const failed = accounts.error ?? statements.error ?? coverage.error;
  if (failed) return <Failure error={failed} />;
  if (!accounts.data || !statements.data || !coverage.data) return <div className="skeleton" style={{ height: 240, marginTop: 'var(--s-6)' }} aria-busy="true" />;
  const { from } = coverage.data;
  const period = periods.data?.find((p) => p.startsOn === from);
  const today = todayLocal();
  const shown = periods.data?.filter((p) => p.startsOn <= today) ?? [];
  const list = accounts.data.filter((a) => !a.selfManaged && (a.closedOn === null || a.closedOn >= from) && (!period || a.trackedFrom <= period.endsOn));

  return (
    <section aria-labelledby="ev-statements">
      <h2 id="ev-statements">{tx('evidence.statements.title')}</h2>
      <p>{tx('evidence.statements.intro')}</p>
      {period && shown.length > 1 && (
        <div className="ev-period"><Pick label={tx('evidence.period')} value={period.id} onChange={(e) => setPeriodId(e.target.value)}>{shown.map((p) => <option key={p.id} value={p.id}>{span(p.startsOn, p.endsOn)}</option>)}</Pick></div>
      )}
      {!list.length && <div className="empty-state"><h3>{tx('evidence.accounts.none')}</h3><p>{tx('evidence.accounts.none.hint')}</p></div>}
      {list.map((a) => (
        <AccountBlock key={a.id} account={a} write={write} onTask={setTask} guardianshipId={guardianshipId}
          gaps={coverage.data.accounts.find((c) => c.accountId === a.id)?.missing}
          rows={statements.data.filter((s) => s.accountId === a.id && s.coversTo >= from && (!period || (s.coversFrom ?? s.coversTo) <= period.endsOn))} />
      ))}
      {task && <StatementSheet guardianshipId={guardianshipId} task={task} onClose={() => setTask(undefined)} />}
    </section>
  );
}

function AccountBlock({ guardianshipId, account: a, rows, gaps, write, onTask }: { guardianshipId: string; account: Account; rows: Statement[]; gaps: Range[] | undefined; write: boolean; onTask: (t: Task) => void }) {
  const tx = useText();
  const fmt = useFormat();
  const span = useSpan();
  const cash = a.kind === 'cash';
  const id = `ev-account-${a.id}`;
  return (
    <section className="account-block" aria-labelledby={id}>
      <div className="account-head">
        <h3 id={id}>{a.label}</h3>
        {gaps && (gaps.length ? <State tone="todo">{tx('evidence.gap', { days: gaps.map((g) => span(g.from, g.to)).join(', ') })}</State> : <State tone="ok">{tx('evidence.complete')}</State>)}
      </div>
      <ul className="rows ev-rows compact">
        {rows.length === 0 && <li><span className="what">{tx(cash ? 'evidence.count.none' : 'evidence.statements.none')}</span></li>}
        {rows.map((s) => (
          <li key={s.id}>
            <span className="what">
              {s.fileName
                ? <a className="open" href={`/api/v1/guardianships/${guardianshipId}/statements/${s.id}/file?inline=true`} target="_blank" rel="noreferrer">{span(s.coversFrom!, s.coversTo)}</a>
                : <b>{fmt.day(s.coversTo)}</b>}
              <small>{s.fileName ?? tx(`evidence.source.${s.source}`)}</small>
            </span>
            <span className="side">
              <span className="n">{fmt.money(s.closingCents)}</span>
              {write && !s.locked && s.source !== 'import' && <button type="button" className="btn" aria-label={tx('evidence.changeNamed', { label: `${a.label}, ${fmt.day(s.coversTo)}` })} onClick={() => onTask({ account: a, existing: s })}>{tx('evidence.change')}</button>}
            </span>
          </li>
        ))}
      </ul>
      {write && (
        <div className="acts">
          {!cash && <PickFile only="application/pdf" label={tx('evidence.statement.upload')} name={tx('evidence.statement.uploadNamed', { label: a.label })} onFile={(file) => onTask({ account: a, file, gap: gaps?.[0] })} />}
          <button type="button" className={cash ? 'btn' : 'btn btn-ghost'} aria-label={tx(cash ? 'evidence.count.addNamed' : 'evidence.balance.addNamed', { label: a.label })} onClick={() => onTask({ account: a })}>{tx(cash ? 'evidence.count.add' : 'evidence.balance.add')}</button>
        </div>
      )}
    </section>
  );
}

function StatementSheet({ guardianshipId, task: { account, file, existing, gap }, onClose }: { guardianshipId: string; task: Task; onClose: () => void }) {
  const tx = useText();
  const { busy, error, act } = useAct();
  const base = `/guardianships/${guardianshipId}`;
  const cash = account.kind === 'cash';
  const ranged = !!file || existing?.source === 'statement';
  const title = tx(cash ? 'evidence.count.add' : ranged ? 'evidence.statement.one' : 'evidence.balance.add');
  // One month of the gap, as most banks print it; the hint asks to compare it with the paper.
  const guess = gap && { from: gap.from, to: minDate(gap.to, periodEnd(gap.from, 1)) };
  const cents = existing?.closingCents;

  return (
    <Sheet title={title} open onClose={onClose}>
      <form className="ev-form" noValidate onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        void act(async () => {
          const coversTo = dayIn(f, 'coversTo');
          const coversFrom = ranged ? dayIn(f, 'coversFrom') : undefined;
          const closingCents = centsIn(f, 'closingCents') * (f.get('minus') === 'on' ? -1 : 1);
          if (existing) return api(`${base}/statements/${existing.id}`, { method: 'PATCH', ifMatch: existing.version, body: { coversFrom, coversTo, closingCents } });
          if (!file) return api(`${base}/statements`, { method: 'POST', body: { accountId: account.id, on: coversTo, closingCents, source: cash ? 'count' : 'typed' } });
          checkSize(file);
          return uploadFile(`${base}/accounts/${account.id}/statements`, file, { coversFrom, coversTo, closingCents: String(closingCents) });
        }, onClose);
      }}>
        <p>{account.label}{(file?.name ?? existing?.fileName) && <><br /><small className="muted">{file?.name ?? existing?.fileName}</small></>}</p>
        <Failure error={error} shown={['coversFrom', 'coversTo', 'on', 'closingCents']} />
        <div className={ranged ? 'form-row' : undefined}>
          {ranged && <Field label={tx('evidence.coversFrom')} name="coversFrom" type="date" defaultValue={existing?.coversFrom ?? guess?.from ?? ''} error={error?.fieldError('coversFrom')} />}
          <Field label={tx(cash ? 'evidence.count.on' : ranged ? 'evidence.coversTo' : 'evidence.balance.on')} name="coversTo" type="date" defaultValue={existing?.coversTo ?? guess?.to ?? ''} error={error?.fieldError('coversTo') ?? error?.fieldError('on')} />
        </div>
        {guess && <p className="hint">{tx('evidence.guess')}</p>}
        <MoneyField label={tx(cash ? 'evidence.count.amount' : 'evidence.closing')} name="closingCents" defaultCents={cents === undefined ? undefined : Math.abs(cents)} hint={tx(cash ? 'evidence.count.hint' : 'evidence.closing.hint')} error={error?.fieldError('closingCents')} />
        {!cash && <label className="check"><input type="checkbox" name="minus" defaultChecked={(cents ?? 0) < 0} />{tx('evidence.minus')}</label>}
        <div className="acts">
          <button className="btn btn-primary" disabled={busy} aria-busy={busy}>{tx('shell.save')}</button>
          {existing && <DeleteButton label={tx('evidence.delete')} busy={busy} onDelete={() => void act(() => api(`${base}/statements/${existing.id}`, { method: 'DELETE' }), onClose)} />}
        </div>
      </form>
    </Sheet>
  );
}
