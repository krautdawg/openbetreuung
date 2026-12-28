import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { CONTACT_KINDS } from '../../../../shared/betreuung/common.ts';
import type { Contact } from '../../../../shared/betreuung/contacts.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { Sheet } from '../../../components/Sheet.tsx';
import { api } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import { useText } from '../../../lang/index.ts';
import { ErrorNote, useAct, useCase } from '../case/parts.tsx';
import { useCaseId, type PageProps } from '../shared/case.ts';

/** /b/:id/kontakte: visits and calls for the yearly report; what an agent proposed stands on top until a person confirms it. */
export function Contacts({ me }: PageProps) {
  const id = useCaseId();
  const tx = useText();
  const act = useAct();
  const [query] = useSearchParams();
  const onlyProposed = query.get('status') === 'proposed';
  const { data: g } = useCase(id);
  const { data, isError } = useQuery({ queryKey: ['guardianships', id, 'contacts'], queryFn: () => api<Contact[]>(`/guardianships/${id}/contacts`) });
  const [edit, setEdit] = useState<Contact | 'new' | null>(null);
  useTitle(tx('nav.contacts'));
  const mayWrite = me.permissions.guardianships === 'write' && g?.status !== 'closed';
  const proposed = data?.filter((c) => c.status === 'proposed') ?? [];
  const kept = data?.filter((c) => c.status === 'confirmed') ?? [];
  const years = [...new Set(kept.map((c) => c.happenedOn.slice(0, 4)))];
  const confirm = (ids: string[]) => void act.run(() => api(`/guardianships/${id}/contacts/confirm`, { method: 'POST', body: { ids } }));
  const row = (c: Contact) => <Row key={c.id} c={c} busy={act.busy} onEdit={mayWrite ? () => setEdit(c) : undefined} onConfirm={mayWrite && c.status === 'proposed' ? () => confirm([c.id]) : undefined} />;
  return (
    <div className="page">
      <PageHead title={tx('nav.contacts')} intro={tx('case.contacts.intro')} actions={mayWrite && <button className="btn btn-primary" onClick={() => setEdit('new')}><Plus size={20} aria-hidden />{tx('case.contacts.add')}</button>} />
      {isError && <p role="alert">{tx('shell.failed')}</p>}
      <ErrorNote error={act.error} />
      {(proposed.length > 0 || onlyProposed) && data && (
        <section aria-labelledby="vorschlaege">
          <h2 id="vorschlaege">{tx('case.contacts.proposed')}</h2>
          <p className="case-lead">{tx(proposed.length ? 'case.contacts.proposed.intro' : 'case.contacts.proposed.none')}</p>
          {proposed.length > 0 && <ul className="rows">{proposed.map(row)}</ul>}
          {proposed.length > 1 && mayWrite && <div className="actions-row"><button className="btn" disabled={act.busy} onClick={() => confirm(proposed.map((c) => c.id))}>{tx('case.contacts.confirmAll', { count: proposed.length })}</button></div>}
        </section>
      )}
      {onlyProposed ? <p className="case-note"><Link to={`/b/${id}/kontakte`}>{tx('case.contacts.all')}</Link></p> : (
        <>
          {data && !kept.length && <p className="case-lead case-section">{tx('case.contacts.none')}</p>}
          {years.map((y, i) => {
            const list = kept.filter((c) => c.happenedOn.startsWith(y));
            const sums = CONTACT_KINDS.map((k) => ({ k, n: list.filter((c) => c.kind === k).length })).filter((s) => s.n);
            return (
              <section key={y} aria-labelledby={`y${y}`} className={i || proposed.length ? 'case-section' : undefined}>
                <h2 id={`y${y}`}>{y}</h2>
                <p className="case-lead">{sums.map((s) => `${tx(`bt.contact.${s.k}`)}: ${s.n}`).join(', ')}</p>
                <ul className="rows">{list.map(row)}</ul>
              </section>
            );
          })}
        </>
      )}
      <Sheet title={edit === 'new' || !edit ? tx('case.contacts.add') : tx('case.contacts.edit')} open={edit !== null} onClose={() => setEdit(null)}>
        {edit && <ContactForm key={edit === 'new' ? 'new' : edit.id} id={id} c={edit === 'new' ? undefined : edit} onDone={() => setEdit(null)} />}
      </Sheet>
    </div>
  );
}

function Row({ c, busy, onEdit, onConfirm }: { c: Contact; busy: boolean; onEdit?: () => void; onConfirm?: () => void }) {
  const tx = useText();
  const f = useFormat();
  const what = `${tx(`bt.contact.${c.kind}`)}, ${f.day(c.happenedOn)}`;
  const more = [c.place, c.minutes && tx('case.contacts.minutes', { count: c.minutes })].filter(Boolean).join(', ');
  return (
    <li className="duty">
      <b>{what}</b>
      {more && <span>{more}</span>}
      {c.note && <p className="remark">{c.note}</p>}
      {c.createdBy && <small>{tx(c.viaAgent ? 'case.contacts.byAgent' : 'case.contacts.by', { name: c.createdBy })}</small>}
      {(onEdit || onConfirm) && (
        <div className="contact-actions">
          {onConfirm && <button className="btn" disabled={busy} onClick={onConfirm} aria-label={`${tx('case.contacts.confirm')}: ${what}`}>{tx('case.contacts.confirm')}</button>}
          {onEdit && <button className="btn btn-ghost" onClick={onEdit} aria-label={`${tx('case.contacts.change')}: ${what}`}>{tx('case.contacts.change')}</button>}
        </div>
      )}
    </li>
  );
}

function ContactForm({ id, c, onDone }: { id: string; c?: Contact; onDone: () => void }) {
  const tx = useText();
  const act = useAct();
  const url = `/guardianships/${id}/contacts`;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim() || null;
    const body = { happenedOn: text('happenedOn') ?? '', kind: data.get('kind'), place: text('place'), minutes: text('minutes') ? Number(text('minutes')) : null, note: text('note') };
    void act.run(() => (c ? api(`${url}/${c.id}`, { method: 'PATCH', body, ifMatch: c.version }) : api(url, { method: 'POST', body })), onDone);
  }
  return (
    <form className="form case-form" onSubmit={submit} noValidate>
      <Field label={tx('case.contacts.day')} name="happenedOn" type="date" max={todayLocal()} defaultValue={c?.happenedOn ?? todayLocal()} error={act.error?.fieldError('happenedOn')} />
      <div className="field"><label htmlFor="contact-kind">{tx('case.contacts.kind')}</label><select id="contact-kind" name="kind" className="select" defaultValue={c?.kind ?? 'visit'}>{CONTACT_KINDS.map((k) => <option key={k} value={k}>{tx(`bt.contact.${k}`)}</option>)}</select></div>
      <Field label={tx('case.contacts.place')} name="place" maxLength={120} defaultValue={c?.place ?? ''} error={act.error?.fieldError('place')} autoComplete="off" />
      <Field label={tx('case.contacts.duration')} name="minutes" type="number" min={1} max={1440} inputMode="numeric" defaultValue={c?.minutes ?? ''} error={act.error?.fieldError('minutes')} />
      <div className="field"><label htmlFor="contact-note">{tx('case.contacts.note')}</label><textarea id="contact-note" name="note" className="textarea" maxLength={4000} defaultValue={c?.note ?? ''} aria-describedby="contact-note-hint" /><span className="hint" id="contact-note-hint">{tx('case.contacts.note.hint')}</span></div>
      <ErrorNote error={act.error} shown={['happenedOn', 'place', 'minutes']} />
      <div className="actions-row">
        <button className="btn btn-primary" aria-busy={act.busy} disabled={act.busy}>{tx('shell.save')}</button>
        {c && <button type="button" className="btn btn-danger" disabled={act.busy} onClick={() => void act.run(() => api(`${url}/${c.id}`, { method: 'DELETE' }), onDone)}>{tx('case.delete')}</button>}
      </div>
    </form>
  );
}
