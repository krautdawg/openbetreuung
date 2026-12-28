import { useId, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, FileUp } from 'lucide-react';
import type { Me } from '../../../../shared/auth.ts';
import { MAX_FILE_BYTES } from '../../../../shared/documents.ts';
import { api, ApiError, own, uploadFile } from '../../../lib/api.ts';
import { todayLocal } from '../../../lib/hooks.ts';
import { useUiLang, useText } from '../../../lang/index.ts';
import type { Receipt } from '../../../../shared/betreuung/receipts.ts';
import './evidence.css';

/** Small parts of the evidence pages: receipts, bank statements, assets. */

export const mayWrite = (me: Me | null | undefined, module: 'ledger' | 'guardianships') => me?.permissions[module] === 'write';

/** One write at a time: busy, the refusal of the server, and everything on the page read again afterwards. */
export function useAct() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError>();
  async function act(work: () => Promise<unknown>, then?: () => void) {
    setBusy(true);
    setError(undefined);
    try {
      await work();
      await qc.invalidateQueries();
      then?.();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, act };
}

/** What went wrong, in the words of the server. Messages of a field in `shown` already stand at that field. */
export function Failure({ error, shown = [] }: { error: ApiError | null | undefined; shown?: string[] }) {
  if (!error) return null;
  const { title, detail, errors } = error.problem;
  const rest = (errors ?? []).filter((e) => !shown.includes(e.field));
  if (errors?.length && !rest.length) return null;
  return <div className="alert alert-error" role="alert"><strong>{title}</strong>{detail && <> {detail}</>}{rest.map((e) => <div key={e.field}>{e.message}</div>)}</div>;
}

const refuse = (field: string, message: string) => new ApiError({ type: 'validation', title: message, status: 400, errors: [{ field, message }] });
/** Whole cents of a <MoneyField>. An empty field is a missing answer, never 0. */
export function centsIn(f: FormData, name: string) {
  const v = String(f.get(name) ?? '');
  if (v === '' || v === 'NaN') throw refuse(name, own('evidence.need.amount'));
  return Number(v);
}
export function dayIn(f: FormData, name: string) {
  const v = String(f.get(name) ?? '');
  if (!v) throw refuse(name, own('evidence.need.day'));
  return v;
}
export function textIn(f: FormData, name: string, min: number) {
  const v = String(f.get(name) ?? '').trim();
  if (v.length < min) throw refuse(name, own('evidence.need.text'));
  return v;
}

const TYPES = 'application/pdf,image/jpeg,image/png,image/webp';
/** Opens the camera on a phone, or the files. The input itself stays in the page, so a screen reader and a test reach it by its label. */
export function PickFile({ camera, only, primary, busy, label, name, onFile }: { camera?: boolean; /** Only the PDF of a bank. */ only?: 'application/pdf'; primary?: boolean; busy?: boolean; label: string; /** Long name for the screen reader, when several stand on the page. */ name?: string; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const Icon = camera ? Camera : FileUp;
  return (
    <span className={camera ? 'pick only-touch' : 'pick'}>
      <button type="button" className={primary ? 'btn btn-primary' : 'btn'} aria-label={name} aria-busy={busy} disabled={busy} onClick={() => input.current?.click()}><Icon size={20} aria-hidden />{label}</button>
      <input ref={input} type="file" hidden aria-label={name ?? label} accept={camera ? 'image/*' : (only ?? TYPES)} {...(camera ? { capture: 'environment' as const } : {})} onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
    </span>
  );
}

export function checkSize(file: File) {
  if (file.size > MAX_FILE_BYTES) throw new ApiError({ type: 'too-large', title: own('shell.api.tooLarge'), status: 413 });
}

/** Sends a receipt, at once to its booking when there is one. Phones call every photo "image.jpg", so a photo is named by its day. */
export function useReceiptUpload(guardianshipId: string) {
  const tx = useText();
  const { busy, error, act } = useAct();
  const send = (file: File, opts: { entryId?: string; photo?: boolean } = {}, then?: (r: Receipt) => void) =>
    act(async () => {
      checkSize(file);
      const r = await uploadFile<Receipt>(`/guardianships/${guardianshipId}/receipts`, file, { entryId: opts.entryId, name: opts.photo ? `${tx('evidence.photoName', { day: todayLocal() })}.${file.type.split('/')[1] ?? 'jpg'}` : undefined });
      then?.(r);
    });
  return { busy, error, send };
}

/** Changes the receipts of one booking from what the server has now, so a link added elsewhere is not lost. */
export async function relink(guardianshipId: string, entryId: string, change: (ids: string[]) => string[]) {
  const all = await api<Receipt[]>(`/guardianships/${guardianshipId}/receipts`);
  await api(`/guardianships/${guardianshipId}/entries/${entryId}/receipts`, { method: 'PUT', body: { receiptIds: change(all.filter((r) => r.entries.some((e) => e.id === entryId)).map((r) => r.id)) } });
}

export const receiptUrl = (guardianshipId: string, id: string) => `/api/v1/guardianships/${guardianshipId}/receipts/${id}/file?inline=true`;

/** "1.3. bis 31.3.2026": the year once when it is the same. */
export function useSpan() {
  const { lang } = useUiLang();
  const tx = useText();
  return (from: string, to: string) => {
    const short = (d: string, year: boolean) => {
      const [y, m, t] = d.split('-').map(Number);
      return lang === 'en' ? `${t}/${m}${year ? `/${y}` : ''}` : `${t}.${m}.${year ? y : ''}`;
    };
    return tx('evidence.span', { from: short(from, from.slice(0, 4) !== to.slice(0, 4)), to: short(to, true) });
  };
}

/** Deleting asks once more in the same place. */
export function DeleteButton({ label, busy, onDelete }: { label: string; busy: boolean; onDelete: () => void }) {
  const tx = useText();
  const [asked, setAsked] = useState(false);
  if (!asked) return <button type="button" className="btn btn-danger" onClick={() => setAsked(true)}>{label}</button>;
  return (
    <span className="acts">
      <button type="button" className="btn btn-danger" autoFocus disabled={busy} onClick={onDelete}>{tx('evidence.deleteYes')}</button>
      <button type="button" className="btn" onClick={() => setAsked(false)}>{tx('shell.cancel')}</button>
    </span>
  );
}

/** Label, native select, hint: the select twin of <Field>. */
export function Pick({ label, children, ...select }: { label: string; children: ReactNode } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label><select id={id} className="select" {...select}>{children}</select></div>;
}
