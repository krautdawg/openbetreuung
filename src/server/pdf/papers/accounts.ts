import { formatDate } from '../../../shared/dates.ts';
import type { PaperAccount, Snapshot } from '../../betreuung/papers/snapshot.ts';
import { amount, euro } from '../../betreuung/papers/words.ts';
import { drawTable } from '../table.ts';
import { ASSET_KIND_LABEL } from '../../../shared/betreuung/labels.ts';
import type { AssetKind } from '../../../shared/betreuung/common.ts';
import { NOTE, signed, TABLE, type Sheet } from './sheet.ts';

/** Rechnungslegung and Schlussrechnung: title sheet, one sheet per account, receipt index, attachments (design.md §3.8). */
const cell = (c: number | null) => (c === null ? 'offen' : amount(c));

export function accountPaper(p: Sheet, s: Snapshot) {
  const f = s.figures!;
  const [from, to] = [formatDate(s.coversFrom), formatDate(s.coversTo)];
  p.head(`über die Verwaltung des Vermögens von ${s.person.name}, geboren am ${formatDate(s.person.birthDate) || 'noch nicht bekannt'}, für die Zeit vom ${from} bis ${to}`);
  // On a change of guardian the guardianship goes on; only the office ends (§ 1872 (3) BGB).
  if (s.kind === 'final_account' && s.endOn) p.text(`${s.endReason === 'guardian_change' ? 'Ende des Amtes' : 'Ende der Betreuung'}: ${formatDate(s.endOn)}`);

  const t = f.totals;
  const extra: [string, number | null][] = [['Neu hinzugekommen', t.addedCents], ['Wertänderung ohne Buchung', t.revaluedCents], ['Weggefallen', t.removedCents]];
  const shown = extra.filter(([, c]) => c !== 0);
  const counted = s.accounts.filter((a) => !a.selfManaged);
  p.addition(
    [[`Bestand am ${from}`, euro(t.openingCents)], ['Einnahmen', signed(t.incomeCents)], ['Ausgaben', signed(t.expensesCents === null ? null : -t.expensesCents)], ...shown.map(([l, c]): [string, string] => [l, signed(c)])],
    [`Bestand am ${to}`, euro(t.closingCents)],
    counted.length > 0 && counted.every((a) => a.proven),
  );
  const notes: string[] = [];
  if (t.openingCents !== null && t.closingCents !== null && t.incomeCents !== null && t.expensesCents !== null) {
    const part = (c: number) => (c < 0 ? ` − ${amount(-c)}` : ` + ${amount(c)}`);
    notes.push(`Kontrollrechnung: ${amount(t.openingCents)}${part(t.incomeCents)} − ${amount(t.expensesCents)}${shown.map(([, c]) => part(c!)).join('')} = ${euro(t.closingCents)}.`);
  }
  if (f.ownTransfers.incomeCents || f.ownTransfers.expensesCents) notes.push(`Darin Umbuchungen zwischen eigenen Konten: ${euro(f.ownTransfers.incomeCents)} in den Einnahmen, ${euro(f.ownTransfers.expensesCents)} in den Ausgaben.`);
  if (f.transferShareDifferenceCents) notes.push(`Umbuchungen auf Konten mit anderem Anteil ändern den Bestand um ${euro(f.transferShareDifferenceCents)}, in den Summen enthalten.`);
  for (const x of f.inTransit) notes.push(`Umbuchung unterwegs: ${euro(x.amountCents)} vom ${formatDate(x.outOn)} bis ${formatDate(x.inOn)}.`);
  if (s.scopeBridge) {
    const { coversTo, printedCents, cents } = s.scopeBridge;
    notes.push(`Das vorige Papier (bis ${formatDate(coversTo)}) schließt mit ${euro(printedCents)}, ${s.balanceScope === 'money_only' ? 'weiteres Vermögen und Schulden eingerechnet. Nur Geld auf Konten und in bar, wie hier, sind davon' : 'nur Geld auf Konten und in bar. Mit weiterem Vermögen und Schulden, wie hier, sind das'} ${euro(cents)}.`);
  }
  for (const n of notes) p.text(n, { size: NOTE, muted: true, gap: 1 });

  p.heading('Aufteilung nach Konten');
  p.balances(['Konto', `Am ${from}`, 'Einnahmen', 'Ausgaben', `Am ${to}`], counted.map((a) => {
    const own = a.figures.share;
    return {
      label: a.label, proven: a.proven,
      lines: [...a.lines, ...(own.addedCents ? [`neu hinzugekommen mit ${euro(own.addedCents)}`] : []), ...(own.revaluedCents ? [`Änderung ohne Buchung ${euro(own.revaluedCents)}`] : []), ...(a.closedOn && a.closedOn <= s.coversTo ? [`geschlossen am ${formatDate(a.closedOn)}${own.removedCents ? ` mit ${euro(-own.removedCents)}` : ''}`] : [])],
      cells: [cell(own.openingCents), cell(own.incomeCents), cell(own.expensesCents), cell(own.closingCents)],
    };
  }));
  if (counted.some((a) => a.figures.shareNum !== a.figures.shareDen)) p.text('Bei Gemeinschaftskonten zählt hier nur der Anteil. Die vollen Beträge der Bank stehen auf dem Kontoblatt.', { size: NOTE, muted: true, gap: 1 });
  p.text(strokeWords(counted), { size: NOTE, muted: true });

  if (f.assets.length) {
    p.heading(s.balanceScope === 'money_only' ? 'Weiteres Vermögen und Schulden, nicht in der Summe' : 'Weiteres Vermögen und Schulden');
    drawTable(p.doc, {
      fontSize: TABLE,
      columns: [{ title: 'Was', width: p.width - 170 }, { title: `Am ${from}`, width: 85, align: 'right' }, { title: `Am ${to}`, width: 85, align: 'right' }],
      rows: f.assets.map((a) => ({
        cells: [
          [`${a.label} (${ASSET_KIND_LABEL.de[a.kind as AssetKind]})`, a.shareNum !== a.shareDen && `Anteil ${a.shareNum}/${a.shareDen}`, a.share.addedCents && `neu hinzugekommen mit ${euro(a.share.addedCents)}`, a.share.removedCents && `weggefallen mit ${euro(Math.abs(a.share.removedCents))}`].filter(Boolean).join(', '),
          cell(a.share.openingCents), cell(a.share.closingCents),
        ],
      })),
    });
    p.gap(6);
  }

  const alone = s.accounts.filter((a) => a.selfManaged);
  if (alone.length) {
    p.heading('Konten, die die betreute Person allein verwaltet');
    for (const a of alone) {
      const proof = !a.proof ? 'Nachweis noch offen' : a.proof.proof === 'person' ? `Erklärung der betreuten Person vom ${formatDate(a.proof.on)}` : `Versicherung an Eides statt vom ${formatDate(a.proof.on)}, siehe unten`;
      p.text(`${[a.label, ...a.lines, a.holder && `Inhaber: ${a.holder}`].filter(Boolean).join(', ')}. ${proof}. Nicht in den Summen.`);
    }
  }
  // Instead of the person's declaration only an affidavit counts (§ 1865 Abs. 3 S. 5 BGB), with a signature of its own.
  const sworn = alone.filter((a) => a.proof?.proof === 'guardian');
  if (sworn.length) {
    p.sign(`Eine Erklärung der betreuten Person konnte ich nicht beibringen. Ich versichere an Eides statt, dass die betreute Person ${sworn.length === 1 ? 'dieses Konto' : 'diese Konten'} selbst verwaltet: ${sworn.map((a) => a.label).join(', ')}.`);
    p.gap(16);
  }
  if (s.content.remarks) {
    p.heading('Anmerkungen');
    p.text(s.content.remarks);
  }
  p.sign('Ich versichere die Richtigkeit und Vollständigkeit der vorstehenden Angaben und der nachstehenden Aufstellung über die Einnahmen und Ausgaben.');

  for (const a of counted.filter((x) => x.hasLedger)) ledgerSheet(p, s, a);
  receiptIndex(p, s);
  attachments(p, s);
}

/** What the strokes under the balances mean, only for those that are there. */
function strokeWords(accounts: PaperAccount[]) {
  const proven = accounts.filter((a) => a.proven);
  const words: string[] = [];
  if (proven.some((a) => a.kind !== 'cash')) words.push(`Doppelt unterstrichen: stimmt mit dem Kontoauszug der Bank überein${proven.some((a) => a.kind === 'cash') ? ', bei der Barkasse mit dem gezählten Geld' : ''}.`);
  else if (proven.length) words.push('Doppelt unterstrichen: stimmt mit dem gezählten Geld überein.');
  if (proven.length < accounts.length) words.push('Einfach unterstrichen: ausgerechnet oder von der Bank gemeldet, aber nicht über den ganzen Zeitraum abgeglichen.');
  return words.join(' ');
}

function ledgerSheet(p: Sheet, s: Snapshot, a: PaperAccount) {
  p.doc.addPage();
  p.text(`Kontoblatt: ${a.label}`, { size: 17, bold: true, gap: 2 });
  p.text([...a.lines, `${formatDate(s.coversFrom)} bis ${formatDate(s.coversTo)}`].join(', '), { size: NOTE, muted: true, gap: 8 });
  const full = a.figures.full;
  const joint = a.figures.shareNum !== a.figures.shareDen;
  p.text(full.addedCents ? `Neu hinzugekommen mit ${euro(full.addedCents)}` : `Bestand am ${formatDate(s.coversFrom)}: ${euro(full.openingCents)}`, { bold: true, gap: 6 });

  const sums = (n: number) => a.rows.slice(0, n).reduce((t, r) => ({ income: t.income + Math.max(r.cents, 0), expenses: t.expenses + Math.max(-r.cents, 0), share: t.share === null || r.shareCents === null ? null : t.share + r.shareCents }), { income: 0, expenses: 0, share: 0 as number | null });
  const sumRow = (label: string, n: number) => {
    const t = sums(n);
    return ['', '', label, '', amount(t.income), amount(t.expenses), ...(joint ? [cell(t.share)] : [])];
  };
  if (a.rows.length) {
    const w = joint ? [38, 60, 84, p.width - 38 - 60 - 84 - 3 * 64, 64, 64, 64] : [38, 60, 112, p.width - 38 - 60 - 112 - 2 * 66, 66, 66];
    const titles = ['Nr.', 'Tag', 'Von oder an', 'Wofür', 'Einnahme', 'Ausgabe', 'Anteil'];
    drawTable(p.doc, {
      fontSize: TABLE,
      columns: w.map((width, i) => ({ title: titles[i]!, width, align: i > 3 ? 'right' : 'left' })),
      rows: [
        ...a.rows.map((r) => ({ cells: [r.no, formatDate(r.day), r.party ?? '', r.what ?? '', r.cents > 0 ? amount(r.cents) : '', r.cents < 0 ? amount(-r.cents) : '', ...(joint ? [cell(r.shareCents)] : [])] })),
        { cells: sumRow('Summe', a.rows.length), bold: true },
      ],
      carry: (n) => sumRow('Übertrag', n),
    });
  } else p.text('Keine Buchungen in diesem Zeitraum.');
  const closing = a.closedOn && a.closedOn <= s.coversTo ? a.closedOn : s.coversTo;
  p.closing(`Bestand am ${formatDate(closing)}`, euro(full.removedCents ? -full.removedCents : full.closingCents), a.proven, a.proven ? (a.kind === 'cash' ? 'Stimmt mit dem gezählten Geld überein.' : 'Stimmt mit dem Kontoauszug der Bank überein.') : 'Ausgerechnet, nicht vollständig abgeglichen.');
  if (joint) p.text(`Anteil der betreuten Person ${a.figures.shareNum}/${a.figures.shareDen}: ${euro(a.figures.share.removedCents ? -a.figures.share.removedCents : a.figures.share.closingCents)}`, { bold: true });
}

/** `newPage: false` for the folder, where the index stands at the front of the receipts. */
export function receiptIndex(p: Sheet, s: Snapshot, newPage = true) {
  const rows = s.accounts.flatMap((a) => a.rows);
  if (!rows.length) return;
  if (newPage) p.doc.addPage();
  p.text('Belegverzeichnis', { size: 17, bold: true, gap: 2 });
  p.text('Die Nummer eines Belegs ist die Nummer der Buchung auf dem Kontoblatt.', { size: NOTE, muted: true, gap: 8 });
  const byNo = new Map(s.receipts.map((r) => [r.no, s.receipts.filter((x) => x.no === r.no)]));
  const listed = rows.filter((r) => r.receipt === 'file' || (r.receipt === 'none' && r.reason));
  if (listed.length) {
    drawTable(p.doc, {
      fontSize: TABLE,
      columns: [{ title: 'Nr.', width: 44 }, { title: 'Tag', width: 62 }, { title: 'Betrag', width: 72, align: 'right' }, { title: 'Beleg', width: p.width - 178 }],
      rows: listed.map((r) => {
        const own = r.receipt === 'file' ? (byNo.get(r.no) ?? []) : [];
        const what = r.receipt === 'none' ? `Kein Beleg: ${r.reason}` : [...own.map((x) => x.label + (x.datedOn ? ` vom ${formatDate(x.datedOn)}` : '')), ...(r.receiptNo !== r.no ? [`siehe Beleg ${r.receiptNo}`] : [])].join('; ');
        return { cells: [r.no, formatDate(r.day), amount(r.cents), what] };
      }),
    });
    p.gap(8);
  }
  const count = (kind: string) => rows.filter((r) => r.receipt === kind);
  const line = (list: typeof rows, one: string, many: string) => list.length && p.text(`${list.length === 1 ? one : `${list.length} ${many}`}: ${list.map((r) => r.no).join(', ')}.`, { size: NOTE });
  line(count('statement'), '1 Buchung ist durch den Kontoauszug belegt', 'Buchungen sind durch den Kontoauszug belegt');
  line(count('transfer'), '1 Buchung ist eine Umbuchung zwischen eigenen Konten', 'Buchungen sind Umbuchungen zwischen eigenen Konten');
  line([...count('open'), ...rows.filter((r) => r.receipt === 'none' && !r.reason)], '1 Buchung ohne Beleg', 'Buchungen ohne Beleg');
}

export function attachments(p: Sheet, s: Snapshot) {
  if (!s.attachments.length) return;
  p.heading('Anlagen');
  s.attachments.forEach((a, i) => p.text(`${i + 1}. ${a}`, { gap: 1 }));
}
