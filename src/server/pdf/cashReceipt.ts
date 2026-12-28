import PDFDocument from 'pdfkit';
import { formatDate } from '../../shared/dates.ts';
import { FONT, FONT_BOLD } from './letter.ts';

export interface CashReceipt { personName: string; day: string; amountCents: number; purpose: string | null; guardianName: string | null; place: string | null }

const mm = (v: number) => (v * 72) / 25.4;
const INK = '#121d2a';
const MUTED = '#3a4a5b';
export const euro = (cents: number) => (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });

/** One A4 page to sign by hand: title, what `body` draws, the line for place and day, the line for the signature. */
export function paperToSign(title: string, signer: string, place: string | null, body: (doc: PDFKit.PDFDocument, width: number) => void): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margins: { top: mm(25), left: mm(25), right: mm(20), bottom: mm(22) }, info: { Title: title } });
  doc.registerFont('text', FONT).registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  doc.font('bold').fontSize(20).fillColor(INK).text(title, { width }).moveDown(1);
  body(doc, width);
  // Room to write: the two lines stay together on one page.
  if (doc.y + mm(45) > doc.page.height - doc.page.margins.bottom) doc.addPage();
  const y = doc.y + mm(28);
  const half = (width - mm(10)) / 2;
  if (place) doc.font('text').fontSize(11).fillColor(INK).text(place, left, y - 16, { width: half });
  for (const [x, label] of [[left, 'Ort, Datum'], [left + half + mm(10), signer]] as const) {
    doc.moveTo(x, y).lineTo(x + half, y).lineWidth(0.8).strokeColor(INK).stroke();
    doc.font('text').fontSize(9.6).fillColor(MUTED).text(label, x, y + 4, { width: half });
  }
  doc.end();
  return done;
}

/** Label left, value right, a hairline below. */
export function facts(doc: PDFKit.PDFDocument, width: number, rows: [string, string][]) {
  const left = doc.page.margins.left;
  for (const [label, value] of rows) {
    const y = doc.y + 6;
    doc.font('text').fontSize(9.6).fillColor(MUTED).text(label, left, y + 1.5, { width: mm(45) });
    doc.font('text').fontSize(11).fillColor(INK).text(value, left + mm(45), y, { width: width - mm(45) });
    doc.moveTo(left, doc.y + 5).lineTo(left + width, doc.y + 5).lineWidth(0.3).strokeColor(MUTED).stroke();
    doc.y += 6;
  }
  doc.x = left;
}

/** Quittung to sign for cash handed to the person or a carer, in German. Nobody signs for them: name and signature stay empty. */
export const cashReceiptPdf = (d: CashReceipt): Promise<Buffer> =>
  paperToSign('Quittung über Bargeld', 'Unterschrift der Person, die das Geld bekommen hat', d.place, (doc, width) => {
    doc.font('bold').fontSize(24).text(euro(d.amountCents), { width }).moveDown(0.6);
    facts(doc, width, [
      ['Ausgezahlt am', formatDate(d.day)],
      ['Wofür', d.purpose ?? ' '],
      ['Aus der Barkasse von', d.personName],
      ['Ausgezahlt durch', d.guardianName ?? ' '],
      ['Geld bekommen hat (Name)', ' '],
    ]);
    doc.moveDown(1.2).font('text').fontSize(11).fillColor(INK).text('Ich habe diesen Betrag in bar bekommen.', { width });
  });
