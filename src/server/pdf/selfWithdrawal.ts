import { formatDate } from '../../shared/dates.ts';
import { euro, facts, paperToSign } from './cashReceipt.ts';
import { drawTable } from './table.ts';

export interface SelfWithdrawals { personName: string; from: string; to: string; rows: { day: string; amountCents: number }[]; place: string | null }

/** Declaration of the person about money they withdrew alone, in German. The app fills in days and amounts, never the signature. */
export const selfWithdrawalPdf = (d: SelfWithdrawals): Promise<Buffer> =>
  paperToSign('Erklärung über selbst abgehobenes Geld', `Unterschrift ${d.personName}`, d.place, (doc, width) => {
    facts(doc, width, [['Name', d.personName], ['Zeitraum', `${formatDate(d.from)} bis ${formatDate(d.to)}`]]);
    doc.moveDown(1.2).font('text').fontSize(11).fillColor('#121d2a').text('Ich habe die folgenden Beträge selbst von meinem Konto abgehoben und das Geld für mich verwendet.', { width }).moveDown(0.8);
    drawTable(doc, {
      columns: [{ title: 'Tag', width: width * 0.6 }, { title: 'Betrag', width: width * 0.4, align: 'right' }],
      rows: [...d.rows.map((r) => ({ cells: [formatDate(r.day), euro(r.amountCents)] })), { cells: ['Zusammen', euro(d.rows.reduce((n, r) => n + r.amountCents, 0))], bold: true }],
      fontSize: 10.3,
    });
  });
