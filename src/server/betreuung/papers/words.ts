import type { ContactKind } from '../../../shared/betreuung/common.ts';
import { formatDate } from '../../../shared/dates.ts';

/** German wording of the papers. */
export const amount = (cents: number) => `${cents < 0 ? '−' : ''}${(Math.abs(cents) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const euro = (cents: number | null) => (cents === null ? 'noch nicht bekannt' : `${amount(cents)} €`);

const NUMBERS = ['', '', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf'];
/** Accusative of one, and the plural. */
const CONTACTS: Record<ContactKind, [string, string]> = {
  visit: ['einen Besuch', 'Besuche'], outing: ['einen gemeinsamen Weg', 'gemeinsame Wege'], phone: ['ein Telefonat', 'Telefonate'],
  video: ['einen Videoanruf', 'Videoanrufe'], letter: ['einen Brief', 'Briefe oder Nachrichten'], other: ['einen anderen Kontakt', 'andere Kontakte'],
};

/** "Im Zeitraum gab es elf Besuche und vier Telefonate, den ersten Kontakt am …, den letzten am …." null without a contact. */
export function contactSummary(notes: { happened_on: string; kind: ContactKind }[]): string | null {
  if (!notes.length) return null;
  const parts = (Object.keys(CONTACTS) as ContactKind[]).flatMap((k) => {
    const n = notes.filter((c) => c.kind === k).length;
    return n === 0 ? [] : [n === 1 ? CONTACTS[k][0] : `${NUMBERS[n] ?? n} ${CONTACTS[k][1]}`];
  });
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} und ${parts.at(-1)}` : parts[0]!;
  const days = notes.map((c) => c.happened_on).sort();
  return `Im Zeitraum gab es ${list}${notes.length === 1 ? ` am ${formatDate(days[0])}` : `, den ersten Kontakt am ${formatDate(days[0])}, den letzten am ${formatDate(days.at(-1))}`}.`;
}
