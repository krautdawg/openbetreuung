import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Asset, AssetList } from '../../../../shared/betreuung/assets.ts';
import { ASSET_KINDS } from '../../../../shared/betreuung/common.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { api, type ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText } from '../../../lang/index.ts';
import { useCaseId, type PageProps } from '../shared/case.ts';
import { Addition, State } from '../shared/figures.tsx';
import { Failure, mayWrite } from '../receipts/parts.tsx';
import { AssetSheet, isDebt } from './AssetSheet.tsx';
import { RegularItems } from './RegularItems.tsx';

/** /b/:id/vermoegen: assets and debts on a day in the groups of the inventory, and what comes in and goes out regularly. */
export function Assets({ me }: PageProps) {
  const tx = useText();
  const fmt = useFormat();
  useTitle(tx('nav.assets'));
  const id = useCaseId();
  const write = mayWrite(me, 'guardianships');
  const [on, setOn] = useState('');
  const [open, setOpen] = useState<{ id?: string }>();
  const { data, error } = useQuery<AssetList, ApiError>({ queryKey: ['assets', id, on], placeholderData: (prev) => prev, queryFn: () => api(`/guardianships/${id}/assets${on ? `?on=${on}` : ''}`) });
  if (!data) return <div className="page ev"><PageHead title={tx('nav.assets')} />{error ? <Failure error={error} /> : <div className="skeleton" style={{ height: 240 }} aria-busy="true" />}</div>;

  const start = (a: Asset) => a.foundOn ?? a.heldFrom;
  const counts = (a: Asset) => start(a) <= data.on && (a.heldUntil === null || a.heldUntil > data.on);
  // The same rule as the total of the server: one unknown value and the sum is unknown.
  const sum = (side: Asset['side']) => {
    const parts = data.items.filter((a) => a.side === side && counts(a)).map((a) => a.shareCents);
    return parts.includes(null) ? null : parts.reduce<number>((n, c) => n + c!, 0);
  };
  const debts = sum('debt');
  const groups = ASSET_KINDS.map((kind) => ({ kind, items: data.items.filter((a) => a.kind === kind) }));
  const empty = groups.filter((g) => !g.items.length);
  const chosen = open?.id ? data.items.find((a) => a.id === open.id) : undefined;

  return (
    <div className="page ev">
      <PageHead title={tx('nav.assets')} intro={<>{tx('evidence.assets.intro')} <Link to={`/b/${id}/buchungen`}>{tx('evidence.assets.toLedger')}</Link></>} />
      <Failure error={error} />
      <div className="next">
        <div>
          <h2>{tx('evidence.assets.next')}</h2>
          <p>{tx('evidence.assets.next.text')}</p>
          {write && <div className="acts"><button type="button" className="btn btn-primary" onClick={() => setOpen({})}>{tx('evidence.asset.add')}</button></div>}
        </div>
        <div>
          <Addition
            lines={[{ label: tx('evidence.assets.sum'), cents: sum('asset'), balance: true }, { label: tx('evidence.debts.sum'), cents: debts === null ? null : 0 - debts }]}
            total={{ label: tx('evidence.assets.total', { day: fmt.day(data.on) }), cents: data.totalCents, state: 'declared' }} word={<State tone="todo">{tx('bt.check.computed')}</State>} />
          <Field label={tx('evidence.assets.on')} type="date" value={on || data.on} onChange={(e) => setOn(e.target.value)} />
        </div>
      </div>

      <section aria-labelledby="ev-groups">
        <h2 id="ev-groups">{tx('evidence.groups.title')}</h2>
        {groups.filter((g) => g.items.length).map((g) => (
          <section key={g.kind} className="group" aria-labelledby={`ev-g-${g.kind}`}>
            <h3 id={`ev-g-${g.kind}`}>{tx(`bt.asset.${g.kind}`)}</h3>
            <ul className="rows ev-rows compact">{g.items.map((a) => {
              const last = a.values.filter((v) => v.valuedOn <= data.on).at(-1);
              return (
                <li key={a.id} className={counts(a) ? undefined : 'gone'}>
                  <span className="what">
                    <button type="button" className="open" onClick={() => setOpen({ id: a.id })}>{a.label}</button>
                    {last && <small>{tx(`evidence.valued.${last.basis}`, { day: fmt.day(last.valuedOn) })}</small>}
                    {a.shareDen > a.shareNum && a.valueCents !== null && <small>{tx('evidence.shareOf', { num: a.shareNum, den: a.shareDen, amount: fmt.money(a.valueCents) })}</small>}
                    {data.booksFrom && start(a) > data.booksFrom && <small>{tx(a.foundOn ? 'evidence.foundOn' : 'evidence.newOn', { day: fmt.day(start(a)) })}</small>}
                    {a.heldUntil && <small>{tx('evidence.goneOn', { day: fmt.day(a.heldUntil) })}</small>}
                  </span>
                  <span className="n">{a.shareCents === null ? tx('bt.unknown') : isDebt(a.kind) ? fmt.money(0 - a.shareCents) : fmt.money(a.shareCents)}</span>
                </li>
              );
            })}</ul>
          </section>
        ))}
        {empty.length > 0 && <div className="group"><h3>{tx('evidence.empty.title')}</h3><p className="ev-note">{tx('evidence.empty.text')}</p><ul className="empty-groups">{empty.map((g) => <li key={g.kind}>{tx(`bt.asset.${g.kind}`)}</li>)}</ul></div>}
      </section>

      <RegularItems guardianshipId={id} booksFrom={data.booksFrom} write={write} />
      {open && (chosen || !open.id) && <AssetSheet key={open.id ?? 'new'} guardianshipId={id} asset={chosen} booksFrom={data.booksFrom} write={write} onClose={() => setOpen(undefined)} />}
    </div>
  );
}
