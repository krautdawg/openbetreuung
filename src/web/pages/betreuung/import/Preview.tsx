import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { Account } from '../../../../shared/betreuung/accounts.ts';
import type { ImportPreview, ImportRow, ImportRun } from '../../../../shared/betreuung/imports.ts';
import { Field } from '../../../components/Field.tsx';
import { api, ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { parseEuro } from '../../../lib/money.ts';
import { useText } from '../../../lang/index.ts';
import { Addition, State } from '../shared/figures.tsx';
import { useAction } from './useAction.ts';

const sum = (rows: ImportRow[]) => rows.reduce((n, r) => n + r.amountCents, 0);
/** A balance may be below zero, an amount in the chassis field may not. */
function parseBalance(s: string) {
  const cents = parseEuro(s.trim().replace(/^[-−]\s*/, ''));
  return cents !== null && /^\s*[-−]/.test(s) ? -cents : cents;
}

/** What the file would add. Nothing is entered before the button at the end. */
export function Preview({ preview: p, account, path, refresh, onDone, onRemap }: { preview: ImportPreview; account: Account | undefined; path: string; refresh: () => Promise<unknown>; onDone: (run: ImportRun) => void; onRemap?: () => void }) {
  const tx = useText();
  const f = useFormat();
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus(), []);
  const [taken, setTaken] = useState<Record<number, 'same' | 'new'>>({});
  const [day, setDay] = useState(p.coversTo ?? '');
  const [balance, setBalance] = useState('');
  const [starts, setStarts] = useState(true);
  // The first day of the account when the file reaches back to it, else the first day of the file, whose opening is known.
  const [start, setStart] = useState(account && p.coversFrom && account.trackedFrom > p.coversFrom ? account.trackedFrom : (p.coversFrom ?? ''));
  const { busy, error, run } = useAction();
  const discard = useAction();

  const similar = p.rows.filter((r) => r.state === 'similar');
  const open = similar.filter((r) => !taken[r.line]).length;
  const ledger = !p.startsLedger || starts;
  const booked = !ledger ? [] : p.rows.filter((r) => (r.state === 'new' || (r.state === 'similar' && taken[r.line] === 'new')) && (!p.startsLedger || r.bookedOn >= start));
  const typed = parseBalance(balance);
  // The printed balance may be from an earlier day than the last line: the lines after it lead to the end of the file.
  const bank = p.needsBalance ? (typed === null ? null : typed + sum(p.rows.filter((r) => r.bookedOn > day))) : p.closingCents;
  const computed = p.computedClosingCents === null ? null : p.computedClosingCents + sum(similar.filter((r) => taken[r.line] === 'new'));
  const skipped = (['known', 'outside', 'pending', 'zero'] as const).flatMap((k) => (p.counts[k] ? [tx(`data.count.${k}`, { n: f.num(p.counts[k]) })] : []));
  const missing = open > 0 || (p.needsBalance && (typed === null || !day));

  const commit = () => run(async () => {
    try {
      onDone(await api<ImportRun>(`${path}/commit`, { method: 'POST', body: {
        decisions: similar.flatMap((r) => (taken[r.line] ? [{ line: r.line, take: taken[r.line] }] : [])),
        ...(p.needsBalance && { coversTo: day, closingCents: typed }),
        ...(p.startsLedger && starts && { startLedgerFrom: start }),
      } }));
    } catch (e) {
      // The server has classified the lines again: ask again about the ones as they are now, and keep the message.
      if (!(e instanceof ApiError && /(preview-outdated|import-done)$/.test(e.problem.type))) throw e;
      setTaken({});
      await refresh();
      throw e;
    }
    await refresh();
  });

  return (
    <section className="review" aria-labelledby="pv-title">
      <h2 id="pv-title" ref={head} tabIndex={-1}>{p.coversFrom && p.coversTo ? tx('data.import.check', { from: f.day(p.coversFrom), to: f.day(p.coversTo) }) : tx('data.import.title')}</h2>
      <p>{tx('data.count.new', { n: f.num(p.counts.new ?? 0) })}{p.counts.similar ? `, ${tx('data.count.similar', { n: f.num(p.counts.similar) })}` : ''}{skipped.length ? `, ${skipped.join(', ')}` : ''}. {tx('data.import.nothingYet')}</p>
      {p.gap && <div className="alert alert-warn">{tx('data.import.gap', { from: f.day(p.gap.from), to: f.day(p.gap.to) })}</div>}

      {similar.length > 0 && (
        <>
          <h3>{tx('data.ask.title')}</h3>
          <p className="muted">{tx('data.ask.why')}</p>
          <ul className="doubts">
            {similar.map((r) => (
              <li key={r.line}>
                <div className="pair">
                  <Side title={tx('data.ask.ledger')} row={r.similarTo!} />
                  <Side title={tx('data.ask.file')} row={r} />
                </div>
                <div className="verdicts" role="group" aria-label={tx('data.ask.group', { amount: f.money(r.amountCents), day: f.day(r.bookedOn) })}>
                  {(['same', 'new'] as const).map((take) => (
                    <button key={take} className="btn" aria-pressed={taken[r.line] === take} onClick={() => setTaken({ ...taken, [r.line]: take })}>{taken[r.line] === take && <Check size={20} aria-hidden />}{tx(`data.ask.${take}`)}</button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {p.startsLedger && (
        <>
          <h3>{tx('data.start.title')}</h3>
          <fieldset className="choice">
            <legend className="sr-only">{tx('data.start.title')}</legend>
            <label><input type="radio" name="start" checked={starts} onChange={() => setStarts(true)} /><span className="o">{tx('data.start.yes')}</span><span className="d">{tx('data.start.yes.hint')}</span></label>
            <label><input type="radio" name="start" checked={!starts} onChange={() => setStarts(false)} /><span className="o">{tx('data.start.no')}</span><span className="d">{tx('data.start.no.hint')}</span></label>
          </fieldset>
          {starts && <div className="bank-fields"><Field type="date" label={tx('data.start.day')} value={start} min={p.coversFrom ?? undefined} max={p.coversTo ?? undefined} onChange={(e) => setStart(e.target.value)} error={error?.field('startLedgerFrom')} /></div>}
        </>
      )}

      {p.needsBalance && (
        <>
          <h3>{tx('data.balance.title')}</h3>
          <p className="muted">{tx('data.balance.why')}</p>
          <div className="bank-fields">
            <Field type="date" label={tx('data.balance.day')} value={day} min={p.coversFrom ?? undefined} onChange={(e) => setDay(e.target.value)} error={error?.field('coversTo')} />
            <Field inputMode="decimal" className="input num" label={day ? tx('data.balance.amount', { day: f.day(day) }) : tx('data.balance.amountOpen')} hint={tx('data.balance.hint')} value={balance} onChange={(e) => setBalance(e.target.value)} error={balance && typed === null ? tx('shell.money.invalid') : error?.field('closingCents')} />
          </div>
        </>
      )}

      {computed !== null ? (
        <Addition
          lines={[
            { label: tx('data.sum.before'), cents: computed - sum(booked), balance: true },
            { label: tx('data.sum.in'), cents: sum(booked.filter((r) => r.amountCents > 0)) },
            { label: tx('data.sum.out'), cents: sum(booked.filter((r) => r.amountCents < 0)) },
          ]}
          // One stroke even when both agree: two are for the balance check of the server, after the bookings are in.
          total={{ label: tx('bt.sum.closing', { day: f.day(p.coversTo) }), cents: computed, state: 'missing' }}
          word={bank === null ? <State tone="todo">{tx('bt.check.computed')}</State> : bank === computed ? <State tone="ok">{tx(p.needsBalance ? 'data.sum.sameStatement' : 'data.sum.sameFile')}</State> : <State tone="warn">{tx(p.needsBalance ? 'data.sum.otherStatement' : 'data.sum.otherFile', { bank: f.money(bank), amount: f.money(Math.abs(bank - computed)) })}</State>}
        />
      ) : bank !== null && <dl className="add"><div><dt>{tx('data.sum.bank', { day: f.day(p.coversTo) })}</dt><dd>{f.money(bank)}</dd></div></dl>}

      {p.rows.length > 0 && (
        <details className="all-lines" open={p.rows.length <= 20}>
          <summary>{p.rows.length === 1 ? tx('data.lines.one') : tx('data.lines.many', { n: f.num(p.rows.length) })}</summary>
          <ol className="lines">
            {p.rows.map((r) => {
              const enters = booked.includes(r);
              return (
                <li key={r.line} className={enters ? undefined : 'is-out'}>
                  <time dateTime={r.bookedOn}>{f.day(r.bookedOn)}</time>
                  <span className="who"><b>{r.counterparty || r.purpose || tx('data.lines.noText')}</b>{r.counterparty && <small>{r.purpose}</small>}</span>
                  <span className="n">{f.money(r.amountCents, true)}</span>
                  <span className="what muted">{tx(enters ? 'data.row.new' : r.state === 'known' ? 'data.row.known' : r.state === 'similar' ? (taken[r.line] ? 'data.row.same' : 'data.row.open') : 'data.row.outside')}</span>
                </li>
              );
            })}
          </ol>
        </details>
      )}

      {(error ?? discard.error) && <div className="alert alert-error" role="alert"><b>{(error ?? discard.error)!.title}</b> {(error ?? discard.error)!.detail}</div>}
      <div className="actions-row">
        <button className="btn btn-primary" disabled={busy || missing} aria-busy={busy} aria-describedby={missing ? 'pv-missing' : undefined} onClick={() => void commit()}>{booked.length === 0 ? tx('data.commit.none') : booked.length === 1 ? tx('data.commit.one') : tx('data.commit.many', { n: f.num(booked.length) })}</button>
        <button className="btn" disabled={busy || discard.busy} onClick={() => void discard.run(async () => { await api(path, { method: 'DELETE' }); await refresh(); })}>{tx('data.import.discard')}</button>
        {onRemap && <button className="btn btn-ghost" disabled={busy} onClick={onRemap}>{tx('data.map.again')}</button>}
      </div>
      {missing && <p id="pv-missing" className="muted" style={{ marginTop: 'var(--s-3)' }}>{tx(open === 1 ? 'data.missing.one' : open ? 'data.missing.many' : 'data.missing.balance', { n: f.num(open) })}</p>}
    </section>
  );
}

function Side({ title, row }: { title: string; row: { bookedOn: string; amountCents: number; counterparty: string | null; purpose: string | null } }) {
  const f = useFormat();
  return (
    <div>
      <small>{title}</small>
      <b className="num">{f.day(row.bookedOn)}, {f.money(row.amountCents)}</b>
      {row.counterparty && <span>{row.counterparty}</span>}
      {row.purpose && <span className="muted">{row.purpose}</span>}
    </div>
  );
}
