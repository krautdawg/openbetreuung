import { useState } from 'react';
import { DEBT_KINDS, ASSET_KINDS, type AssetKind } from '../../../../shared/betreuung/common.ts';
import type { Asset } from '../../../../shared/betreuung/assets.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api, type ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useText } from '../../../lang/index.ts';
import { centsIn, dayIn, DeleteButton, Failure, Pick, textIn, useAct } from '../receipts/parts.tsx';

export const isDebt = (kind: AssetKind) => (DEBT_KINDS as readonly string[]).includes(kind);
const SINCE = ['start', 'later', 'found'] as const;

/** `new`: the first entry with its value. An asset: its facts, its values by day, and when it went. */
export function AssetSheet({ guardianshipId, asset: a, booksFrom, write, onClose }: { guardianshipId: string; asset?: Asset; booksFrom: string | null; write: boolean; onClose: () => void }) {
  const tx = useText();
  const base = `/guardianships/${guardianshipId}/assets`;
  const { busy, error, act } = useAct();
  const [since, setSince] = useState<(typeof SINCE)[number]>('start');
  const [day, setDay] = useState('');
  const shown = ['label', 'details', 'shareNum', 'heldFrom', 'foundOn', 'heldUntil', 'valuedOn', 'valueCents', 'value.valuedOn', 'value.valueCents', 'since'];

  if (a) return (
    <Sheet title={a.label} open onClose={onClose}>
      <div className="ev-form">
        <p>{tx(`bt.asset.${a.kind}`)}</p>
        <Failure error={error} shown={shown} />
        <Values base={base} asset={a} write={write} busy={busy} error={error} act={act} />
        {write && (
          <>
            <hr />
            <form key={a.version} className="ev-form" noValidate onSubmit={(ev) => {
              ev.preventDefault();
              const f = new FormData(ev.currentTarget);
              void act(() => api(`${base}/${a.id}`, { method: 'PATCH', ifMatch: a.version, body: { label: textIn(f, 'label', 2), details: f.get('details'), shareNum: Number(f.get('shareNum')), shareDen: Number(f.get('shareDen')), heldUntil: f.get('heldUntil') || null } }));
            }}>
              <h3>{tx('evidence.details')}</h3>
              <Facts asset={a} error={error} />
              <Field label={tx('evidence.asset.until')} name="heldUntil" type="date" defaultValue={a.heldUntil ?? ''} hint={tx('evidence.asset.until.hint')} error={error?.fieldError('heldUntil')} />
              <div className="acts">
                <button className="btn btn-primary" disabled={busy}>{tx('shell.save')}</button>
                <DeleteButton label={tx('evidence.delete')} busy={busy} onDelete={() => void act(() => api(`${base}/${a.id}`, { method: 'DELETE' }), onClose)} />
              </div>
            </form>
          </>
        )}
      </div>
    </Sheet>
  );

  // The first value belongs to the day it starts to count.
  const valueDay = since === 'start' ? (booksFrom ?? todayLocal()) : day;
  return (
    <Sheet title={tx('evidence.asset.add')} open onClose={onClose}>
      <form className="ev-form" noValidate onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        void act(() => api(base, { method: 'POST', body: {
          kind: f.get('kind'), label: textIn(f, 'label', 2), details: f.get('details'), shareNum: Number(f.get('shareNum')), shareDen: Number(f.get('shareDen')),
          ...(since === 'later' ? { heldFrom: dayIn(f, 'since') } : since === 'found' ? { foundOn: dayIn(f, 'since') } : {}),
          value: { valuedOn: dayIn(f, 'valuedOn'), valueCents: centsIn(f, 'valueCents'), basis: f.get('basis'), evidenceNote: f.get('evidenceNote') },
        } }), onClose);
      }}>
        <Failure error={error} shown={shown} />
        <Pick label={tx('evidence.asset.kind')} name="kind">
          <optgroup label={tx('evidence.assets.sum')}>{ASSET_KINDS.filter((k) => !isDebt(k)).map((k) => <option key={k} value={k}>{tx(`bt.asset.${k}`)}</option>)}</optgroup>
          <optgroup label={tx('evidence.debts.sum')}>{DEBT_KINDS.map((k) => <option key={k} value={k}>{tx(`bt.asset.${k}`)}</option>)}</optgroup>
        </Pick>
        <Facts error={error} />
        <fieldset className="choice">
          <legend>{tx('evidence.since')}</legend>
          {SINCE.map((s) => <label key={s}><input type="radio" name="sinceMode" checked={since === s} onChange={() => setSince(s)} /><span className="o">{tx(`evidence.since.${s}`)}</span><span className="d">{tx(`evidence.since.${s}.hint`)}</span></label>)}
        </fieldset>
        {since !== 'start' && <Field label={tx(since === 'later' ? 'evidence.since.day' : 'evidence.since.foundDay')} name="since" type="date" value={day} onChange={(e) => setDay(e.target.value)} error={error?.fieldError('since') ?? error?.fieldError('heldFrom') ?? error?.fieldError('foundOn')} />}
        <hr />
        <ValueFields key={valueDay} day={valueDay} error={error} />
        <div className="acts"><button className="btn btn-primary" disabled={busy} aria-busy={busy}>{tx('shell.save')}</button></div>
      </form>
    </Sheet>
  );
}

function Facts({ asset: a, error }: { asset?: Asset; error?: ApiError }) {
  const tx = useText();
  return (
    <>
      <Field label={tx('evidence.asset.label')} name="label" maxLength={200} defaultValue={a?.label} hint={tx('evidence.asset.label.hint')} error={error?.fieldError('label')} />
      <Field label={tx('evidence.asset.details')} name="details" maxLength={2000} defaultValue={a?.details ?? ''} hint={tx('evidence.asset.details.hint')} error={error?.fieldError('details')} />
      <fieldset className="field ev-share-box">
        <legend className="label">{tx('evidence.share')}</legend>
        <div className="ev-share">
          <input className="input num" name="shareNum" type="number" min={1} max={32767} inputMode="numeric" defaultValue={a?.shareNum ?? 1} aria-label={tx('evidence.share.num')} aria-invalid={error?.fieldError('shareNum') ? true : undefined} />
          <span>{tx('evidence.share.of')}</span>
          <input className="input num" name="shareDen" type="number" min={1} max={32767} inputMode="numeric" defaultValue={a?.shareDen ?? 1} aria-label={tx('evidence.share.den')} />
        </div>
        {error?.fieldError('shareNum') ? <span className="error" role="alert">{error.fieldError('shareNum')}</span> : <span className="hint">{tx('evidence.share.hint')}</span>}
      </fieldset>
    </>
  );
}

function ValueFields({ day, error }: { day: string; error?: ApiError }) {
  const tx = useText();
  const at = (name: string) => error?.fieldError(name) ?? error?.fieldError(`value.${name}`);
  return (
    <>
      <div className="form-row">
        <MoneyField label={tx('evidence.value.full')} name="valueCents" error={at('valueCents')} />
        <Field label={tx('evidence.value.on')} name="valuedOn" type="date" defaultValue={day} error={at('valuedOn')} />
      </div>
      <fieldset className="choice">
        <legend>{tx('evidence.basis')}</legend>
        {(['statement', 'estimate'] as const).map((b, i) => <label key={b}><input type="radio" name="basis" value={b} defaultChecked={i === 0} /><span className="o">{tx(`evidence.basis.${b}`)}</span></label>)}
      </fieldset>
      <Field label={tx('evidence.note')} name="evidenceNote" maxLength={300} hint={tx('evidence.note.hint')} />
    </>
  );
}

function Values({ base, asset: a, write, busy, error, act }: { base: string; asset: Asset; write: boolean; busy: boolean; error?: ApiError; act: ReturnType<typeof useAct>['act'] }) {
  const tx = useText();
  const fmt = useFormat();
  const [adding, setAdding] = useState(false);
  return (
    <section className="ev-form" aria-labelledby="ev-values">
      <h3 id="ev-values">{tx('evidence.values')}</h3>
      <ul className="rows ev-rows compact">
        {a.values.toReversed().map((v) => (
          <li key={v.id}>
            <span className="what"><b>{fmt.money(v.valueCents)}</b><small>{fmt.day(v.valuedOn)}. {tx(`evidence.basis.${v.basis}`)}{v.evidenceNote && `: ${v.evidenceNote}`}</small></span>
            {write && !v.locked && a.values.length > 1 && <button type="button" className="btn" disabled={busy} aria-label={tx('evidence.value.deleteNamed', { day: fmt.day(v.valuedOn) })} onClick={() => void act(() => api(`${base}/${a.id}/values/${v.id}`, { method: 'DELETE' }))}>{tx('evidence.delete')}</button>}
          </li>
        ))}
      </ul>
      {write && !adding && <div className="acts"><button type="button" className="btn" onClick={() => setAdding(true)}>{tx('evidence.value.add')}</button></div>}
      {adding && (
        <form className="ev-form" noValidate onSubmit={(ev) => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          void act(() => api(`${base}/${a.id}/values`, { method: 'POST', body: { valuedOn: dayIn(f, 'valuedOn'), valueCents: centsIn(f, 'valueCents'), basis: f.get('basis'), evidenceNote: f.get('evidenceNote') } }), () => setAdding(false));
        }}>
          <ValueFields day={todayLocal()} error={error} />
          <div className="acts"><button className="btn" disabled={busy}>{tx('evidence.value.save')}</button><button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>{tx('shell.cancel')}</button></div>
        </form>
      )}
    </section>
  );
}
