import { useState, type FormEvent } from 'react';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import { ACCOUNT_KINDS, type AccountKind } from '../../../../shared/betreuung/common.ts';
import { addDays } from '../../../../shared/dates.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { ApiError, api } from '../../../lib/api.ts';
import { useText } from '../../../lang/index.ts';
import { Failed, useRefresh } from './data.tsx';

// shortcut: the shares families have; any other one goes through the API until somebody needs it here.
const SHARES = ['1/1', '1/2', '1/3', '2/3', '1/4', '3/4'] as const;

/** An account that takes over from a closed one: same bank and IBAN, from the next day, with the balance of the last one. */
export const successorOf = (a: Account): Partial<Account> => ({ kind: a.kind, label: a.label, bankName: a.bankName, iban: a.iban, number: a.number, holder: a.holder, blocked: a.blocked, openingCents: a.balanceCents ?? 0, trackedFrom: addDays(a.closedOn!, 1) });

/** Add an account, or change one (`account`). The share is fixed: it stands in papers. */
export function AccountForm({ guardianshipId, account, start = {}, onDone, onSuccessor }: { guardianshipId: string; account?: Account; start?: Partial<Account>; onDone: (a: Account | null) => void; onSuccessor?: (a: Partial<Account>) => void }) {
  const tx = useText();
  const refresh = useRefresh();
  const from = account ?? start;
  const [kind, setKind] = useState<AccountKind>(from.kind ?? 'current');
  const [minus, setMinus] = useState((from.openingCents ?? 0) < 0);
  const [selfManaged, setSelfManaged] = useState(from.selfManaged ?? false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const fieldError = (name: string) => (error instanceof ApiError ? error.fieldError(name) : undefined);
  const path = `/guardianships/${guardianshipId}/accounts`;

  async function run(work: () => Promise<Account | null>) {
    setBusy(true);
    setError(null);
    try {
      const a = await work();
      await refresh();
      onDone(a);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const word = (name: string) => String(d.get(name) ?? '').trim() || null;
    const cents = Number(d.get('openingCents') || NaN);
    const fields = {
      label: word('label') ?? '', bankName: word('bankName'), iban: word('iban'), number: word('number'), holder: word('holder'), blocked: word('blocked') ?? 'unknown',
      openingEvidence: word('openingEvidence'), openingCents: minus ? -cents : cents, trackedFrom: word('trackedFrom') ?? undefined,
    };
    const [shareNum, shareDen] = (word('share') ?? '1/1').split('/').map(Number);
    void run(() => account
      ? api<Account>(`${path}/${account.id}`, { method: 'PATCH', ifMatch: account.version, body: { ...fields, ...(d.has('ledgerFrom') ? { ledgerFrom: word('ledgerFrom') } : {}), closedOn: word('closedOn') } })
      : api<Account>(path, { method: 'POST', body: { ...fields, kind, shareNum, shareDen, selfManaged } }));
  }

  const cash = kind === 'cash';
  return (
    <form className="form" onSubmit={submit}>
      <Failed error={error} />
      {!account && (
        <label className="field"><span className="label">{tx('ledger.account.kind')}</span>
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as AccountKind)}>{ACCOUNT_KINDS.map((k) => <option key={k} value={k}>{tx(`bt.account.${k}`)}</option>)}</select>
        </label>
      )}
      <Field label={tx('ledger.account.label')} name="label" required maxLength={80} defaultValue={from.label ?? ''} error={fieldError('label')} hint={tx('ledger.account.labelHint')} />
      {!cash && (
        <>
          <Field label={tx('ledger.account.bank')} name="bankName" maxLength={120} defaultValue={from.bankName ?? ''} />
          <Field label={tx('ledger.account.iban')} name="iban" autoComplete="off" spellCheck={false} defaultValue={from.iban ?? ''} error={fieldError('iban')} />
          <Field label={tx('ledger.account.number')} name="number" maxLength={40} defaultValue={from.number ?? ''} />
          <Field label={tx('ledger.account.holder')} name="holder" maxLength={160} defaultValue={from.holder ?? ''} />
          {!account && (
            <label className="field"><span className="label">{tx('ledger.account.share')}</span>
              <select className="select" name="share" defaultValue="1/1">{SHARES.map((s) => <option key={s} value={s}>{s === '1/1' ? tx('ledger.account.whole') : s}</option>)}</select>
              <span className="hint">{tx('ledger.account.shareHint')}</span>
            </label>
          )}
          <label className="field"><span className="label">{tx('ledger.account.blocked')}</span>
            <select className="select" name="blocked" defaultValue={from.blocked ?? 'unknown'}>{(['unknown', 'yes', 'no'] as const).map((b) => <option key={b} value={b}>{tx(`ledger.account.blocked.${b}`)}</option>)}</select>
            <span className="hint">{tx('ledger.account.blockedHint')}</span>
          </label>
        </>
      )}
      <MoneyField label={tx('ledger.account.opening')} name="openingCents" defaultCents={from.openingCents === undefined ? undefined : Math.abs(from.openingCents)} error={fieldError('openingCents')} hint={tx(cash ? 'ledger.account.openingCashHint' : 'ledger.account.openingHint')} />
      {!cash && <label className="check"><input type="checkbox" checked={minus} onChange={(e) => setMinus(e.target.checked)} />{tx('ledger.account.minus')}</label>}
      <Field label={tx('ledger.account.trackedFrom')} name="trackedFrom" type="date" defaultValue={from.trackedFrom ?? ''} error={fieldError('trackedFrom')} hint={account ? undefined : tx('ledger.account.trackedFromHint')} />
      <Field label={tx('ledger.account.evidence')} name="openingEvidence" maxLength={300} defaultValue={from.openingEvidence ?? ''} hint={tx('ledger.account.evidenceHint')} />
      {!account && !cash && kind !== 'care_home' && <label className="check"><input type="checkbox" checked={selfManaged} onChange={(e) => setSelfManaged(e.target.checked)} />{tx('ledger.account.selfManaged')}</label>}
      {!account && <p className="quiet">{tx('ledger.account.ledgerNote')}</p>}
      {account && (
        <>
          {account.kind !== 'care_home' && !account.selfManaged && <Field label={tx('ledger.account.ledgerFrom')} name="ledgerFrom" type="date" defaultValue={account.ledgerFrom ?? ''} error={fieldError('ledgerFrom')} hint={tx('ledger.account.ledgerFromHint')} />}
          <Field label={tx('ledger.account.closedOn')} name="closedOn" type="date" defaultValue={account.closedOn ?? ''} error={fieldError('closedOn')} hint={tx('ledger.account.closedOnHint')} />
        </>
      )}
      <div className="actions-row">
        <button className="btn btn-primary" aria-busy={busy} disabled={busy}>{tx(account ? 'shell.save' : 'ledger.account.add')}</button>
        <button type="button" className="btn btn-ghost" onClick={() => onDone(null)}>{tx('shell.cancel')}</button>
        {account?.closedOn && onSuccessor && <button type="button" className="btn" onClick={() => onSuccessor(successorOf(account))}>{tx('ledger.account.successor')}</button>}
        {account && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void run(async () => { await api(`${path}/${account.id}`, { method: 'DELETE' }); return null; })}>{tx('ledger.account.delete')}</button>}
      </div>
    </form>
  );
}
