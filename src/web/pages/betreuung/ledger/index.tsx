import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Paperclip } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { Entry } from '../../../../shared/betreuung/entries.ts';
import type { BalanceCheck } from '../../../../shared/betreuung/figures.ts';
import { addDays, addMonths, maxDate, minDate } from '../../../../shared/dates.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api } from '../../../lib/api.ts';
import { localeOf, useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText } from '../../../lang/index.ts';
import { isLocked, useCaseId, type PageProps } from '../shared/case.ts';
import { State, Stroke } from '../shared/figures.tsx';
import { AccountForm } from './AccountForm.tsx';
import { BalanceForm, Difference, SumBar, type Check } from './Check.tsx';
import { EntryForm } from './EntryForm.tsx';
import { EntrySheet } from './EntrySheet.tsx';
import { filterOf, Waiting, WAITING, type WaitingKind } from './Waiting.tsx';
import { Failed, mayWrite, useAccounts, useEntries, usePeriods, wordsOf } from './data.tsx';
import './ledger.css';

export { Periods } from './Periods.tsx';

/** /b/:id/buchungen/:accountId? One account with its bookings and its check, or one kind of open question over all accounts (?status=proposed, ?open=…). */
export function Ledger({ me }: PageProps) {
  const id = useCaseId();
  const { accountId } = useParams();
  const [params, setParams] = useSearchParams();
  const tx = useText();
  const accounts = useAccounts(id);
  const write = mayWrite(me) && !isLocked(me);
  const [entryForm, setEntryForm] = useState<{ entry?: Entry } | null>(null);
  const [accountForm, setAccountForm] = useState<{ account?: Account; start?: Partial<Account> } | null>(null);
  const [counting, setCounting] = useState(false);

  const list = accounts.data ?? [];
  const account = list.find((a) => a.id === accountId) ?? list.find((a) => a.ledgerFrom && !a.closedOn) ?? list[0];
  const kind: WaitingKind | undefined = params.get('status') === 'proposed' ? 'proposed' : WAITING.find((k) => k === params.get('open'));
  const title = kind ? tx('nav.entries') : (account?.label ?? tx('nav.entries'));
  useTitle(title);
  const opened = params.get('buchung');
  const show = (entryId: string | null) => setParams((p) => { if (entryId) p.set('buchung', entryId); else p.delete('buchung'); return p; }, { replace: !!opened });
  const canBook = write && list.some((a) => a.ledgerFrom);

  return (
    <div className="page ledger">
      <PageHead title={title} actions={write && accounts.isSuccess && (
        <>
          {canBook && <button className={kind ? 'btn' : 'btn btn-primary'} onClick={() => setEntryForm({})}>{tx('ledger.form.new')}</button>}
          {!kind && account?.ledgerFrom && account.kind !== 'cash' && <Link className="btn" to={`/b/${id}/import/${account.id}`}>{tx('ledger.import')}</Link>}
          {!kind && account && !account.selfManaged && <button className="btn" onClick={() => setCounting(true)}>{tx(account.kind === 'cash' ? 'ledger.balance.count' : 'ledger.balance.enter')}</button>}
        </>
      )} />
      <Failed error={accounts.error} />
      {accounts.isPending && <div className="skeleton" />}
      {accounts.isSuccess && (
        <nav className="switch" aria-label={tx('ledger.switch')}>
          {list.map((a) => <Link key={a.id} to={`/b/${id}/buchungen/${a.id}`} aria-current={!kind && a.id === account?.id ? 'page' : undefined}>{a.label}{a.closedOn && <small>{tx('ledger.closed')}</small>}</Link>)}
          {write && <button className="linklike tap" onClick={() => setAccountForm({})}>{tx('ledger.account.new')}</button>}
        </nav>
      )}
      {accounts.isSuccess && !list.length && <div className="empty-state"><h2>{tx('ledger.empty')}</h2><p>{tx('ledger.empty.why')}</p>{write && <button className="btn btn-primary" onClick={() => setAccountForm({})}>{tx('ledger.account.new')}</button>}</div>}

      {kind && <OpenQuestions id={id} current={kind} />}
      {kind && <Waiting key={kind} guardianshipId={id} kind={kind} accounts={list} write={write} onOpen={show} />}
      {!kind && account && <AccountSheet key={account.id} id={id} account={account} accounts={list} write={write} onOpen={show} onAccount={() => setAccountForm({ account })} />}

      {opened && !entryForm && accounts.isSuccess && <EntrySheet guardianshipId={id} entryId={opened} accounts={list} write={write} onClose={() => show(null)} onOpen={show} onEdit={(entry) => setEntryForm({ entry })} />}
      {entryForm && <EntryForm guardianshipId={id} accounts={list} accountId={(account?.ledgerFrom ? account : list.find((a) => a.ledgerFrom))?.id ?? ''} entry={entryForm.entry} onClose={(saved) => { if (saved && entryForm.entry) show(saved); setEntryForm(null); }} />}
      {counting && account && <BalanceForm guardianshipId={id} account={account} day={addDays(`${todayLocal().slice(0, 7)}-01`, -1)} onClose={() => setCounting(false)} />}
      {accountForm && (
        <Sheet title={accountForm.account?.label ?? tx('ledger.account.new')} open onClose={() => setAccountForm(null)}>
          <AccountForm key={accountForm.account?.id ?? accountForm.start?.trackedFrom ?? 'new'} guardianshipId={id} account={accountForm.account} start={accountForm.start} onDone={() => setAccountForm(null)} onSuccessor={(start) => setAccountForm({ start })} />
        </Sheet>
      )}
    </div>
  );
}

/** What waits for an answer, over all accounts; nothing to say when nothing waits. */
function OpenQuestions({ id, current }: { id: string; current?: WaitingKind }) {
  const tx = useText();
  const lists = { proposed: useEntries(id, filterOf('proposed')), transfer: useEntries(id, filterOf('transfer')), purpose: useEntries(id, filterOf('purpose')), receipt: useEntries(id, filterOf('receipt')) };
  const rows = WAITING.filter((k) => k === current || lists[k].data?.length);
  if (!rows.length) return null;
  return (
    <ul className="questions">
      {rows.map((k) => <li key={k}><Link to={`/b/${id}/buchungen?${filterOf(k)}`} aria-current={k === current ? 'page' : undefined}>{tx(`ledger.waiting.${k}`)} <b>{lists[k].data?.length ?? 0}</b></Link></li>)}
    </ul>
  );
}

function AccountSheet({ id, account, accounts, write, onOpen, onAccount }: { id: string; account: Account; accounts: Account[]; write: boolean; onOpen: (id: string) => void; onAccount: () => void }) {
  const tx = useText();
  const f = useFormat();
  const [params, setParams] = useSearchParams();
  const periods = usePeriods(id);
  const [q, setQ] = useState('');
  const words = useDeferredValue(q.trim());
  const today = todayLocal();
  const all = periods.data ?? [];
  const period = all.find((p) => p.id === params.get('zeitraum')) ?? all.find((p) => p.endsOn >= today) ?? all.at(-1);
  const keepsLedger = account.ledgerFrom !== null;
  const ready = periods.isSuccess && keepsLedger;
  const range = period ? `&from=${period.startsOn}&to=${period.endsOn}` : '';
  const entries = useEntries(id, `accountId=${account.id}${range}${words ? `&q=${encodeURIComponent(words)}` : ''}`, ready);
  const gaps = useEntries(id, filterOf('receipt'));
  const useCheck = (query: string, enabled: boolean) => useQuery({ queryKey: ['ledger', id, 'check', query], queryFn: () => api<BalanceCheck>(`/guardianships/${id}/balance-check${query}`), enabled });
  const main = useCheck(period ? `?periodId=${period.id}` : '', periods.isSuccess);
  const atEnd = main.data?.accounts.find((c) => c.accountId === account.id);
  // The last day has no balance yet: compare on the nearest day that has one, inside the period.
  const other = atEnd?.state === 'missing' && atEnd.otherDay && main.data && atEnd.otherDay >= main.data.range.from && atEnd.otherDay < atEnd.day ? atEnd.otherDay : null;
  const near = useCheck(`?on=${other}`, !!other);
  const check: Check | undefined = (other && near.data?.accounts.find((c) => c.accountId === account.id)) || atEnd;

  const rows = entries.data ?? [];
  const counted = rows.filter((e) => e.status === 'confirmed' && (!check || e.bookedOn <= check.day));
  const sum = (sign: 1 | -1) => counted.filter((e) => e.amountCents * sign > 0).reduce((n, e) => n + e.amountCents, 0);
  const from = maxDate(main.data?.range.from ?? '', account.ledgerFrom ?? '');

  return (
    <>
      {/* The missing amount leads (DESIGN.md), then what else waits. */}
      {check?.state === 'differs' && <Difference guardianshipId={id} account={account} check={check} onOpen={onOpen} onAccount={onAccount} />}
      <OpenQuestions id={id} />
      <div className="account-line">
        <p>{[tx(`bt.account.${account.kind}`), account.bankName, account.iban?.replace(/(.{4})(?=.)/g, '$1 '), account.shareNum !== account.shareDen && tx('ledger.shareOf', { share: `${account.shareNum}/${account.shareDen}` }), account.selfManaged && tx('ledger.selfManaged')].filter(Boolean).join(', ')}</p>
        {write && <button className="linklike tap" onClick={onAccount}>{tx('ledger.account.edit')}</button>}
      </div>
      {check?.openingMissing && <p className="alert alert-warn">{tx('ledger.openingMissing', { day: f.day(addDays(account.ledgerFrom!, -1)) })}</p>}

      {!keepsLedger && (
        <section className="review">
          <dl className="add"><div className="total"><dt>{tx('bt.sum.opening', { day: f.day(account.balanceOn) })}</dt><dd><Stroke cents={account.balanceCents} state="declared" /></dd><dd className="word"><State tone="todo">{tx('ledger.balancesOnly')}</State></dd></div></dl>
          <p className="quiet">{tx(account.selfManaged ? 'ledger.balancesOnly.self' : account.kind === 'care_home' ? 'ledger.balancesOnly.care' : 'ledger.balancesOnly.why')}</p>
          {write && !account.selfManaged && account.kind !== 'care_home' && <button className="btn" onClick={onAccount}>{tx('ledger.start')}</button>}
        </section>
      )}

      {keepsLedger && (
        <>
          <div className="toolbar">
            {period && (
              <label className="field"><span className="label">{tx('ledger.period')}</span>
                <select className="select" value={period.id} onChange={(e) => setParams((p) => { p.set('zeitraum', e.target.value); return p; }, { replace: true })}>{all.map((p) => <option key={p.id} value={p.id}>{tx('ledger.range', { from: f.day(p.startsOn), to: f.day(p.endsOn) })}</option>)}</select>
              </label>
            )}
            <label className="field grow"><span className="label">{tx('ledger.search')}</span><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('ledger.searchHint')} /></label>
            <Link className="tap" to={`/b/${id}/zeitraeume`}>{tx('ledger.periods.title')}</Link>
          </div>
          <Failed error={entries.error ?? periods.error ?? main.error} />
          {(entries.isPending || periods.isPending) && <div className="skeleton" />}
          {entries.isSuccess && !rows.length && <div className="empty-state"><h2>{tx(words ? 'ledger.none.found' : 'ledger.none')}</h2>{!words && <p>{tx('ledger.none.why')}</p>}</div>}
          <Months rows={rows} months={words ? [] : (atEnd?.months ?? [])} accounts={accounts} missing={new Set(gaps.data?.map((e) => e.id))} onOpen={onOpen} />
          {!words && check && entries.isSuccess && <SumBar key={`${check.day}${check.state}`} account={account} check={check} from={minDate(from, check.day)} income={sum(1)} expenses={sum(-1)} />}
        </>
      )}
    </>
  );
}

const amount = (cents: number, lang: 'de' | 'en') => (Math.abs(cents) / 100).toLocaleString(localeOf(lang), { minimumFractionDigits: 2 });

/** The newest month on top; inside a month the bookings follow the bank statement. */
function Months({ rows, months, accounts, missing, onOpen }: { rows: Entry[]; months: Check['months']; accounts: Account[]; missing: Set<string>; onOpen: (id: string) => void }) {
  const tx = useText();
  const f = useFormat();
  const keys = [...new Set(rows.map((e) => e.bookedOn.slice(0, 7)))].reverse();
  return keys.map((key) => {
    const list = rows.filter((e) => e.bookedOn.startsWith(key));
    const closing = list.findLast((e) => e.balanceAfterCents !== null)?.balanceAfterCents;
    const last = addDays(`${addMonths(`${key}-01`, 1).slice(0, 7)}-01`, -1);
    const state = months.find((m) => m.day === last)?.state;
    return (
      <section key={key} aria-labelledby={`m${key}`} className="month">
        <div className="month-head">
          <h2 id={`m${key}`}>{f.date(`${key}-15T12:00:00Z`, { month: 'long', year: 'numeric' })}</h2>
          {state && closing !== undefined && last <= todayLocal() && <p><Stroke cents={closing!} state={state} />{state === 'match' ? <State tone="ok">{tx('bt.check.match')}</State> : state === 'differs' ? <State tone="warn">{tx('ledger.month.differs')}</State> : <span className="quiet">{tx('bt.check.computed')}</span>}</p>}
        </div>
        <table className="ledger-t">
          <thead><tr><th scope="col">{tx('ledger.col.no')}</th><th scope="col">{tx('ledger.form.day')}</th><th scope="col">{tx('ledger.col.who')}</th><th scope="col" className="n">{tx('ledger.form.income')}</th><th scope="col" className="n">{tx('ledger.form.expense')}</th><th scope="col" className="n">{tx('ledger.col.balance')}</th><th scope="col">{tx('ledger.receipt')}</th></tr></thead>
          <tbody>
            {list.map((e) => {
              const w = wordsOf(e, tx);
              return (
                <tr key={e.id} data-status={e.status}>
                  <td className="nr">{e.receiptNumber}</td>
                  <td className="dt">{f.day(e.bookedOn).slice(0, f.lang === 'de' ? 6 : 5)}</td>
                  <td className="who"><button className="who-btn" onClick={() => onOpen(e.id)}><b>{w.title}</b>{w.more && <span>{w.more}</span>}</button></td>
                  <td className="n in">{e.amountCents > 0 && amount(e.amountCents, f.lang)}</td>
                  <td className="n out">{e.amountCents < 0 && amount(e.amountCents, f.lang)}</td>
                  <td className="n run">{e.balanceAfterCents !== null && (e.balanceAfterCents < 0 ? '−\u202f' : '') + amount(e.balanceAfterCents, f.lang)}</td>
                  <td className="doc">
                    {e.status === 'voided' ? tx('ledger.row.voided')
                      : e.status === 'proposed' ? tx('ledger.row.proposed')
                        : e.transfer ? <><ArrowLeftRight size={18} aria-hidden />{accounts.find((a) => a.id === e.transfer!.otherAccountId)?.label}</>
                          : e.receiptCount ? <><Paperclip size={18} aria-hidden />{tx('ledger.number', { n: e.receiptNumber ?? '' })}</>
                            : e.receiptMode === 'statement' ? tx('ledger.receipt.statement') : e.receiptMode === 'none' ? tx('ledger.receipt.none') : missing.has(e.id) ? tx('ledger.receipt.missing') : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    );
  });
}
