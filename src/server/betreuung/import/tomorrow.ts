import { csvImporter } from './table.ts';
import { ibanOf } from './text.ts';

/** Tomorrow, CSV and XLSX: neither a balance nor the own IBAN; name and purpose may be empty, then the kind of booking says what it was. */
export const tomorrow = csvImporter('tomorrow', 'Tomorrow', {
  header: ['booking_date', 'valuta_date', 'sender_or_recipient', 'iban', 'booking_type', 'description', 'amount', 'currency'],
  bookedOn: 'booking_date',
  valueOn: 'valuta_date',
  amount: 'amount',
  decimalPoint: true,
  currency: 'currency',
  party: (r) => ({ counterparty: r.get('sender_or_recipient'), counterpartyIban: ibanOf(r.get('iban')), purpose: r.get('description') || r.get('booking_type') }),
});
