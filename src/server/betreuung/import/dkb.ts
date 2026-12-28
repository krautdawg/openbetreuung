import { centsOr, csvImporter, dayOr } from './table.ts';
import { ibanOf } from './text.ts';

/** DKB: only a closing balance with its day above the table; money in names the payer, money out the payee. */
export const dkb = csvImporter('dkb', 'DKB', {
  header: ['Buchungsdatum', 'Wertstellung', 'Status', 'Zahlungspflichtige*r', 'Zahlungsempfänger*in', 'Betrag (€)'],
  bookedOn: 'Buchungsdatum',
  valueOn: 'Wertstellung',
  amount: 'Betrag (€)',
  pending: (r) => r.get('Status') !== 'Gebucht',
  party: (r, cents) => ({ counterparty: r.get(cents > 0 ? 'Zahlungspflichtige*r' : 'Zahlungsempfänger*in'), counterpartyIban: ibanOf(r.get('IBAN')), purpose: r.get('Verwendungszweck') }),
  frame: (around) => {
    const balance = around.find((r) => r.cells[0]!.startsWith('Kontostand vom '));
    return {
      ownIban: around.map((r) => ibanOf(r.cells[1] ?? '')).find(Boolean) ?? null,
      ...(balance && { closingCents: centsOr(balance.line, balance.cells[1] ?? ''), coversTo: dayOr(balance.line, balance.cells[0]!.slice('Kontostand vom '.length).replace(/:$/, '')) }),
    };
  },
});
