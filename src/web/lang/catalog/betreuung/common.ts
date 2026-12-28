import { ACCOUNT_KIND_LABEL, ASSET_KIND_LABEL, CATEGORY_LABEL, CONTACT_KIND_LABEL, FILING_LABEL, RELATIONSHIP_LABEL } from '../../../../shared/betreuung/labels.ts';

/** `{ visit: 'Besuch' }` under `bt.contact` becomes `{ 'bt.contact.visit': 'Besuch' }`: tx(`bt.contact.${kind}`). */
const under = <P extends string, T extends Record<string, string>>(prefix: P, labels: T) =>
  Object.fromEntries(Object.entries(labels).map(([k, v]) => [`${prefix}.${k}`, v])) as { [K in keyof T & string as `${P}.${K}`]: string };

const labels = <L extends 'de' | 'en'>(l: L) => ({
  ...under('bt.paper', FILING_LABEL[l]),
  ...under('bt.account', ACCOUNT_KIND_LABEL[l]),
  ...under('bt.asset', ASSET_KIND_LABEL[l]),
  ...under('bt.category', CATEGORY_LABEL[l]),
  ...under('bt.contact', CONTACT_KIND_LABEL[l]),
  ...under('bt.relationship', RELATIONSHIP_LABEL[l]),
});

/** Texts every lane uses: names from the shared labels, the words beside a balance, the lines of an addition. */
const de = {
  ...labels('de'),
  'bt.advice': 'OpenBetreuung ordnet Deine Angaben und erinnert an Fristen. Es berät nicht im Einzelfall und ersetzt keine Auskunft Deines Betreuungsgerichts. Beratung bekommst Du kostenlos beim Betreuungsgericht, bei der Betreuungsbehörde und bei Betreuungsvereinen.',
  // One stroke: calculated. Two strokes: matches the bank or the count. The word always stands beside it.
  'bt.check.match': 'stimmt mit der Bank',
  'bt.check.counted': 'gezählt, stimmt',
  'bt.check.differs': '{amount} offen',
  'bt.check.contradiction': 'zwei Bestände für diesen Tag',
  'bt.check.missing': 'Bestand der Bank fehlt',
  'bt.check.declared': 'laut Kontoauszug, ohne Buchungen',
  'bt.check.computed': 'nur ausgerechnet',
  'bt.unknown': 'noch nicht bekannt',
  'bt.sum.opening': 'Bestand am {day}',
  'bt.sum.added': 'Neu hinzugekommen',
  'bt.sum.income': 'Einnahmen',
  'bt.sum.expenses': 'Ausgaben',
  'bt.sum.revalued': 'Wertänderung ohne Buchung',
  'bt.sum.removed': 'Weggefallen',
  'bt.sum.closing': 'Ausgerechnet zum {day}',
  'bt.days.today': 'heute',
  'bt.days.one': 'morgen',
  'bt.days.many': 'in {days} Tagen',
  'bt.days.late.one': 'seit gestern überfällig',
  'bt.days.late.many': 'seit {days} Tagen überfällig',
};

const en: { [K in keyof typeof de]: string } = {
  ...labels('en'),
  'bt.advice': 'OpenBetreuung keeps your records in order and reminds you of deadlines. It gives no advice on your case and does not replace information from your guardianship court (Betreuungsgericht). Advice is free at the court, at the local guardianship authority (Betreuungsbehörde) and at guardianship associations (Betreuungsvereine).',
  'bt.check.match': 'matches the bank',
  'bt.check.counted': 'counted, matches',
  'bt.check.differs': '{amount} open',
  'bt.check.contradiction': 'two balances for this day',
  'bt.check.missing': 'balance of the bank is missing',
  'bt.check.declared': 'from the bank statement, no bookings',
  'bt.check.computed': 'calculated only',
  'bt.unknown': 'not known yet',
  'bt.sum.opening': 'Balance on {day}',
  'bt.sum.added': 'Newly added',
  'bt.sum.income': 'Income',
  'bt.sum.expenses': 'Expenses',
  'bt.sum.revalued': 'Change in value without a booking',
  'bt.sum.removed': 'No longer there',
  'bt.sum.closing': 'Calculated for {day}',
  'bt.days.today': 'today',
  'bt.days.one': 'tomorrow',
  'bt.days.many': 'in {days} days',
  'bt.days.late.one': 'overdue since yesterday',
  'bt.days.late.many': 'overdue for {days} days',
};

export const betreuung = { de, en };
