import { centsOr, csvImporter } from './table.ts';
import { rangeOf } from './range.ts';
import { ibanOf } from './text.ts';

/** "Auftraggeber: … Kto/IBAN: … Buchungstext: … Ref. …" in one cell. */
function split(cell: string) {
  const at = cell.indexOf('Buchungstext:');
  const head = at < 0 ? '' : cell.slice(0, at);
  const text = at < 0 ? cell : cell.slice(at + 'Buchungstext:'.length);
  const ref = text.lastIndexOf('Ref. ');
  const bankRef = ref < 0 ? '' : text.slice(ref + 5).trim();
  const [party = '', account = ''] = head.replace(/^\s*(Auftraggeber|Empfänger):/, '').split('Kto/IBAN:');
  return {
    counterparty: party.trim(),
    counterpartyIban: ibanOf(account.trim().split(' ')[0]!),
    purpose: (/^\S+$/.test(bankRef) ? text.slice(0, ref) : text).trim(),
    bankRef: /^\S+$/.test(bankRef) ? bankRef : null,
  };
}

/** comdirect: newest balance above, oldest below the table; "offen" instead of a day marks a pending booking. */
export const comdirect = csvImporter('comdirect', 'comdirect', {
  header: ['Buchungstag', 'Wertstellung (Valuta)', 'Vorgang', 'Buchungstext', 'Umsatz in EUR'],
  bookedOn: 'Buchungstag',
  valueOn: 'Wertstellung (Valuta)',
  amount: 'Umsatz in EUR',
  pending: (r) => r.get('Buchungstag') === 'offen',
  footer: (r) => r.cells[0] === 'Alter Kontostand',
  party: (r) => split(r.get('Buchungstext')),
  frame: (around) => {
    const [closing, opening] = ['Neuer Kontostand', 'Alter Kontostand'].map((n) => around.find((r) => r.cells[0] === n));
    return {
      ...rangeOf(around.find((r) => r.cells[0]!.startsWith('Umsätze'))?.cells[1]),
      ...(opening && { openingCents: centsOr(opening.line, opening.cells[1] ?? '') }),
      ...(closing && { closingCents: centsOr(closing.line, closing.cells[1] ?? '') }),
    };
  },
});
