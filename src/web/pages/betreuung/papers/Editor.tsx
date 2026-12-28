import { useId, type ReactNode } from 'react';
import { ALLOWANCE_CHOICES, GROUPS, isReport, NOT_DISCUSSED, ORIGINS, OUTLOOKS, RESIDENCES, sectionsOf, type FilingContent, type FilingDetail, type SectionKey } from '../../../../shared/betreuung/filings.ts';
import { Field } from '../../../components/Field.tsx';
import { useText, type TextKey } from '../../../lang/index.ts';
import { todayLocal } from '../../../lib/hooks.ts';

/** The answers of a paper as the server takes them: nothing empty, self-managed accounts only with kind of proof and day. */
export function cleaned(c: FilingContent): FilingContent {
  const { selfManaged, ...rest } = c;
  const proofs = Object.entries(selfManaged ?? {}).filter(([, p]) => p.proof && p.on);
  return { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length))), ...(proofs.length && { selfManaged: Object.fromEntries(proofs) }) };
}

interface Props { f: FilingDetail; content: FilingContent; onChange: (c: FilingContent) => void }

/** What the person writes into a paper: fixed headings for reports, a few answers for the others. */
export function Editor({ f, content: c, onChange }: Props) {
  const tx = useText();
  const set = (part: Partial<FilingContent>) => onChange({ ...c, ...part });
  if (isReport(f.kind)) return <Report f={f} content={c} onChange={onChange} />;
  const open = GROUPS.filter((k) => !f.facts.filledGroups.includes(k));
  const alone = f.facts.accounts.filter((a) => a.selfManaged);
  return (
    <div className="form paper-form">
      {f.kind === 'inventory' && f.facts.supplement && <Pick label={tx('papers.f.origin')} value={c.origin} options={ORIGINS} name="papers.origin" onChange={(origin) => set({ origin })} />}
      {f.kind === 'inventory' && !f.facts.supplement && open.length > 0 && (
        <fieldset className="ticks">
          <legend>{tx('papers.f.none')}</legend>
          <p>{tx('papers.f.none.hint')}</p>
          {open.map((k) => <label key={k}><input type="checkbox" checked={c.none?.includes(k) ?? false} onChange={(e) => set({ none: e.target.checked ? [...(c.none ?? []), k] : c.none?.filter((x) => x !== k) })} /><span>{tx(`papers.group.${k}`)}</span></label>)}
        </fieldset>
      )}
      {(f.kind === 'account' || f.kind === 'final_account') && alone.map((a) => {
        const p = c.selfManaged?.[a.id];
        const put = (part: object) => set({ selfManaged: { ...c.selfManaged, [a.id]: { ...p, ...part } as { proof: 'person' | 'guardian'; on: string } } });
        return (
          <fieldset className="ticks" key={a.id} id={`allein-${a.id}`}>
            <legend>{tx('papers.f.self', { account: a.label })}</legend>
            <p>{tx('papers.f.self.hint')}</p>
            {p?.proof === 'guardian' && <p role="status">{tx('papers.f.self.sworn')}</p>}
            <div className="form-row">
              <Pick label={tx('papers.f.self.proof')} value={p?.proof} options={['person', 'guardian'] as const} name="papers.proof" onChange={(proof) => put({ proof })} />
              <Field label={tx('papers.f.self.on')} type="date" max={todayLocal()} value={p?.on ?? ''} onChange={(e) => put({ on: e.target.value })} />
            </div>
          </fieldset>
        );
      })}
      {(c.withdrawalsDeclared || f.checks.some((x) => x.key === 'self-withdrawal')) && <div className="ticks"><label><input type="checkbox" checked={c.withdrawalsDeclared ?? false} onChange={(e) => set({ withdrawalsDeclared: e.target.checked })} /><span>{tx('papers.f.withdrawals')}</span></label></div>}
      <Area label={tx('papers.f.remarks')} hint={tx('papers.f.remarks.hint')} value={c.remarks} onChange={(remarks) => set({ remarks })} />
    </div>
  );
}

function Report({ f, content: c, onChange }: Props) {
  const tx = useText();
  const set = (part: Partial<FilingContent>) => onChange({ ...c, ...part });
  if (!isReport(f.kind)) return null;
  const { required, offered } = sectionsOf(f.kind, f.facts);
  const summary = f.facts.contactSummary;
  const section = (k: SectionKey) => {
    const label = tx(`papers.section.${k}`);
    if (k === 'handover') {
      return (
        <fieldset className="ticks" key={k}>
          <legend>{label}</legend>
          <Area label={tx('papers.f.handoverTo')} value={c.handoverTo} rows={2} onChange={(handoverTo) => set({ handoverTo })} />
          <Field label={tx('papers.f.handoverOn')} type="date" value={c.handoverOn ?? ''} onChange={(e) => set({ handoverOn: e.target.value })} />
          <Area label={tx('papers.f.handoverOpen')} value={c.handoverOpen} rows={2} onChange={(handoverOpen) => set({ handoverOpen })} />
        </fieldset>
      );
    }
    const area = <Area key={k} label={label} hint={HINTED.includes(k) ? tx(`papers.hint.${k}` as TextKey) : undefined} value={c[k]} onChange={(v) => set({ [k]: v })}>
      {k === 'contacts' && summary && !c.contacts?.includes(summary) && <button type="button" className="btn" onClick={() => set({ contacts: [c.contacts, summary].filter(Boolean).join('\n') })}>{tx('papers.contacts.insert')}</button>}
    </Area>;
    if (k === 'need') return <div className="form" key={k}>{f.kind === 'annual_report' && <Pick label={tx('papers.f.outlook')} value={c.outlook} options={OUTLOOKS} name="papers.outlook" onChange={(outlook) => set({ outlook })} />}{area}</div>;
    if (k === 'care') return <div className="form" key={k}><Pick label={tx('papers.f.residence')} value={c.residence} options={RESIDENCES} name="papers.residence" onChange={(residence) => set({ residence })} />{area}</div>;
    return area;
  };
  return (
    <div className="form paper-form paper-report">
      {required.map(section)}
      {f.kind === 'annual_report' && (
        <fieldset className="ticks">
          <legend>{tx('papers.f.discussed')}</legend>
          <p>{tx('papers.f.discussed.hint')}</p>
          <Field label={tx('papers.f.discussedOn')} type="date" max={todayLocal()} value={c.discussedOn ?? ''} onChange={(e) => set({ discussedOn: e.target.value, notDiscussed: undefined })} />
          <Pick label={tx('papers.f.notDiscussed')} value={c.notDiscussed} options={NOT_DISCUSSED} name="papers.notDiscussed" onChange={(notDiscussed) => set({ notDiscussed, discussedOn: undefined })} />
        </fieldset>
      )}
      <details className="more" open={offered.some((k) => k !== 'handover' && f.content[k]) || undefined}>
        <summary>{tx('papers.more')}</summary>
        <p>{tx('papers.more.hint')}</p>
        <div className="form">{offered.map(section)}</div>
      </details>
      {f.kind !== 'initial_report' && (
        <fieldset className="ticks">
          <legend>{tx('papers.f.allowance')}</legend>
          <p>{tx('papers.f.allowance.hint')}</p>
          <Pick label={tx('papers.f.allowance.choice')} value={c.allowance} options={ALLOWANCE_CHOICES} name="papers.allowance" onChange={(allowance) => set({ allowance })} />
          {c.allowance && c.allowance !== 'waive' && <Field label={tx('papers.f.allowanceAccount')} hint={tx('papers.f.allowanceAccount.hint')} value={c.allowanceAccount ?? ''} maxLength={200} autoComplete="off" onChange={(e) => set({ allowanceAccount: e.target.value })} />}
        </fieldset>
      )}
    </div>
  );
}
const HINTED: readonly SectionKey[] = ['contacts', 'impression', 'goals', 'againstWill', 'need', 'consentNeed', 'view', 'situation', 'wishes', 'changes'];

function Area({ label, hint, value, rows = 4, onChange, children }: { label: string; hint?: string; value?: string; rows?: number; onChange: (v: string) => void; children?: ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <span className="hint" id={`${id}-hint`}>{hint}</span>}
      <textarea id={id} className="textarea" rows={rows} maxLength={20_000} value={value ?? ''} aria-describedby={hint ? `${id}-hint` : undefined} onChange={(e) => onChange(e.target.value)} />
      {children}
    </div>
  );
}

function Pick<const T extends string, const P extends string>({ label, value, options, name, onChange }: { label: string; value: T | undefined; options: readonly T[]; name: P; onChange: (v: T | undefined) => void }) {
  const id = useId();
  const tx = useText();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as T | undefined)}>
        <option value="">{tx('papers.pick')}</option>
        {options.map((o) => <option key={o} value={o}>{tx(`${name}.${o}` as TextKey)}</option>)}
      </select>
    </div>
  );
}
