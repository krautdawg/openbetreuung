import { degrees, PDFDocument as PdfLib, type PDFPage } from 'pdf-lib';
import { FILING_LABEL } from '../../../shared/betreuung/labels.ts';
import { formatDate } from '../../../shared/dates.ts';
import { audit } from '../../audit.ts';
import { zip } from '../../exports/zip.ts';
import { getBlob, putBlob } from '../../files/store.ts';
import { JobError, type JobContext } from '../../jobs/job.ts';
import { renderReceiptIndex, renderStrip } from '../../pdf/papers/receipts.ts';
import { can, restrictedFields } from '../../policy.ts';
import { readReceipt } from '../images.ts';
import type { PaperReceipt, Snapshot } from './snapshot.ts';
import { accountTable } from './table.ts';

/** `params` of a `filing_pack` job. */
export interface FilingPackParams { guardianshipId: string; filingId: string }

/** A name every system can unpack: no path, no reserved characters. */
// eslint-disable-next-line no-control-regex
const safe = (name: string) => name.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').replace(/^\.+/, '').slice(0, 120) || 'Datei';

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 28;
const STRIP = 46;

/** Turned by `angle` clockwise and fitted under the strip, as large as the sheet allows. */
function place(width: number, height: number, angle: number) {
  const turned = angle % 180 !== 0;
  const [w, h] = turned ? [height, width] : [width, height];
  const scale = Math.min((A4[0] - 2 * MARGIN) / w, (A4[1] - STRIP - 2 * MARGIN) / h);
  const [boxW, boxH] = [w * scale, h * scale];
  const left = (A4[0] - boxW) / 2;
  const low = A4[1] - STRIP - MARGIN - boxH;
  // pdf-lib turns counterclockwise around the lower left corner of the unturned picture.
  const [x, y] = angle === 90 ? [left, low + boxH] : angle === 180 ? [left + boxW, low + boxH] : angle === 270 ? [left + boxW, low] : [left, low];
  return { x, y, width: width * scale, height: height * scale, rotate: degrees(-angle) };
}

/** Every receipt on A4 with its number in a strip above. False: the file cannot be placed (protected, damaged, too large, WebP). */
async function addReceipt(out: PdfLib, strip: (r: PaperReceipt, page: number, pages: number) => Promise<PDFPage>, r: PaperReceipt, bytes: Buffer) {
  try {
    const file = readReceipt(bytes);
    if (file.mimeType === 'application/pdf') {
      const src = await PdfLib.load(file.bytes);
      const pages = src.getPages();
      const embedded = await out.embedPages(pages);
      if (!embedded.length) return false;
      for (const [i, e] of embedded.entries()) {
        const page = await strip(r, i + 1, embedded.length);
        page.drawPage(e, place(e.width, e.height, ((pages[i]!.getRotation().angle % 360) + 360) % 360));
      }
      return true;
    }
    const image = file.mimeType === 'image/jpeg' ? await out.embedJpg(file.bytes) : file.mimeType === 'image/png' ? await out.embedPng(file.bytes) : null;
    if (!image) return false;
    (await strip(r, 1, 1)).drawImage(image, place(image.width, image.height, file.rotate));
    return true;
  } catch {
    return false;
  }
}

/** ZIP for the court: paper, receipts, bank statements, account sheets (design.md §3.8). */
export async function runFilingPack({ db, job, actor, progress, owned }: JobContext): Promise<{ fileId: string }> {
  const { guardianshipId, filingId } = job.params as FilingPackParams;
  if (!can(actor, 'filings', 'write') || restrictedFields(actor).has('birth_date')) throw new JobError('Für diese Mappe fehlt Dir das Recht an den Papieren.');
  const f = await db.selectFrom('filing').selectAll().where('id', '=', filingId).where('guardianship_id', '=', guardianshipId).where('organization_id', '=', job.organization_id).executeTakeFirst();
  if (!f?.pdf_sha256) throw new JobError('Dieses Papier ist noch nicht abgeschlossen.');
  const s = f.snapshot as Snapshot;
  const label = FILING_LABEL.de[f.kind];
  const files: { name: string; data: Buffer }[] = [{ name: `01_${label}.pdf`, data: await getBlob(f.pdf_sha256) }];

  const receipts = s.receipts ?? [];
  if (receipts.length) {
    const stored = new Map((await db.selectFrom('file').select(['id', 'sha256', 'name']).where('guardianship_id', '=', guardianshipId).where('id', 'in', receipts.map((r) => r.fileId)).execute()).map((x) => [x.id, x]));
    const out = await PdfLib.create();
    const index = await PdfLib.load(await renderReceiptIndex(s));
    for (const p of await out.copyPages(index, index.getPageIndices())) out.addPage(p);
    const strip = renderStrip(out);
    for (const [i, r] of receipts.entries()) {
      const file = stored.get(r.fileId);
      if (!file) throw new JobError(`Der Beleg ${r.no} ist nicht mehr gespeichert.`);
      const bytes = await getBlob(file.sha256);
      if (!(await addReceipt(out, strip.page, r, bytes))) {
        const name = `${r.no}_${safe(file.name)}`;
        await strip.placeholder(r, file.name, `02_Belege/${name}`);
        files.push({ name: `02_Belege/${name}`, data: bytes });
      }
      await progress(0.1 + (0.6 * (i + 1)) / receipts.length, 'Belege werden zusammengestellt');
    }
    files.push({ name: '02_Belege.pdf', data: Buffer.from(await out.save()) });
  }

  if (f.kind === 'account' || f.kind === 'final_account') {
    // The bank's own files, byte for byte: never merged, never printed anew.
    const statements = await db.selectFrom('account_statement').innerJoin('file', 'file.id', 'account_statement.file_id').innerJoin('money_account', 'money_account.id', 'account_statement.account_id')
      .select(['file.sha256', 'file.name', 'money_account.label', 'money_account.position', 'account_statement.covers_from', 'account_statement.covers_to'])
      .where('account_statement.guardianship_id', '=', guardianshipId).where('account_statement.source', '=', 'statement').where('account_statement.covers_to', '>=', f.covers_from)
      .where((eb) => eb(eb.fn.coalesce('account_statement.covers_from', 'account_statement.covers_to'), '<=', f.covers_to))
      .orderBy('money_account.position').orderBy('account_statement.covers_to').orderBy('account_statement.id').execute();
    for (const [i, x] of statements.entries()) files.push({ name: `03_Kontoauszuege/${String(i + 1).padStart(2, '0')}_${safe(x.label)}_bis_${x.covers_to}_${safe(x.name)}`, data: await getBlob(x.sha256) });
    if (s.accounts.some((a) => a.hasLedger && !a.selfManaged)) files.push({ name: '04_Kontenblaetter.xlsx', data: accountTable(s) });
  }

  await progress(0.9, 'Mappe wird verschlüsselt gespeichert');
  files.sort((a, b) => a.name.localeCompare(b.name));
  const data = zip(files);
  const sha256 = await putBlob(data);
  return db.transaction().execute(async (tx) => {
    await owned(tx);
    const now = await tx.selectFrom('filing').select('pdf_sha256').where('id', '=', f.id).forShare().executeTakeFirst();
    if (now?.pdf_sha256 !== f.pdf_sha256) throw new JobError(`${label} bis ${formatDate(f.covers_to)} wurde inzwischen wieder geöffnet. Erstelle die Mappe nach dem Abschluss neu.`);
    const file = await tx.insertInto('file').values({ organization_id: job.organization_id, guardianship_id: guardianshipId, purpose: 'export', name: `Mappe-${label}-${f.covers_to}.zip`, mime_type: 'application/zip', sha256, size_bytes: data.length, retention_class: 'temporary', uploaded_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
    await audit(tx, job.organization_id, actor, { action: 'export.filing_pack', entityType: 'filing', entityId: f.id, guardianshipId, diff: { files: [null, files.length], sha256: [null, sha256] } });
    return { fileId: file.id };
  });
}
