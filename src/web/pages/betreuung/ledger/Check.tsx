import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { BalanceCheck, Cause } from '../../../../shared/betreuung/figures.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useText } from '../../../lang/index.ts';
import { CheckWord, Stroke } from '../shared/figures.tsx';
import { Failed, useRefresh } from './data.tsx';

export type Check = BalanceCheck['accounts'][number];

/** The missing amount first, then the likely causes, then where to settle each (DESIGN.md). */
export function Difference({ guardianshipId, account, check, onOpen, onAccount }: { guardianshipId: string; account: Account; check: Check; onOpen: (id: string) => void; onAccount: () => void }) {
  const tx = useText();
  const f = useFormat();
  const cash = account.kind === 'cash';
  const d = check.differenceCents ?? 0;
  const base = `/b/${guardianshipId}`;
  /** Where the cause is settled: the bookings, the import, the list or the account. */
  function action(c: Cause) {
    if (c.key === 'transfer_half') return <Link className="btn" to="?open=transfer">{tx('ledger.cause.show')}</Link>;
    if (c.key === 'proposals') return <Link className="btn" to="?status=proposed">{tx('ledger.cause.show')}</Link>;
    if (c.key === 'pending_skipped' || c.key === 'import_gap') return <Link className="btn" to={`${base}/import/${account.id}`}>{tx('ledger.cause.import')}</Link>;
    if (c.key === 'opening_gap') return <button className="btn" onClick={onAccount}>{tx('ledger.cause.account')}</button>;
    return c.entryIds.map((id, i) => <button key={id} className="btn" onClick={() => onOpen(id)}>{c.entryIds.length > 1 ? tx('ledger.cause.nth', { n: i + 1 }) : tx('ledger.cause.show')}</button>);
  }
  return (
    <section className="review" aria-labelledby="difference">
      <h2 id="difference">{d ? tx(d > 0 ? (cash ? 'ledger.diff.cashMore' : 'ledger.diff.more') : cash ? 'ledger.diff.cashLess' : 'ledger.diff.less', { amount: f.money(Math.abs(d)) }) : tx('bt.check.contradiction')}</h2>
      <p>{d ? tx(cash ? 'ledger.diff.cashDay' : 'ledger.diff.day', { day: f.day(check.day), computed: f.money(check.computedCents ?? 0), declared: f.money(check.declaredCents ?? 0) }) : tx('ledger.diff.two', { day: f.day(check.day), amounts: [...new Set(check.declared.map((x) => f.money(x.cents)))].join(' / ') })}</p>
      {d !== 0 && !check.causes.length && <p className="quiet">{tx('ledger.diff.noCause')}</p>}
      {!d && <Link className="btn" to={`${base}/belege`}>{tx('ledger.diff.statements')}</Link>}
      {check.causes.length > 0 && (
        <ul className="asks">
          {check.causes.map((c) => (
            <li key={`${c.key}${c.from}${c.entryIds[0]}`}>
              <div><b>{tx(`ledger.cause.${c.key}`)}</b><small>{tx(`ledger.cause.${c.key}.why`, { amount: f.money(Math.abs(c.amountCents ?? d)), from: f.day(c.from), to: f.day(c.to), count: c.entryIds.length })}</small></div>
              <div className="acts">{action(c)}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The addition of the days on screen, in view at all times: what the bookings give beside what the bank says. */
export function SumBar({ account, check, from, income, expenses }: { account: Account; check: Check; from: string; income: number; expenses: number }) {
  const tx = useText();
  const f = useFormat();
  if (check.computedCents === null) return null;
  const cash = account.kind === 'cash';
  return (
    <section className="sumbar" aria-label={tx('ledger.sum.label')} data-state={check.state}>
      <dl>
        <div><dt>{tx('bt.sum.opening', { day: f.day(from) })}</dt><dd>{f.money(check.computedCents - income - expenses)}</dd></div>
        <div><dt>{tx('bt.sum.income')}</dt><dd>{f.money(income, true)}</dd></div>
        <div><dt>{tx('bt.sum.expenses')}</dt><dd>{f.money(expenses, true)}</dd></div>
        <div className="res"><dt>{tx('bt.sum.closing', { day: f.day(check.day) })}</dt><dd><Stroke cents={check.computedCents} state={check.state} draw /></dd></div>
        {check.declaredCents !== null && check.state === 'differs' && <div><dt>{tx(cash ? 'ledger.sum.counted' : 'ledger.sum.bank')}</dt><dd>{f.money(check.declaredCents)}</dd></div>}
      </dl>
      <CheckWord check={check} cash={cash} />
    </section>
  );
}

/** Balance printed on the statement, or the cash counted: the second number of the check. */
export function BalanceForm({ guardianshipId, account, day, onClose }: { guardianshipId: string; account: Account; day: string; onClose: () => void }) {
  const tx = useText();
  const refresh = useRefresh();
  const cash = account.kind === 'cash';
  const [on, setOn] = useState(cash ? todayLocal() : day);
  const [cents, setCents] = useState<number | null>(null);
  const [minus, setMinus] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/guardianships/${guardianshipId}/statements`, { method: 'POST', body: { accountId: account.id, on, closingCents: minus && cents ? -cents : cents, source: cash ? 'count' : 'typed' } });
      await refresh();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet title={tx(cash ? 'ledger.balance.count' : 'ledger.balance.enter')} open onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Failed error={error} />
        <p className="quiet">{tx(cash ? 'ledger.balance.countHint' : 'ledger.balance.enterHint', { account: account.label })}</p>
        <Field label={tx('ledger.form.day')} type="date" required value={on} onChange={(e) => setOn(e.target.value)} />
        <MoneyField label={tx('ledger.balance.amount')} name="closing" onCents={setCents} />
        {!cash && <label className="check"><input type="checkbox" checked={minus} onChange={(e) => setMinus(e.target.checked)} />{tx('ledger.account.minus')}</label>}
        <div className="actions-row"><button className="btn btn-primary" disabled={busy || cents === null} aria-busy={busy}>{tx('shell.save')}</button><button type="button" className="btn btn-ghost" onClick={onClose}>{tx('shell.cancel')}</button></div>
      </form>
    </Sheet>
  );
}
