import PDFDocument from 'pdfkit';
import { formatDate } from '../../../shared/dates.ts';
import { euro } from '../../betreuung/papers/words.ts';
import type { Snapshot } from '../../betreuung/papers/snapshot.ts';
import { FONT, FONT_BOLD } from '../letter.ts';

/** The building blocks of every paper: A4, always light, Source Sans 3 (DESIGN.md, "PDF"). Colours mirror the light tokens. */
export const INK = '#121d2a';
const MUTED = '#3a4a5b';
const LINE = '#cbd6e0';
export const BODY = 11;
export const TABLE = 10.3;
export const NOTE = 9.6;
const FOOT = 9.2;
const LEFT = 62;
const RIGHT = 48;

export const ACCOUNT_SENTENCE = 'Geordnete Zusammenstellung nach § 1865 Abs. 3 BGB. Kein Beleg. Kontoauszüge der Bank und Belege sind beizufügen.';

/** `sentence`: the fixed sentence at the foot of every page; without it the page has more room. */
export function newSheet(s: Snapshot, title: string, sentence?: string) {
  const doc = new PDFDocument({
    size: 'A4', margins: { top: 46, left: LEFT, right: RIGHT, bottom: sentence ? 72 : 50 }, bufferPages: true, lang: 'de',
    // The day of the paper, not the moment of printing: the same snapshot gives the same file.
    info: { Title: title, Author: s.guardian.name ?? '', CreationDate: new Date(`${s.createdOn}T12:00:00Z`) },
  });
  doc.registerFont('text', FONT).registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => doc.on('end', () => resolve(Buffer.concat(chunks))).on('error', reject));
  const width = doc.page.width - LEFT - RIGHT;
  const right = LEFT + width;
  const bottom = () => doc.page.height - doc.page.margins.bottom;

  const sheet = {
    doc, width,
    /** Starts a new page unless this much still fits. */
    room(h: number) {
      if (doc.y + h > bottom()) doc.addPage();
    },
    gap(h: number) {
      doc.y += h;
    },
    text(t: string, o: { size?: number; bold?: boolean; muted?: boolean; gap?: number } = {}) {
      doc.font(o.bold ? 'bold' : 'text').fontSize(o.size ?? BODY).fillColor(o.muted ? MUTED : INK).text(t, LEFT, doc.y, { width, lineGap: 1.5 });
      doc.y += o.gap ?? 4;
    },
    heading(t: string) {
      // Never the last line of a page.
      sheet.room(62);
      doc.y += 9;
      sheet.text(t, { size: 12.5, bold: true, gap: 3 });
    },
    /** One stroke under an amount: calculated or declared. Two: it matches the bank statement or the counted cash. */
    strokes(x: number, y: number, w: number, proven: boolean) {
      doc.lineWidth(1).strokeColor(INK).moveTo(x - w, y).lineTo(x, y).stroke();
      if (proven) doc.moveTo(x - w, y + 3).lineTo(x, y + 3).stroke();
    },
    /** An addition as on paper: lines, a rule, the result with its strokes. */
    addition(lines: [string, string][], total: [string, string], proven: boolean) {
      sheet.room(lines.length * 22 + 60);
      doc.y += 10;
      for (const [label, value] of lines) {
        const y = doc.y;
        doc.font('text').fontSize(12).fillColor(MUTED).text(label, LEFT, y, { width: width * 0.6 });
        const next = doc.y;
        doc.fillColor(INK).text(value, LEFT, y, { width, align: 'right' });
        doc.y = Math.max(next, doc.y) + 3;
      }
      doc.lineWidth(1).strokeColor(INK).moveTo(LEFT, doc.y).lineTo(right, doc.y).stroke();
      const y = doc.y + 8;
      doc.font('bold').fontSize(12).fillColor(INK).text(total[0], LEFT, y + 6, { width: width * 0.6 });
      doc.fontSize(19).text(total[1], LEFT, y, { width, align: 'right' });
      sheet.strokes(right, y + 26, doc.widthOfString(total[1]) + 3, proven);
      doc.y = y + 36;
    },
    /** The closing balance under an account sheet, small enough to stay on the page of its last bookings. */
    closing(label: string, value: string, proven: boolean, word: string) {
      sheet.room(24);
      const y = doc.y + 5;
      doc.font('bold').fontSize(12).fillColor(INK).text(label, LEFT, y, { lineBreak: false });
      const next = LEFT + doc.widthOfString(label) + 10;
      doc.text(value, LEFT, y, { width, align: 'right', lineBreak: false });
      sheet.strokes(right, y + 17, doc.widthOfString(value) + 3, proven);
      doc.font('text').fontSize(NOTE).fillColor(MUTED).text(word, next, y + 2.5, { lineBreak: false });
      doc.x = LEFT;
      doc.y = y + 27;
    },
    /** Balances per account; the last column carries the strokes. */
    balances(head: string[], rows: { label: string; lines: string[]; cells: string[]; proven: boolean }[]) {
      const cols = [width - 4 * 78, 78, 78, 78, 78];
      const row = (cells: string[], y: number, boldLast: boolean, bold = false) => cells.forEach((c, i) => {
        doc.font(bold || (boldLast && i === 4) ? 'bold' : 'text').fontSize(TABLE).fillColor(INK).text(c, LEFT + cols.slice(0, i).reduce((n, w) => n + w, 0), y, { width: cols[i]! - (i === 4 ? 0 : 8), align: i ? 'right' : 'left' });
      });
      sheet.room(70);
      let y = doc.y;
      row(head, y, false, true);
      doc.y = y + 17;
      doc.lineWidth(1).strokeColor(INK).moveTo(LEFT, doc.y).lineTo(right, doc.y).stroke();
      for (const r of rows) {
        doc.font('text').fontSize(NOTE);
        const notes = r.lines.join(', ');
        const h = 32 + (notes ? doc.heightOfString(notes, { width: cols[0]! - 8 }) - 8 : 0);
        sheet.room(h + 6);
        y = doc.y + 6;
        row([r.label, ...r.cells], y, true);
        doc.font('bold').fontSize(TABLE);
        const w = doc.widthOfString(r.cells[3]!);
        sheet.strokes(right, y + 16, w + 3, r.proven);
        const labelBottom = y + doc.font('text').heightOfString(r.label, { width: cols[0]! - 8 });
        if (notes) doc.fontSize(NOTE).fillColor(MUTED).text(notes, LEFT, labelBottom, { width: cols[0]! - 8 });
        doc.y = Math.max(notes ? doc.y : labelBottom, y + 21) + 5;
        doc.lineWidth(0.5).strokeColor(LINE).moveTo(LEFT, doc.y).lineTo(right, doc.y).stroke();
      }
      doc.y += 8;
    },
    /** The assurance and the empty lines for place, day and signature stay together. */
    sign(assurance: string) {
      const page = doc.bufferedPageRange().count;
      sheet.room(doc.font('text').fontSize(BODY).heightOfString(assurance, { width, lineGap: 1.5 }) + 62);
      // Alone on a new page, the signature must still say what it belongs to.
      if (doc.bufferedPageRange().count > page) sheet.text([title, s.person.name, s.fileNumber].filter(Boolean).join(', '), { bold: true });
      doc.y += 8;
      sheet.text(assurance);
      const y = doc.y + 32;
      const split = LEFT + width * 0.4;
      doc.lineWidth(0.8).strokeColor(INK).moveTo(LEFT, y).lineTo(split, y).stroke().moveTo(split + 24, y).lineTo(right, y).stroke();
      doc.font('text').fontSize(NOTE).fillColor(MUTED).text('Ort, Datum', LEFT, y + 4, { lineBreak: false });
      doc.text(['Unterschrift', s.guardian.name].filter(Boolean).join(' '), split + 24, y + 4, { width: right - split - 24 });
    },
    /** Sender, court, file number, title and what the paper is about. */
    head(about: string) {
      if (s.guardian.name || s.guardian.lines.length) sheet.text([s.guardian.name, s.guardian.lines.join(', ')].filter(Boolean).join('\n'), { size: NOTE, muted: true, gap: 12 });
      const y = doc.y;
      doc.font('text').fontSize(NOTE).fillColor(MUTED).text('Geschäftsnummer', LEFT, y, { width, align: 'right' });
      doc.font('bold').fontSize(12.5).fillColor(INK).text(s.fileNumber ?? 'noch nicht bekannt', LEFT, y + 12, { width, align: 'right' });
      doc.font('text').fontSize(BODY).text([`An das ${s.court.name ?? 'Betreuungsgericht'}`, ...(s.court.name ? ['Betreuungsgericht'] : []), ...s.court.lines].join('\n'), LEFT, y, { width: width * 0.62, lineGap: 1.5 });
      doc.y = Math.max(doc.y, y + 32) + 12;
      sheet.text(title, { size: 24, bold: true, gap: 4 });
      sheet.text(about, { size: 11.5 });
      if (s.correctionReason) sheet.text(`Fassung ${s.edition}. Sie ersetzt die Fassung ${s.edition - 1}. Grund: ${s.correctionReason}`);
    },
    /** Page numbers, the fixed sentence and the marks go on every page at the end, when the number of pages is known. */
    finish(o: { draft: boolean; demo: boolean }) {
      const { start, count } = doc.bufferedPageRange();
      const line = [s.person.name, s.fileNumber, `Fassung ${s.edition}`, `erstellt am ${formatDate(s.createdOn)}`, o.draft ? 'Entwurf, nicht zum Einreichen' : null].filter(Boolean).join(' · ');
      for (let i = start; i < start + count; i++) {
        doc.switchToPage(i);
        // The footer lies in the margin; without this pdfkit would start a new page for it.
        doc.page.margins.bottom = 0;
        for (const word of [o.draft && 'ENTWURF', o.demo && 'DEMO'].filter((x): x is string => !!x)) {
          const y = doc.page.height / 2 + (word === 'DEMO' && o.draft ? 130 : 0);
          doc.save().rotate(-35, { origin: [doc.page.width / 2, y] }).font('bold').fontSize(92).fillColor(word === 'DEMO' ? '#8a5fb0' : '#4f6072').opacity(0.16)
            .text(word, 0, y - 60, { width: doc.page.width, align: 'center', lineBreak: false }).restore().opacity(1);
        }
        const y = doc.page.height - 60;
        doc.font('text').fontSize(FOOT).fillColor(MUTED);
        if (sentence) doc.text(sentence, LEFT, y, { width });
        doc.text(line, LEFT, y + 26, { width: width - 90, lineBreak: false, ellipsis: true, height: 12 });
        doc.text(`Seite ${i - start + 1} von ${count}`, LEFT, y + 26, { width, align: 'right', lineBreak: false });
      }
      doc.end();
      return done;
    },
  };
  return sheet;
}
export type Sheet = ReturnType<typeof newSheet>;

/** Amounts of an addition: movements carry their sign, zero does not. */
export const signed = (cents: number | null) => (cents === null || cents === 0 ? euro(cents) : cents > 0 ? `+ ${euro(cents)}` : euro(cents).replace('−', '− '));
