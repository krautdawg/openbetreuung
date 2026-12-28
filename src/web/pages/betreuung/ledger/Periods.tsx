import { useState, type FormEvent } from 'react';
import type { Period } from '../../../../shared/betreuung/periods.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { ApiError, api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText } from '../../../lang/index.ts';
import { isLocked, useCaseId, type PageProps } from '../shared/case.ts';
import { State } from '../shared/figures.tsx';
import { Failed, mayWrite, usePeriods, useRefresh } from './data.tsx';
import './ledger.css';

/** /b/:id/zeitraeume The accounting years: only their last days are kept, so moving one regroups bookings and changes none. */
export function Periods({ me }: PageProps) {
  const id = useCaseId();
  const tx = useText();
  const f = useFormat();
  useTitle(tx('ledger.periods.title'));
  const periods = usePeriods(id);
  const write = mayWrite(me) && !isLocked(me);
  const [form, setForm] = useState<{ period?: Period } | null>(null);
  const [done, setDone] = useState('');
  const list = [...(periods.data ?? [])].reverse();
  return (
    <div className="page ledger">
      <PageHead title={tx('ledger.periods.title')} intro={tx('ledger.periods.intro')} actions={write && <button className="btn" onClick={() => setForm({})}>{tx('ledger.periods.add')}</button>} />
      <Failed error={periods.error} />
      <p role="status" className={done ? 'alert alert-ok' : 'sr-only'}>{done}</p>
      {periods.isPending && <div className="skeleton" />}
      {periods.isSuccess && !list.length && <div className="empty-state"><h2>{tx('ledger.periods.none')}</h2><p>{tx('ledger.periods.none.why')}</p></div>}
      {list.length > 0 && (
        <ul className="rows periods">
          {list.map((p) => (
            <li key={p.id}>
              <div className="split">
                <div>
                  <h2>{tx('ledger.range', { from: f.day(p.startsOn), to: f.day(p.endsOn) })}</h2>
                  <small>{tx(`ledger.periods.by.${p.setBy}`)}{p.courtLetterOn && `, ${tx('ledger.periods.letterOf', { day: f.day(p.courtLetterOn) })}`}</small>
                  {p.locked && <State tone="ok">{tx('ledger.periods.locked')}</State>}
                  {p.tooLong && <State tone="warn">{tx('ledger.periods.tooLong')}</State>}
                </div>
                {write && !p.locked && p.setBy !== 'end' && <button className="btn" onClick={() => setForm({ period: p })}>{tx('ledger.periods.change')}</button>}
              </div>
              <dl className="period-sums">
                {([['bt.sum.opening', p.sums.openingCents, false], ['bt.sum.income', p.sums.incomeCents, true], ['bt.sum.expenses', p.sums.expensesCents === null ? null : -p.sums.expensesCents, true], ['ledger.periods.closing', p.sums.closingCents, false]] as const).map(([key, cents, sign]) => (
                  <div key={key}><dt>{tx(key, { day: f.day(p.startsOn) })}</dt><dd>{cents === null ? tx('bt.unknown') : f.money(cents, sign)}</dd></div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
      {form && <PeriodForm guardianshipId={id} period={form.period} onClose={(message) => { setForm(null); setDone(message); }} />}
    </div>
  );
}

function PeriodForm({ guardianshipId, period, onClose }: { guardianshipId: string; period?: Period; onClose: (message: string) => void }) {
  const tx = useText();
  const refresh = useRefresh();
  const [endsOn, setEndsOn] = useState(period?.endsOn ?? '');
  const [court, setCourt] = useState(period ? period.setBy === 'court' : true);
  const [letter, setLetter] = useState(period?.courtLetterOn ?? '');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const path = `/guardianships/${guardianshipId}/periods`;
  async function run(work: () => Promise<string>) {
    setBusy(true);
    setError(null);
    try {
      const message = await work();
      await refresh();
      onClose(message);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = { endsOn, setBy: court ? 'court' : 'suggestion', courtLetterOn: court ? letter || null : null };
    void run(async () => {
      if (!period) await api(path, { method: 'POST', body });
      else {
        const { movedEntries, movedMarks } = await api<{ movedEntries: number; movedMarks: number }>(`${path}/${period.id}`, { method: 'PATCH', ifMatch: period.version, body });
        const said = [movedEntries && tx(movedEntries === 1 ? 'ledger.periods.moved.one' : 'ledger.periods.moved', { count: movedEntries }), movedMarks && tx('ledger.periods.movedMarks')].filter(Boolean);
        if (said.length) return said.join(' ');
      }
      return tx('ledger.saved');
    });
  };
  return (
    <Sheet title={tx(period ? 'ledger.periods.change' : 'ledger.periods.add')} open onClose={() => onClose('')}>
      <form className="form" onSubmit={submit}>
        <Failed error={error} />
        <Field label={tx('ledger.periods.day')} type="date" required value={endsOn} onChange={(e) => setEndsOn(e.target.value)} hint={tx('ledger.periods.dayHint')} error={error instanceof ApiError ? error.fieldError('endsOn') : undefined} />
        <label className="check"><input type="checkbox" checked={court} onChange={(e) => setCourt(e.target.checked)} />{tx('ledger.periods.court')}</label>
        {court && <Field label={tx('ledger.periods.letter')} type="date" value={letter} onChange={(e) => setLetter(e.target.value)} hint={tx('ledger.periods.letterHint')} />}
        <div className="actions-row">
          <button className="btn btn-primary" disabled={busy} aria-busy={busy}>{tx('shell.save')}</button>
          <button type="button" className="btn btn-ghost" onClick={() => onClose('')}>{tx('shell.cancel')}</button>
          {period && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void run(async () => { await api(`${path}/${period.id}`, { method: 'DELETE' }); return tx('ledger.periods.deleted'); })}>{tx('ledger.periods.delete')}</button>}
        </div>
      </form>
    </Sheet>
  );
}
