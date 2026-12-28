import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { OverviewCounts } from '../../../../shared/auth.ts';
import type { AccountCheck, Figures } from '../../../../shared/betreuung/figures.ts';
import type { Guardianship, GuardianshipOverview } from '../../../../shared/betreuung/guardianships.ts';
import { PageHead } from '../../../components/PageHead.tsx';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { waitingRows, type WaitingRow } from '../../../lib/waiting.ts';
import { useText, useUiLang } from '../../../lang/index.ts';
import { DueText, isOpen, Law, OriginText, useCase, useDays, useDutyTitle } from '../case/parts.tsx';
import { useCaseId, type PageProps } from '../shared/case.ts';
import { Addition, CheckWord, State, Stroke } from '../shared/figures.tsx';
import { Waiting } from '../../Overview.tsx';

/** /b/:id: the one open thing first, then the money of the period, deadlines and papers. */
export function CaseOverview({ me }: PageProps) {
  const id = useCaseId();
  const tx = useText();
  const f = useFormat();
  const { lang } = useUiLang();
  const { data: g, isError } = useCase(id);
  const { data: o, isError: failed } = useQuery({ queryKey: ['guardianships', id, 'overview'], queryFn: () => api<GuardianshipOverview>(`/guardianships/${id}/overview`) });
  const { data: counts } = useQuery({ queryKey: ['overview-counts', id], queryFn: () => api<OverviewCounts>(`/overview/counts?guardianshipId=${id}`) });
  const money = o?.figures ?? null;
  const from = (money?.range.from ?? g?.booksFrom)?.slice(0, 4);
  const to = (o?.periodEndsOn ?? g?.booksFrom)?.slice(0, 4);
  const title = money && from && to ? tx(g?.includesAssets ? 'case.overview.year' : 'case.overview.reportYear', { year: from === to ? from : `${from}/${to.slice(2)}` }) : (o?.personName ?? '');
  useTitle(title);

  if (isError || failed) return <div className="page"><p role="alert">{tx('shell.failed')}</p></div>;
  if (!g || !o) return null;
  if (g.status === 'setup' && me.permissions.guardianships === 'write') return <Navigate to={`/betreuungen/neu?id=${id}`} replace />;

  const rows = waitingRows(counts, lang, o);
  // Without an account there is nothing to add up: that comes before everything else.
  if (g.includesAssets && g.status === 'active' && money && money.accounts.length === 0 && me.permissions.ledger === 'write') {
    rows.unshift({ key: 'accounts', what: tx('case.overview.noAccounts'), why: tx('case.overview.noAccounts.why'), to: `/betreuungen/neu?id=${id}&frage=accounts`, action: tx('case.overview.noAccounts.action') });
  }
  const [first, ...rest] = g.status === 'closed' ? [] : rows;

  return (
    <div className="page">
      <PageHead title={title} intro={<Intro g={g} name={o.personName} />} />
      {g.status === 'closed' && <p className="case-lead">{tx('case.overview.closed')} <Link to={`/b/${id}/angaben`}>{tx('case.details.title')}</Link></p>}
      {g.status !== 'setup' && <NextThing o={o} first={first} money={g.includesAssets ? money : null} />}
      {rest.length > 0 && <div className="case-section"><Waiting rows={rest} /></div>}
      {money && g.includesAssets && <Months o={o} />}
      {money && money.accounts.length > 0 && <Accounts id={id} money={money} checks={o.checks ?? []} />}
      <div className="two case-section">
        <section aria-labelledby="fristen">
          <h2 id="fristen">{tx('nav.duties')}</h2>
          <NextDuties o={o} />
          <p className="case-note"><Link to={`/b/${id}/fristen`}>{tx('case.overview.allDuties')}</Link></p>
        </section>
        {o.papers && (
          <section aria-labelledby="papiere">
            <h2 id="papiere">{tx('case.overview.papers')}</h2>
            <ul className="rows">
              {[...o.papers].reverse().slice(0, 6).map((p) => (
                <li key={`${p.kind}-${p.coversTo}-${p.filingId}`}>
                  <b>{p.filingId ? <Link to={`/b/${id}/papiere/${p.filingId}`}>{tx(`bt.paper.${p.kind}`)}</Link> : tx(`bt.paper.${p.kind}`)}</b>
                  <State tone={p.status === 'submitted' ? 'ok' : 'todo'}>{tx(`case.paper.status.${p.status}`)}</State>
                  <small>{tx('case.paper.to', { day: f.day(p.coversTo) })}</small>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

/** Who, since when, which court, and what follows from the relationship, with its paragraph. */
function Intro({ g, name }: { g: Guardianship; name: string }) {
  const tx = useText();
  const f = useFormat();
  const yearly = g.owed.find((p) => p.key === 'account' || p.key === 'overview') ?? g.owed.find((p) => p.key === 'annual_report');
  return (
    <>
      {g.effectiveOn && (g.courtName ? tx('case.overview.intro', { name, day: f.day(g.effectiveOn), court: g.courtName }) : tx('case.overview.introNoCourt', { name, day: f.day(g.effectiveOn) }))}
      {g.endOn ? ` ${tx('case.overview.ended', { day: f.day(g.endOn) })}` : g.relationship && yearly && <> {tx('case.overview.owes', { relationship: tx(`bt.relationship.${g.relationship}`), paper: tx(`bt.paper.${yearly.kind}`) })} (<Law law={yearly.law} url={yearly.url} />)</>}
    </>
  );
}

function NextThing({ o, first, money }: { o: GuardianshipOverview; first?: WaitingRow; money: Figures | null }) {
  const tx = useText();
  const days = useDays();
  const f = useFormat();
  const dutyTitle = useDutyTitle();
  const duty = o.duties.find(isOpen);
  let what: ReactNode;
  if (first) what = <><h2 id="next">{first.what}</h2><p>{first.why}</p><Link className="btn btn-primary" to={first.to}>{first.action}</Link></>;
  else if (duty && o.status !== 'closed') what = <><h2 id="next">{tx('case.overview.nextDuty', { duty: dutyTitle(duty), days: days(duty.daysLeft) })}</h2><p>{tx('case.overview.quiet', { day: f.day(duty.dueOn) })}</p><Link className="btn" to={`/b/${o.id}/fristen`}>{tx('case.overview.allDuties')}</Link></>;
  else what = <h2 id="next">{tx('case.overview.nothing')}</h2>;
  if (!money || !money.accounts.length) return first || duty ? <section className="next" aria-labelledby="next"><div>{what}</div></section> : null;

  const t = money.totals;
  const plain = [
    { label: tx('bt.sum.income'), cents: t.incomeCents },
    { label: tx('bt.sum.expenses'), cents: t.expensesCents === null ? null : -t.expensesCents },
    { label: tx('bt.sum.added'), cents: t.addedCents }, { label: tx('bt.sum.revalued'), cents: t.revaluedCents }, { label: tx('bt.sum.removed'), cents: t.removedCents },
  ].filter((l, i) => i < 2 || l.cents !== 0);
  // Two strokes only when the bank or a count confirms every part of the sum on its last day. Other assets are never confirmed that way.
  const proven = !!o.checks?.length && o.checks.every((c) => c.state === 'match' && c.day === money.range.to) && !money.assets.some((a) => a.counted);
  return (
    <section className="next" aria-labelledby="next">
      <div>{what}</div>
      <Addition
        lines={[{ label: tx('bt.sum.opening', { day: f.day(money.range.from) }), cents: t.openingCents, balance: true }, ...plain]}
        total={{ label: tx('bt.sum.closing', { day: f.day(money.range.to) }), cents: t.closingCents, state: proven ? 'match' : 'missing' }}
        word={proven ? <State tone="ok">{tx('bt.check.match')}</State> : <State tone="todo">{tx('bt.check.computed')}</State>}
      />
    </section>
  );
}

/** Month by month, for the account that does not add up, else for the first one with bookings. */
function Months({ o }: { o: GuardianshipOverview }) {
  const tx = useText();
  const f = useFormat();
  const all = o.months ?? [];
  const id = o.checks?.find((c) => c.state === 'differs' && all.some((m) => m.accountId === c.accountId))?.accountId ?? all[0]?.accountId;
  const months = all.filter((m) => m.accountId === id);
  const account = o.figures?.accounts.find((a) => a.id === id);
  if (!account || !months.length) return null;
  return (
    <section className="case-section" aria-labelledby="monate">
      <h2 id="monate">{tx('case.overview.months', { account: account.label })}</h2>
      <ol className="months">
        {months.map((m) => (
          <li key={m.day} className={m.state === 'differs' ? 'is-open' : undefined}>
            <span className="mn">{f.date(`${m.day}T12:00:00`, { month: 'short', year: '2-digit' })}</span>
            <Stroke cents={m.computedCents} state={m.state} />
            <span className="mw">{tx(m.state === 'match' ? 'case.month.match' : m.state === 'differs' ? 'case.month.differs' : 'case.month.computed')}</span>
          </li>
        ))}
      </ol>
      <p className="case-note">{tx('case.overview.strokes')}</p>
    </section>
  );
}

function Accounts({ id, money, checks }: { id: string; money: Figures; checks: AccountCheck[] }) {
  const tx = useText();
  const f = useFormat();
  const amount = (cents: number | null) => (cents === null ? tx('bt.unknown') : f.money(cents));
  const others = money.assets.filter((a) => a.counted).reduce((sum, a) => sum + (a.share.closingCents ?? 0), 0);
  const moved = money.ownTransfers.incomeCents;
  const head = [tx('case.accounts.on', { day: f.day(money.range.from) }), tx('bt.sum.income'), tx('bt.sum.expenses'), tx('case.accounts.on', { day: f.day(money.range.to) }), tx('case.accounts.bank')];
  return (
    <section className="case-section" aria-labelledby="konten">
      <h2 id="konten">{tx('case.accounts.title')}</h2>
      <table className="accounts">
        <thead><tr><th scope="col">{tx('case.accounts.account')}</th>{head.map((h, i) => <th scope="col" key={h} className={i < 4 ? 'n' : undefined}>{h}</th>)}</tr></thead>
        <tbody>
          {money.accounts.map((a) => {
            const c = checks.find((x) => x.accountId === a.id);
            const last = c?.day === money.range.to;
            return (
              <tr key={a.id}>
                <th scope="row"><Link to={`/b/${id}/buchungen/${a.id}`}>{a.label}</Link>{a.shareDen > a.shareNum && <> <small className="muted">{tx('case.accounts.share', { part: `${a.shareNum}/${a.shareDen}` })}</small></>}</th>
                <td className="n" data-l={head[0]}>{amount(a.full.openingCents)}</td>
                <td className="n" data-l={head[1]}>{amount(a.full.incomeCents)}</td>
                <td className="n" data-l={head[2]}>{amount(a.full.expensesCents)}</td>
                <td className="n" data-l={head[3]}><Stroke cents={a.full.closingCents} state={c && last ? c.state : 'missing'} /></td>
                <td data-l={head[4]}>{c ? (last || c.state === 'differs' ? <CheckWord check={c} cash={a.kind === 'cash'} /> : <State tone={c.state === 'match' ? 'ok' : 'todo'}>{tx(c.state !== 'match' ? 'bt.check.declared' : a.kind === 'cash' ? 'case.accounts.countedOn' : 'case.accounts.matchOn', { day: f.day(c.day) })}</State>) : <span className="muted">{tx('case.accounts.self')}</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!!moved && <p className="case-note">{tx('case.accounts.moved', { amount: f.money(moved) })}</p>}
      {others !== 0 && <p className="case-note">{tx('case.accounts.others', { amount: f.money(others) })} <Link to={`/b/${id}/vermoegen`}>{tx('nav.assets')}</Link></p>}
    </section>
  );
}

function NextDuties({ o }: { o: GuardianshipOverview }) {
  const tx = useText();
  const title = useDutyTitle();
  const open = o.duties.filter(isOpen).slice(0, 4);
  if (!open.length) return <p className="case-lead">{tx('case.duties.none')}</p>;
  return <ul className="rows">{open.map((d) => <li key={`${d.ruleKey}-${d.occurrence}`}><b>{title(d)}</b><DueText d={d} /><OriginText d={d} /></li>)}</ul>;
}
