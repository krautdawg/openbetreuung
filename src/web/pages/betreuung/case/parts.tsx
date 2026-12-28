import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Guardianship, GuardianshipPatch } from '../../../../shared/betreuung/guardianships.ts';
import type { Duty } from '../../../../shared/betreuung/duties.ts';
import { DUTY_LABEL } from '../../../../shared/betreuung/duties.ts';
import { Field } from '../../../components/Field.tsx';
import { MoneyField } from '../../../components/MoneyField.tsx';
import { api, ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useText, useUiLang, type TextKey } from '../../../lang/index.ts';
import { State } from '../shared/figures.tsx';
import './case.css';

/** Everything about one guardianship lives under ['guardianships', id, …]: one invalidation refreshes list, switcher and pages. */
export const useCase = (id: string | null) => useQuery({ queryKey: ['guardianships', id], queryFn: () => api<Guardianship>(`/guardianships/${id}`), enabled: !!id });
export const useDuties = (id: string | null) => useQuery({ queryKey: ['guardianships', id, 'duties'], queryFn: () => api<Duty[]>(`/guardianships/${id}/duties`), enabled: !!id });
export const isOpen = (d: Duty) => d.doneOn === null && d.notNeededReason === null;

/** One write at a time: busy, the error of the server, and fresh data afterwards. */
export function useAct() {
  const qc = useQueryClient();
  const tx = useText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError>();
  async function run<T>(work: () => Promise<T>, then?: (result: T) => void) {
    setBusy(true);
    setError(undefined);
    try {
      const result = await work();
      await qc.invalidateQueries({ queryKey: ['guardianships'] });
      void qc.invalidateQueries({ queryKey: ['overview-counts'] });
      then?.(result);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError({ type: 'network', title: tx('shell.failed'), status: 0 }));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

/** What went wrong, for errors no field on the screen shows. */
export function ErrorNote({ error, shown = [] }: { error?: ApiError; shown?: string[] }) {
  if (!error) return null;
  const rest = error.problem.errors?.filter((e) => !shown.includes(e.field)) ?? [];
  const messages = rest.length ? [...new Set(rest.map((e) => e.message))] : error.problem.detail ? [error.problem.detail] : [];
  return <div className="alert alert-error" role="alert"><p><b>{error.problem.title}</b></p>{messages.map((m) => <p key={m}>{m}</p>)}</div>;
}

export interface Option { value: string; label: string; hint?: string }
/** One question, one answer: radio rows as wide as the page. */
export function Choice({ legend, name, options, value, onChange }: { legend: string; name: string; options: Option[]; value: string | null; onChange: (v: string) => void }) {
  return (
    <fieldset className="answers">
      <legend>{legend}</legend>
      {options.map((o) => <label key={o.value}><input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} /><span>{o.label}</span>{o.hint && <small>{o.hint}</small>}</label>)}
    </fieldset>
  );
}

// ---- Fields of a guardianship, described once and used by the setup and the details -----------------------------------

export interface FieldDef {
  /** Name in the API; a field of the person starts with `person.`. */
  name: string;
  kind?: 'text' | 'date' | 'email' | 'tel' | 'select' | 'area' | 'lines' | 'money';
  options?: Option[];
  required?: boolean;
  hint?: TextKey;
  /** Stands beside the next one on a wide screen. */
  half?: boolean;
}
type Values = Record<string, unknown>;
const at = (g: Guardianship | undefined, name: string) => (name.startsWith('person.') ? (g?.person as Values | undefined)?.[name.slice(7)] : (g as Values | undefined)?.[name]);
const shownValue = (v: unknown) => (Array.isArray(v) ? v.join('\n') : v === null || v === undefined ? '' : String(v));

function readValue(f: FieldDef, raw: string): unknown {
  if (f.kind === 'lines') return raw.split('\n').map((s) => s.trim()).filter(Boolean);
  if (f.name === 'person.firstName' || f.name === 'person.lastName') return raw;
  if (raw === '') return null;
  if (f.kind === 'money' || f.name === 'overviewIntervalYears') return Number(raw);
  if (raw === 'true' || raw === 'false') return raw === 'true';
  return raw;
}

/** The fields somebody changed, as the body of the PATCH. A field that is not on the screen is not touched. */
export function changes(form: HTMLFormElement, fields: FieldDef[], g?: Guardianship): GuardianshipPatch {
  const data = new FormData(form);
  const patch: Values = {};
  const person: Values = {};
  for (const f of fields) {
    if (!data.has(f.name)) continue;
    const raw = String(data.get(f.name)).trim();
    if (g && raw === shownValue(at(g, f.name)).trim()) continue;
    if (!g && raw === '' && !f.required) continue;
    if (f.name.startsWith('person.')) person[f.name.slice(7)] = readValue(f, raw);
    else patch[f.name] = readValue(f, raw);
  }
  if (Object.keys(person).length) patch.person = person;
  return patch as GuardianshipPatch;
}

export function Fields({ fields, g, error }: { fields: FieldDef[]; g?: Guardianship; error?: ApiError }) {
  const rows: FieldDef[][] = [];
  for (const f of fields) {
    // The role may not see this field: the server leaves it out.
    if (f.name === 'person.birthDate' && g && g.person.birthDate === undefined) continue;
    const last = rows.at(-1);
    if (f.half && last?.length === 1 && last[0]!.half) last.push(f);
    else rows.push([f]);
  }
  return rows.map((r) => (r.length === 2 ? <div className="form-row" key={r[0]!.name}>{r.map((f) => <OneField key={f.name} f={f} g={g} error={error} />)}</div> : <OneField key={r[0]!.name} f={r[0]!} g={g} error={error} />));
}

function OneField({ f, g, error }: { f: FieldDef; g?: Guardianship; error?: ApiError }) {
  const tx = useText();
  const id = useId();
  const label = tx(`case.f.${f.name}` as TextKey);
  const hint = f.hint && tx(f.hint);
  const message = error?.fieldError(f.name);
  const value = shownValue(at(g, f.name));
  if (f.kind === 'money') return <MoneyField label={label} name={f.name} defaultCents={value ? Number(value) : undefined} hint={hint} error={message} />;
  if (f.kind !== 'select' && f.kind !== 'area' && f.kind !== 'lines') return <Field label={label} name={f.name} type={f.kind ?? 'text'} defaultValue={value} required={f.required} hint={hint} error={message} autoComplete="off" />;
  const common = { id, name: f.name, defaultValue: value, 'aria-invalid': message ? true : undefined, 'aria-describedby': message || hint ? `${id}-text` : undefined };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {f.kind === 'select' ? <select className="select" {...common}>{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select> : <textarea className="textarea" rows={4} {...common} />}
      {(message ?? hint) && <span id={`${id}-text`} className={message ? 'error' : 'hint'} role={message ? 'alert' : undefined}>{message ?? hint}</span>}
    </div>
  );
}

/** A form that saves the changed fields of one guardianship. */
export function CaseForm({ g, fields, children, disabled }: { g: Guardianship; fields: FieldDef[]; children?: ReactNode; disabled?: boolean }) {
  const tx = useText();
  const act = useAct();
  const [saved, setSaved] = useState(false);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const patch = changes(e.currentTarget, fields, g);
    setSaved(false);
    void act.run(() => (Object.keys(patch).length ? api(`/guardianships/${g.id}`, { method: 'PATCH', body: patch, ifMatch: g.version }) : Promise.resolve()), () => setSaved(true));
  }
  return (
    <form className="form case-form" onSubmit={submit} onChange={() => setSaved(false)} noValidate>
      <fieldset disabled={disabled} className="form">
        <Fields fields={fields} g={g} error={act.error} />
        {children}
        <ErrorNote error={act.error} shown={fields.map((f) => f.name)} />
        {!disabled && <div className="actions-row"><button className="btn" aria-busy={act.busy} disabled={act.busy}>{tx('shell.save')}</button><span role="status">{saved && <State tone="ok">{tx('case.saved')}</State>}</span></div>}
      </fieldset>
    </form>
  );
}

// ---- Words for a deadline -------------------------------------------------------------------------------------------

/** "in 35 Tagen", "seit gestern überfällig" */
export function useDays() {
  const tx = useText();
  return (n: number) => (n === 0 ? tx('bt.days.today') : n === 1 ? tx('bt.days.one') : n > 1 ? tx('bt.days.many', { days: n }) : n === -1 ? tx('bt.days.late.one') : tx('bt.days.late.many', { days: -n }));
}
export function useDutyTitle() {
  const { lang } = useUiLang();
  return (d: Duty) => (d.ruleKey === 'own' ? d.title : DUTY_LABEL[lang][d.ruleKey]);
}
/** Date and days left; the last day of a claim is called that. */
export function DueText({ d }: { d: Duty }) {
  const f = useFormat();
  const tx = useText();
  const days = useDays();
  const vars = { day: f.day(d.dueOn), days: days(d.daysLeft) };
  return <span className={d.daysLeft < 0 && isOpen(d) ? 'when late' : 'when'}>{d.ruleKey === 'allowance' || d.ruleKey === 'expenses' ? tx('case.due.last', vars) : tx('case.due', vars)}</span>;
}
/** Who set the date, with the paragraph behind the deadline. */
export function OriginText({ d }: { d: Duty }) {
  const f = useFormat();
  const tx = useText();
  const words = d.ruleKey === 'own' ? tx('case.origin.own') : d.origin === 'court' ? (d.courtLetterOn ? tx('case.origin.courtLetter', { day: f.day(d.courtLetterOn) }) : tx('case.origin.court')) : d.origin === 'law' ? tx('case.origin.law') : tx(d.source ? 'case.origin.suggestion' : 'case.origin.advice');
  return <small>{words}{d.source && <> <Law {...d.source} /></>}</small>;
}
export function Law({ law, url, asOf }: { law: string; url: string; asOf?: string }) {
  const f = useFormat();
  const tx = useText();
  return <><a href={url} target="_blank" rel="noreferrer">{law}</a>{asOf && ` ${tx('case.asOf', { day: f.day(asOf) })}`}</>;
}
