import { csvImporter } from './table.ts';

/** Commerzbank: no balance; the other account stands only inside "Buchungstext"; older files lack the last three columns. */
export const commerzbank = csvImporter('commerzbank', 'Commerzbank', {
  header: ['Buchungstag', 'Wertstellung', 'Umsatzart', 'Buchungstext', 'Betrag', 'IBAN Kontoinhaber'],
  bookedOn: 'Buchungstag',
  valueOn: 'Wertstellung',
  amount: 'Betrag',
  currency: 'Währung',
  ownIban: 'IBAN Kontoinhaber',
  party: (r, cents) => ({
    counterparty: r.get(cents > 0 ? 'Sender' : 'Empfänger'),
    // Digits only: a creditor id ("DE98ZZZ…") is no account.
    counterpartyIban: r.get('Buchungstext').match(/\bDE\d{20}\b/g)?.find((i) => i !== r.get('IBAN Kontoinhaber')) ?? null,
    purpose: r.get('Verwendungszweck') || r.get('Buchungstext'),
  }),
});
