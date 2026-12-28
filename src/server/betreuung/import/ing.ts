import { csvImporter } from './table.ts';
import { ibanOf } from './text.ts';
import { rangeOf } from './range.ts';

/** ING: the balance after every booking. "Saldo" above the table is the balance of the download, so it is not used. */
export const ing = csvImporter('ing', 'ING', {
  header: ['Buchung', 'Wertstellungsdatum', 'Auftraggeber/Empfänger', 'Verwendungszweck', 'Saldo', 'Betrag'],
  bookedOn: 'Buchung',
  valueOn: 'Wertstellungsdatum',
  amount: 'Betrag',
  currency: 'Währung',
  balance: 'Saldo',
  party: (r) => ({ counterparty: r.get('Auftraggeber/Empfänger'), counterpartyIban: null, purpose: r.get('Verwendungszweck') }),
  frame: (around) => ({ ownIban: ibanOf(around.find((r) => r.cells[0] === 'IBAN')?.cells[1] ?? ''), ...rangeOf(around.find((r) => r.cells[0] === 'Zeitraum')?.cells[1]) }),
});
