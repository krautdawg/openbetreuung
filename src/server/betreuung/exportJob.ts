import { BRAND } from '../../shared/brand.ts';
import { formatDate } from '../../shared/dates.ts';
import { CATEGORY_LABEL, FILING_LABEL } from '../../shared/betreuung/labels.ts';
import { isUiLang, type UiLang } from '../../shared/lang.ts';
import { audit } from '../audit.ts';
import type { Db } from '../db.ts';
import { zip } from '../exports/zip.ts';
import { writeXlsx, type XlsxCell } from '../exports/xlsx.ts';
import { getBlob, putBlob } from '../files/store.ts';
import { lockErasures } from '../gdpr/service.ts';
import { JobError, type JobContext } from '../jobs/job.ts';
import { msg } from '../lang/index.ts';
import { can } from '../policy.ts';
import { PERSON_EXPORT } from '../routes/privacy.ts';
import { orgToday } from '../tenant.ts';
import { caseSections } from './art15.ts';
import { ledgerLines, loadBooks } from './balance.ts';

/** `params` of a `guardianship_export` job. */
export interface GuardianshipExportParams { guardianshipId: string }

/** Folder per purpose of a file; the papers get names of their own. */
const FOLDER: Record<string, string> = { receipt: 'belege', statement: 'kontoauszuege', evidence: 'nachweise', import: 'bankdateien', filing: 'papiere' };
const gone = () => new JobError('Die Betreuung wurde inzwischen gelöscht.');

/** A name for a ZIP entry: no folders, no control characters, and never the same one twice. */
function namer() {
  const used = new Set<string>();
  return (folder: string, wanted: string) => {
    // eslint-disable-next-line no-control-regex
    const safe = wanted.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_');
    const [, stem, ext] = /^(.*?)(\.[^.]{1,8})?$/s.exec(safe)!;
    let path = `${folder}/${safe}`;
    for (let n = 2; used.has(path.toLowerCase()); n++) path = `${folder}/${stem} (${n})${ext ?? ''}`;
    used.add(path.toLowerCase());
    return path;
  };
}

/** Every booking of one account, voided and proposed ones too, with the balance after each confirmed one. */
async function accountSheets(tx: Db, guardianshipId: string, lang: UiLang) {
  const books = await loadBooks(tx, guardianshipId);
  const all = await tx.selectFrom('ledger_entry').select(['id', 'account_id', 'booked_on', 'value_on', 'counterparty', 'counterparty_iban', 'purpose', 'explanation', 'category', 'amount_cents', 'status', 'void_reason']).where('guardianship_id', '=', guardianshipId).orderBy('booked_on').orderBy('position').execute();
  const header = (['day', 'value', 'party', 'iban', 'purpose', 'explanation', 'category', 'amount', 'balance', 'status', 'voided'] as const).map((k) => msg(lang, `data.export.col.${k}`));
  return books.accounts.map((a) => {
    const after = new Map(ledgerLines(books, a.id, { from: '0001-01-01', to: '9999-12-31' }).map((l) => [l.entry.id, l.balanceAfterCents]));
    const rows = all.filter((e) => e.account_id === a.id).map((e): XlsxCell[] => {
      const balance = after.get(e.id) ?? null;
      return [
        { date: e.booked_on }, e.value_on && { date: e.value_on }, e.counterparty, e.counterparty_iban, e.purpose, e.explanation,
        e.category && ((CATEGORY_LABEL[lang] as Record<string, string>)[e.category] ?? e.category), { cents: e.amount_cents }, balance === null ? null : { cents: balance }, msg(lang, `data.export.status.${e.status}`), e.void_reason,
      ];
    });
    return { name: `${a.position} ${a.label}.xlsx`, data: writeXlsx([{ name: msg(lang, 'data.export.sheet'), header, rows }]) };
  });
}

/** ZIP of one guardianship: all papers, all files, `daten.json`, one XLSX per account, `LIESMICH.txt` (design.md §3.9). */
export async function runGuardianshipExport({ db, job, actor, progress, owned }: JobContext): Promise<{ fileId: string }> {
  const { guardianshipId } = job.params as GuardianshipExportParams;
  if (!can(actor, 'exports', 'write')) throw new JobError('Diesen Export dürfen nur Betreuer:innen starten. Die Rolle wurde inzwischen entzogen.');
  await progress(0.05, 'Daten und Dateien werden gesammelt');
  const user = await db.selectFrom('app_user').select('ui_language').where('id', '=', actor.userId).executeTakeFirst();
  const lang: UiLang = isUiLang(user?.ui_language) ? user.ui_language : 'de';
  // One snapshot: figures, tables and list of files belong together even while someone keeps booking.
  const { today, sections, sheets, files, papers } = await db.transaction().setIsolationLevel('repeatable read').execute(async (tx) => {
    const g = await tx.selectFrom('guardianship').select('person_id').where('id', '=', guardianshipId).where('organization_id', '=', job.organization_id).executeTakeFirst();
    if (!g) throw gone();
    const person = await tx.selectFrom('person').selectAll().where('id', '=', g.person_id).executeTakeFirstOrThrow();
    return {
      today: await orgToday(tx, job.organization_id),
      sections: [['Stammdaten', [Object.fromEntries(Object.entries(PERSON_EXPORT).map(([col, label]) => [label, person[col as keyof typeof person]]))]], ...(await caseSections(tx, [guardianshipId]))] as [string, unknown[]][],
      sheets: await accountSheets(tx, guardianshipId, lang),
      files: await tx.selectFrom('file').select(['id', 'name', 'sha256', 'size_bytes', 'purpose', 'created_at']).where('guardianship_id', '=', guardianshipId).where('purpose', '<>', 'export').orderBy('created_at').orderBy('id').execute(),
      papers: await tx.selectFrom('filing').select(['kind', 'covers_to', 'version', 'pdf_file_id']).where('guardianship_id', '=', guardianshipId).where('pdf_file_id', 'is not', null).execute(),
    };
  });

  const place = namer();
  const entries: { name: string; data: Buffer }[] = [];
  const list = [];
  for (const [i, f] of files.entries()) {
    const paper = papers.find((p) => p.pdf_file_id === f.id);
    const path = place(FOLDER[f.purpose] ?? 'dateien', paper ? `${paper.covers_to} ${FILING_LABEL.de[paper.kind]}, Fassung ${paper.version}.pdf` : f.name);
    // getBlob compares the bytes with their hash: a damaged file stops the export instead of travelling along unnoticed.
    entries.push({ name: path, data: await getBlob(f.sha256) });
    list.push({ Pfad: path, Name: f.name, 'SHA-256': f.sha256, Bytes: f.size_bytes, Hochgeladen: f.created_at });
    if (i % 20 === 0) await progress(0.1 + (0.75 * i) / files.length);
  }
  for (const s of sheets) entries.push({ name: place('konten', s.name), data: s.data });
  const json = Buffer.from(JSON.stringify(Object.fromEntries([...sections, ['Dateien', list]]), null, 2), 'utf8');
  const readme = Buffer.from(`${msg(lang, 'data.export.readme', { app: BRAND.name, day: formatDate(today), files: files.length, papers: papers.length }).replace(/\n/g, '\r\n')}\r\n`, 'utf8');
  const bytes = zip([{ name: 'LIESMICH.txt', data: readme }, { name: 'daten.json', data: json }, ...entries]);

  await progress(0.9, 'Export wird verschlüsselt gespeichert');
  const sha = await putBlob(bytes);
  const fileId = await db.transaction().execute(async (tx) => {
    await owned(tx);
    // A deletion during the export would come back with it: same lock as anonymise(), then look again.
    await lockErasures(tx, job.organization_id);
    if (!(await tx.selectFrom('guardianship').select('id').where('id', '=', guardianshipId).executeTakeFirst())) throw gone();
    // The name stays free of the person: the audit log keeps it when the file expires.
    const f = await tx.insertInto('file').values({ organization_id: job.organization_id, guardianship_id: guardianshipId, purpose: 'export', sha256: sha, size_bytes: bytes.length, mime_type: 'application/zip', name: `${BRAND.name}-Betreuung-${today}.zip`, retention_class: 'temporary', uploaded_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
    await audit(tx, job.organization_id, actor, { action: 'export.guardianship', entityType: 'file', entityId: f.id, guardianshipId, diff: { files: [null, files.length], sha256: [null, sha] } });
    return f.id;
  });
  return { fileId };
}
