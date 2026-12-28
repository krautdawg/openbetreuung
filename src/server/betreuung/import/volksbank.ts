import { csvImporter } from './table.ts';
import { ibanOf } from './text.ts';

/** Volksbank and Raiffeisenbank: the balance after every booking. */
export const volksbank = csvImporter('volksbank', 'Volksbank', {
  header: ['IBAN Auftragskonto', 'Buchungstag', 'Name Zahlungsbeteiligter', 'IBAN Zahlungsbeteiligter', 'Betrag', 'Saldo nach Buchung'],
  bookedOn: 'Buchungstag',
  valueOn: 'Valutadatum',
  amount: 'Betrag',
  currency: 'Waehrung',
  balance: 'Saldo nach Buchung',
  ownIban: 'IBAN Auftragskonto',
  party: (r) => ({ counterparty: r.get('Name Zahlungsbeteiligter'), counterpartyIban: ibanOf(r.get('IBAN Zahlungsbeteiligter')), purpose: r.get('Verwendungszweck') }),
});
