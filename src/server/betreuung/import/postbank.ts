import { centsOr, csvImporter, dayOr } from './table.ts';
import { rangeOf } from './range.ts';
import { ibanOf } from './text.ts';

/** Postbank and Deutsche Bank: opening above the table, closing below it. */
export const postbank = csvImporter('postbank', 'Postbank und Deutsche Bank', {
  header: ['Buchungstag', 'Wert', 'Begünstigter / Auftraggeber', 'IBAN / Kontonummer', 'Betrag', 'Soll', 'Haben'],
  bookedOn: 'Buchungstag',
  valueOn: 'Wert',
  amount: 'Betrag',
  currency: 'Währung',
  footer: (r) => r.cells[0] === 'Kontostand',
  party: (r) => ({ counterparty: r.get('Begünstigter / Auftraggeber'), counterpartyIban: ibanOf(r.get('IBAN / Kontonummer')), purpose: r.get('Verwendungszweck') }),
  frame: (around) => {
    const opening = around.find((r) => r.cells[0] === 'Letzter Kontostand');
    const closing = around.find((r) => r.cells[0] === 'Kontostand');
    const range = around.map((r) => rangeOf(r.cells[0])).find((r) => r.coversFrom);
    return {
      ownIban: around.map((r) => ibanOf(r.cells[2] ?? '')).find(Boolean) ?? null,
      ...range,
      ...(opening && { openingCents: centsOr(opening.line, opening.cells[4] ?? '') }),
      ...(closing && { closingCents: centsOr(closing.line, closing.cells[4] ?? ''), coversTo: dayOr(closing.line, closing.cells[1] ?? '') }),
    };
  },
});
