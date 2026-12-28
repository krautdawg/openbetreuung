import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { INTERVALS, type RegularItem, type RegularItemList } from '../../../../shared/betreuung/assets.ts';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../../../../shared/betreuung/categories.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api, type ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useText } from '../../../lang/index.ts';
import { Addition, State } from '../shared/figures.tsx';
import { centsIn, dayIn, DeleteButton, Failure, Pick, textIn, useAct } from '../receipts/parts.tsx';

type Direction = RegularItem['direction'];

/** Regular income and expenses of the inventory, per month. */
export function RegularItems({ guardianshipId, booksFrom, write }: { guardianshipId: string; booksFrom: string | null; write: boolean }) {
  const tx = useText();
  const fmt = useFormat();
  const [open, setOpen] = useState<{ direction: Direction; item?: RegularItem }>();
  const { data, error } = useQuery<RegularItemList, ApiError>({ queryKey: ['regular-items', guardianshipId], queryFn: () => api(`/guardianships/${guardianshipId}/regular-items`) });
  const block = (direction: Direction, sum: number) => (
    <section aria-labelledby={`ev-${direction}`}>
      <h3 id={`ev-${direction}`}>{tx(`evidence.regular.${direction}`)}</h3>
      <ul className="rows ev-rows compact">
        {!data!.items.some((i) => i.direction === direction) && <li><span className="what">{tx('evidence.regular.none')}</span></li>}
        {data!.items.filter((i) => i.direction === direction).map((i) => {
          const ended = i.validUntil !== null && i.validUntil < data!.on;
          return (
            <li key={i.id} className={ended || i.validFrom > data!.on ? 'gone' : undefined}>
              <span className="what">
                <button type="button" className="open" onClick={() => setOpen({ direction, item: i })}>{i.label}</button>
                <small>{[i.counterparty, i.intervalMonths > 1 && tx('evidence.regular.every', { amount: fmt.money(i.amountCents), interval: tx(`evidence.interval.${i.intervalMonths as 1}`) }), ended && tx('evidence.regular.ended', { day: fmt.day(i.validUntil) }), i.validFrom > data!.on && tx('evidence.regular.from', { day: fmt.day(i.validFrom) })].filter(Boolean).join(', ')}</small>
              </span>
              <span className="n">{fmt.money(i.monthlyCents)}</span>
            </li>
          );
        })}
      </ul>
      <Addition lines={[]} total={{ label: tx('evidence.regular.sum'), cents: sum, state: 'declared' }} word={<State tone="todo">{tx('bt.check.computed')}</State>} />
      {write && <div className="acts"><button type="button" className="btn" onClick={() => setOpen({ direction })}>{tx(`evidence.regular.add.${direction}`)}</button></div>}
    </section>
  );
  return (
    <section aria-labelledby="ev-regular">
      <h2 id="ev-regular">{tx('evidence.regular.title')}</h2>
      <p>{tx('evidence.regular.intro')}</p>
      <Failure error={error} />
      {data && <div className="two">{block('income', data.monthlyIncomeCents)}{block('expense', data.monthlyExpensesCents)}</div>}
      {open && <ItemSheet guardianshipId={guardianshipId} {...open} from={booksFrom ?? todayLocal()} write={write} onClose={() => setOpen(undefined)} />}
    </section>
  );
}

function ItemSheet({ guardianshipId, direction, item: i, from, write, onClose }: { guardianshipId: string; direction: Direction; item?: RegularItem; from: string; write: boolean; onClose: () => void }) {
  const tx = useText();
  const { busy, error, act } = useAct();
  const base = `/guardianships/${guardianshipId}/regular-items`;
  return (
    <Sheet title={i?.label ?? tx(`evidence.regular.add.${direction}`)} open onClose={onClose}>
      <form className="ev-form" noValidate onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        void act(() => {
          const body = { direction, category: f.get('category'), label: textIn(f, 'label', 2), counterparty: f.get('counterparty'), amountCents: centsIn(f, 'amountCents'), intervalMonths: Number(f.get('interval')), validFrom: dayIn(f, 'validFrom'), validUntil: f.get('validUntil') || null };
          return i ? api(`${base}/${i.id}`, { method: 'PATCH', ifMatch: i.version, body }) : api(base, { method: 'POST', body });
        }, onClose);
      }}>
        <Failure error={error} shown={['label', 'amountCents', 'validFrom', 'validUntil']} />
        <Pick label={tx('evidence.category')} name="category" defaultValue={i?.category}>{(direction === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map((c) => <option key={c} value={c}>{tx(`bt.category.${c}`)}</option>)}</Pick>
        <Field label={tx('evidence.asset.label')} name="label" maxLength={200} defaultValue={i?.label} error={error?.fieldError('label')} />
        <Field label={tx(`evidence.party.${direction}`)} name="counterparty" maxLength={200} defaultValue={i?.counterparty ?? ''} />
        <div className="form-row">
          <MoneyField label={tx('evidence.amount')} name="amountCents" defaultCents={i?.amountCents} error={error?.fieldError('amountCents')} />
          <Pick label={tx('evidence.interval')} name="interval" defaultValue={i?.intervalMonths ?? 1}>{INTERVALS.map((n) => <option key={n} value={n}>{tx(`evidence.interval.${n}`)}</option>)}</Pick>
        </div>
        <div className="form-row">
          <Field label={tx('evidence.validFrom')} name="validFrom" type="date" defaultValue={i?.validFrom ?? from} error={error?.fieldError('validFrom')} />
          <Field label={tx('evidence.validUntil')} name="validUntil" type="date" defaultValue={i?.validUntil ?? ''} hint={tx('evidence.validUntil.hint')} error={error?.fieldError('validUntil')} />
        </div>
        {write && (
          <div className="acts">
            <button className="btn btn-primary" disabled={busy} aria-busy={busy}>{tx('shell.save')}</button>
            {i && <DeleteButton label={tx('evidence.delete')} busy={busy} onDelete={() => void act(() => api(`${base}/${i.id}`, { method: 'DELETE' }), onClose)} />}
          </div>
        )}
      </form>
    </Sheet>
  );
}
