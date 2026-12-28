import { GROUP_LABEL } from '../../../shared/betreuung/filings.ts';
import { formatDate } from '../../../shared/dates.ts';
import type { PaperGroup, Snapshot } from '../../betreuung/papers/snapshot.ts';
import { amount, euro } from '../../betreuung/papers/words.ts';
import { drawTable } from '../table.ts';
import { attachments } from './accounts.ts';
import { TABLE, type Sheet } from './sheet.ts';

const ORIGIN = { acquired: 'neu erworben', inherited: 'geerbt', found: 'erst später bekannt geworden' } as const;
const BASIS = { statement: 'laut Nachweis', estimate: 'eigene Schätzung' } as const;

const itemCells = (i: PaperGroup['items'][number]) => [
  [i.label, i.details, i.share && `${i.share} von ${euro(i.fullCents)}`].filter(Boolean).join(', '),
  [i.basis && BASIS[i.basis], i.valuedOn && `Wert vom ${formatDate(i.valuedOn)}`, i.evidence].filter(Boolean).join(', '),
  i.cents === null ? 'offen' : amount(i.cents),
];

/** Vermögensverzeichnis with its supplements, and Vermögensübersicht: the same groups for one day (design.md §3.8). */
export function assetPaper(p: Sheet, s: Snapshot) {
  const day = formatDate(s.coversTo);
  p.head(`über das Vermögen von ${s.person.name}, geboren am ${formatDate(s.person.birthDate) || 'noch nicht bekannt'}, ${s.supplement ? `neu am ${day}` : `Stand am ${day}`}`);
  if (s.supplement && s.content.origin) p.text(`Herkunft: ${ORIGIN[s.content.origin]}.`);
  const atEnd = s.kind === 'overview' && s.endOn !== null && s.coversTo >= s.endOn;
  // On a change of guardian the guardianship goes on; only the office ends (§ 1872 (3) and (4) BGB).
  if (atEnd) p.text(`${s.endReason === 'guardian_change' ? 'Ende des Amtes' : 'Ende der Betreuung'}: ${formatDate(s.endOn)}`);
  p.gap(10);

  const flow = (g: PaperGroup) => g.key === 'income' || g.key === 'expenses';
  const complete = s.kind === 'inventory' && !s.supplement;
  const shown = s.groups.filter((g) => g.items.length || complete);
  if (shown.length) {
    drawTable(p.doc, {
      fontSize: TABLE,
      columns: [{ title: 'Was', width: p.width - 235 }, { title: 'Grundlage und Nachweis', width: 155 }, { title: 'Wert in €', width: 80, align: 'right' }],
      rows: shown.flatMap((g) => [
        { bold: true, cells: [GROUP_LABEL.de[g.key], !g.items.length ? (g.none ? 'nicht vorhanden' : 'noch nicht beantwortet') : g.unchangedSince ? `unverändert seit ${g.unchangedSince === 'inventory' ? 'dem Vermögensverzeichnis' : 'der letzten Übersicht'}` : '', !g.items.length || flow(g) ? '' : g.sumCents === null ? 'offen' : amount(g.sumCents)] },
        ...g.items.map((i) => ({ cells: itemCells(i) })),
      ]),
    });
  }
  const empty = s.groups.filter((g) => !g.items.length && (atEnd || !flow(g)));
  if (s.kind === 'overview' && empty.length) {
    p.gap(6);
    p.text(`Ohne Eintrag: ${empty.map((g) => GROUP_LABEL.de[g.key]).join(', ')}.`, { size: 9.6, muted: true });
  }
  if (!s.supplement) {
    const net: [string, string] = [`Vermögen am ${day} nach Abzug der Schulden`, euro(s.netCents)];
    p.addition(s.balanceScope === 'money_only' ? [['Davon Geld auf Konten und in bar, Grundlage der Abrechnung', euro(s.totals?.closingCents ?? null)]] : [], net, false);
  }
  if (s.content.remarks) {
    p.heading('Anmerkungen');
    p.text(s.content.remarks);
  }
  p.sign('Ich versichere die Richtigkeit und Vollständigkeit der Angaben zum Vermögen.');
  p.gap(16);
  attachments(p, s);
}
