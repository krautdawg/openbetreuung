import { csvImporter } from './table.ts';
import { ibanOf } from './text.ts';

/** Sparkasse, "CSV-CAMT V8": no balance in the file, pending bookings marked in the last column. */
export const sparkasse = csvImporter('sparkasse', 'Sparkasse (CSV-CAMT)', {
  header: ['Auftragskonto', 'Buchungstag', 'Valutadatum', 'Beguenstigter/Zahlungspflichtiger', 'Kontonummer/IBAN', 'Betrag', 'Waehrung', 'Info'],
  bookedOn: 'Buchungstag',
  valueOn: 'Valutadatum',
  amount: 'Betrag',
  currency: 'Waehrung',
  ownIban: 'Auftragskonto',
  pending: (r) => /vorgemerkt/i.test(r.get('Info')),
  party: (r) => ({ counterparty: r.get('Beguenstigter/Zahlungspflichtiger'), counterpartyIban: ibanOf(r.get('Kontonummer/IBAN')), purpose: r.get('Verwendungszweck') }),
});
