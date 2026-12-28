import { PDFDocument as PdfLib, type PDFPage } from 'pdf-lib';
import PDFDocument from 'pdfkit';
import { formatDate } from '../../../shared/dates.ts';
import type { PaperReceipt, Snapshot } from '../../betreuung/papers/snapshot.ts';
import { euro } from '../../betreuung/papers/words.ts';
import { FONT, FONT_BOLD } from '../letter.ts';
import { receiptIndex } from './accounts.ts';
import { INK, newSheet, NOTE } from './sheet.ts';

/** First pages of 02_Belege.pdf: the same index as in the paper. */
export function renderReceiptIndex(s: Snapshot) {
  const p = newSheet(s, 'Belegverzeichnis');
  p.text([s.person.name, s.fileNumber].filter(Boolean).join(', '), { size: NOTE, muted: true, gap: 8 });
  receiptIndex(p, s, false);
  return p.finish({ draft: false, demo: false });
}

/** One A4 page with a strip on top; pdf-lib cannot embed our TrueType font without another package, so pdfkit draws it. */
async function stripPage(r: PaperReceipt, right: string, body?: string) {
  const doc = new PDFDocument({ size: 'A4', margin: 28, info: { CreationDate: new Date(0) } });
  doc.registerFont('text', FONT).registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const width = doc.page.width - 56;
  doc.font('bold').fontSize(15).fillColor(INK).text(`Beleg ${r.no}`, 28, 22, { width: 120, lineBreak: false });
  const about = [r.label, r.datedOn && `vom ${formatDate(r.datedOn)}`, r.amountCents !== null && euro(r.amountCents), r.alsoFor.length > 0 && `auch für ${r.alsoFor.slice(0, 12).join(', ')}${r.alsoFor.length > 12 ? ` und ${r.alsoFor.length - 12} weitere` : ''}`].filter(Boolean).join(', ');
  doc.font('text').fontSize(NOTE).text(about, 128, 20, { width: width - 160, height: 24, ellipsis: true });
  doc.text(right, 28, 26, { width, align: 'right', lineBreak: false });
  doc.lineWidth(1).strokeColor(INK).moveTo(28, 48).lineTo(28 + width, 48).stroke();
  if (body) doc.fontSize(12).text(body, 28, 90, { width });
  doc.end();
  return PdfLib.load(await done);
}

/** Adds numbered pages for receipts to a document. */
export function renderStrip(out: PdfLib) {
  const add = async (src: PdfLib): Promise<PDFPage> => out.addPage((await out.copyPages(src, [0]))[0]!);
  return {
    page: async (r: PaperReceipt, page: number, pages: number) => add(await stripPage(r, pages > 1 ? `Blatt ${page} von ${pages}` : '')),
    placeholder: async (r: PaperReceipt, name: string, path: string) => add(await stripPage(r, '', `Diese Datei lässt sich hier nicht einfügen, zum Beispiel weil sie geschützt ist:\n\n${name}\n\nSie liegt einzeln in der Mappe unter ${path}.`)),
  };
}
