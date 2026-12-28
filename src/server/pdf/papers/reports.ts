import { SECTION_LABEL, sectionsOf, type ReportKind, type SectionKey } from '../../../shared/betreuung/filings.ts';
import { formatDate } from '../../../shared/dates.ts';
import type { Snapshot } from '../../betreuung/papers/snapshot.ts';
import type { Sheet } from './sheet.ts';

const OUTLOOK = { continue: 'fortgeführt', lift: 'aufgehoben', restrict: 'eingeschränkt', extend: 'erweitert' } as const;
const RESIDENCE = { own_home: 'Eigene Wohnung', open_ward: 'Offene Einrichtung', closed_ward: 'Geschlossene Einrichtung' } as const;
const ALLOWANCE = {
  claim: 'Ich mache die Aufwandspauschale nach § 1878 BGB geltend.',
  keep: 'Ich mache die Aufwandspauschale nach § 1878 BGB geltend und entnehme sie dem verwalteten Vermögen.',
  state: 'Ich mache die Aufwandspauschale nach § 1878 BGB geltend und bitte um Zahlung aus der Staatskasse.',
  waive: 'Auf die Aufwandspauschale verzichte ich.',
} as const;
const END = { death: 'Tod der betreuten Person', lifted: 'Aufhebung der Betreuung', guardian_change: 'Wechsel der Betreuung' } as const;

/** Anfangsbericht, Jahresbericht, Schlussbericht and Schlussmitteilung: fixed headings, the person's words (design.md §3.8). */
export function reportPaper(p: Sheet, s: Snapshot) {
  const c = s.content;
  const born = `${s.person.name}, geboren am ${formatDate(s.person.birthDate) || 'noch nicht bekannt'}`;
  const ended = `beendet am ${formatDate(s.endOn ?? s.coversTo)}`;
  // The office ended inside a year that is reported already: there is no time left to name, only its last day.
  const range = s.kind === 'final_report' && s.coversFrom === s.coversTo ? ended : `für die Zeit vom ${formatDate(s.coversFrom)} bis ${formatDate(s.coversTo)}`;
  p.head(s.kind === 'initial_report' ? `über die Betreuung von ${born}, begonnen am ${formatDate(s.effectiveOn)}` : s.kind === 'end_notice' ? `zur Betreuung von ${born}, ${ended}` : `über die Betreuung von ${born}, ${range}`);
  if ((s.kind === 'final_report' || s.kind === 'end_notice') && s.endReason) p.text(`Grund des Endes: ${END[s.endReason]}${s.kind === 'final_report' && s.endOn ? ` am ${formatDate(s.endOn)}` : ''}`);

  const { required, offered } = sectionsOf(s.kind as ReportKind, { consentReservation: s.consentReservation !== null, includesAssets: s.includesAssets });
  const section = (k: SectionKey, must: boolean) => {
    const lines: string[] = [];
    if (k === 'handover') {
      if (c.handoverTo) lines.push(`An: ${c.handoverTo}`);
      if (c.handoverOn) lines.push(`Am ${formatDate(c.handoverOn)}.`);
      if (c.handoverOpen) lines.push(`Noch nicht herausgegeben: ${c.handoverOpen}`);
    } else {
      if (k === 'need' && c.outlook) lines.push(`Die Betreuung soll ${OUTLOOK[c.outlook]} werden.`);
      if (k === 'care' && c.residence) lines.push(`${RESIDENCE[c.residence]}.`);
      if (c[k]) lines.push(c[k]);
    }
    if (!lines.length && !must) return;
    p.heading(SECTION_LABEL.de[k]);
    if (!lines.length) p.text('Noch nicht beantwortet.', { muted: true });
    for (const l of lines) p.text(l);
  };
  for (const k of required) section(k, true);
  if (s.kind === 'annual_report') {
    p.heading('Besprechung mit der betreuten Person');
    p.text(c.discussedOn ? `Diesen Bericht habe ich am ${formatDate(c.discussedOn)} mit der betreuten Person besprochen.`
      : c.notDiscussed === 'harm' ? 'Ich habe diesen Bericht nicht mit der betreuten Person besprochen, weil davon erhebliche Nachteile für ihre Gesundheit zu besorgen sind.'
      : c.notDiscussed === 'unable' ? 'Ich habe diesen Bericht nicht mit der betreuten Person besprochen, weil sie offensichtlich nicht in der Lage ist, seinen Inhalt zur Kenntnis zu nehmen.'
      : 'Noch nicht beantwortet.', { muted: !c.discussedOn && !c.notDiscussed });
  }
  for (const k of offered) section(k, false);
  if (c.allowance) {
    p.heading('Aufwandspauschale');
    p.text(ALLOWANCE[c.allowance]);
    if (c.allowanceAccount && c.allowance !== 'waive') p.text(`Konto für die Zahlung: ${c.allowanceAccount}`);
  }
  p.sign('Ich versichere die Richtigkeit und Vollständigkeit der vorstehenden Angaben.');
}
