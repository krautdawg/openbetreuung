import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { z } from 'zod';
import type { importMapping, ImportPreview } from '../../../../shared/betreuung/imports.ts';
import { Field } from '../../../components/Field.tsx';
import { api } from '../../../lib/api.ts';
import { useText } from '../../../lang/index.ts';
import { useAction } from './useAction.ts';

const COLUMNS = ['bookedOn', 'amount', 'credit', 'debit', 'counterparty', 'purpose', 'counterpartyIban', 'valueOn', 'balance'] as const;
type Column = (typeof COLUMNS)[number];
const FORMATS = ['dd.mm.yyyy', 'dd.mm.yy', 'yyyy-mm-dd', 'dd/mm/yyyy'] as const;

/** A file no importer knows: the person says which column is what, and the app guesses nothing. */
export function Mapping({ preview: p, path, refresh, onDone }: { preview: ImportPreview; path: string; refresh: () => Promise<unknown>; onDone: () => void }) {
  const tx = useText();
  const id = useId();
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus(), []);
  const [columns, setColumns] = useState<Partial<Record<Column, number>>>({});
  const [twoColumns, setTwoColumns] = useState(false);
  const [dateFormat, setDateFormat] = useState<(typeof FORMATS)[number]>('dd.mm.yyyy');
  const [decimal, setDecimal] = useState<',' | '.'>(',');
  const [remember, setRemember] = useState(true);
  const [name, setName] = useState('');
  const { busy, error, run } = useAction();
  const discard = useAction();
  const shown = COLUMNS.filter((c) => (c === 'amount' ? !twoColumns : c === 'credit' || c === 'debit' ? twoColumns : true));
  const required = (c: Column) => ['bookedOn', 'amount', 'credit', 'debit'].includes(c);

  function submit(e: FormEvent) {
    e.preventDefault();
    const body: z.input<typeof importMapping> = { columns: Object.fromEntries(shown.map((c) => [c, columns[c]])) as { bookedOn: number }, dateFormat, decimal, remember, name: name.trim() || undefined };
    void run(async () => { await api(`${path}/mapping`, { method: 'POST', body }); onDone(); await refresh(); });
  }

  return (
    <section className="review" aria-labelledby="map-title">
      <h2 id="map-title" ref={head} tabIndex={-1}>{tx('data.map.title')}</h2>
      <p>{tx('data.map.intro')}</p>
      <div className="table-wrap" tabIndex={0} role="region" aria-label={tx('data.map.sample')}>
        <table className="table">
          <thead><tr>{p.columns.map((c, i) => <th key={i} scope="col">{label(c, i, tx('data.map.column', { n: i + 1 }))}</th>)}</tr></thead>
          <tbody>{p.sample.map((r, y) => <tr key={y}>{p.columns.map((_, i) => <td key={i}>{r[i]}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <form onSubmit={submit}>
        <label className="check"><input type="checkbox" checked={twoColumns} onChange={(e) => setTwoColumns(e.target.checked)} />{tx('data.map.two')}</label>
        <div className="map-fields">
          {shown.map((c) => (
            <div className="field" key={c}>
              <label htmlFor={id + c}>{tx(`data.map.${c}`)}</label>
              <select id={id + c} className="select" required={required(c)} value={columns[c] ?? ''} aria-invalid={error?.field(`columns.${c}`) ? true : undefined} onChange={(e) => setColumns({ ...columns, [c]: e.target.value === '' ? undefined : Number(e.target.value) })}>
                <option value="">{tx(required(c) ? 'data.map.choose' : 'data.map.none')}</option>
                {p.columns.map((x, i) => <option key={i} value={i}>{label(x, i, tx('data.map.column', { n: i + 1 }))}</option>)}
              </select>
              {error?.field(`columns.${c}`) && <span className="error" role="alert">{error.field(`columns.${c}`)}</span>}
            </div>
          ))}
          <div className="field">
            <label htmlFor={`${id}date`}>{tx('data.map.dates')}</label>
            <select id={`${id}date`} className="select" value={dateFormat} onChange={(e) => setDateFormat(e.target.value as typeof dateFormat)}>
              {FORMATS.map((x) => <option key={x} value={x}>{tx(`data.map.date.${x}`)}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${id}dec`}>{tx('data.map.numbers')}</label>
            <select id={`${id}dec`} className="select" value={decimal} onChange={(e) => setDecimal(e.target.value as typeof decimal)}>
              <option value=",">1.234,56</option>
              <option value=".">1,234.56</option>
            </select>
          </div>
        </div>
        <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />{tx('data.map.remember')}</label>
        {remember && <div className="bank-fields"><Field label={tx('data.map.name')} hint={tx('data.map.name.hint')} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></div>}
        {(error ?? discard.error) && <div className="alert alert-error" role="alert" style={{ marginTop: 'var(--s-4)' }}><b>{(error ?? discard.error)!.title}</b> {(error ?? discard.error)!.detail}</div>}
        <div className="actions-row">
          <button className="btn btn-primary" disabled={busy} aria-busy={busy}>{tx('data.map.read')}</button>
          <button type="button" className="btn" disabled={busy || discard.busy} onClick={() => void discard.run(async () => { await api(path, { method: 'DELETE' }); await refresh(); })}>{tx('data.import.discard')}</button>
        </div>
      </form>
    </section>
  );
}

/** A file without a header row has numbers for names; an empty heading gets one too. */
const label = (name: string, i: number, numbered: string) => (name === '' || name === String(i + 1) ? numbered : name);
