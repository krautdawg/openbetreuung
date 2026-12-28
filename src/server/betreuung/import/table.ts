import { Problem } from '../../http/problem.ts';
import type { BankRow, Importer, ParsedFile } from './index.ts';
import { badLine, bankDay, ibanOf, parseAmount, readCsv, type CsvRecord } from './text.ts';

/** What the CSV importers share: the header found by its names, cells read by name, and the check that the file adds up. */
export class Row {
  readonly line: number;
  private readonly header: string[];
  private readonly cells: string[];
  constructor(record: CsvRecord, header: string[]) {
    this.line = record.line;
    this.header = header;
    this.cells = record.cells;
  }
  /** '' for a column this file does not have. */
  get(name: string) {
    return this.cells[this.header.indexOf(name)] ?? '';
  }
  get raw(): Record<string, string> {
    // Two columns may share a name (ING: "Währung" twice).
    return Object.fromEntries(this.header.flatMap((h, i) => (this.cells[i] ? [[this.header.indexOf(h) === i ? h : `${h} (${i + 1})`, this.cells[i]]] : [])));
  }
}

export const dayOr = (line: number, s: string) => { const d = bankDay(s); if (!d) throw badLine(line, 'Dort fehlt ein lesbares Datum.'); return d; };
export const centsOr = (line: number, s: string, decimal?: ',' | '.') => { const c = parseAmount(s, decimal); if (c === null) throw badLine(line, 'Dort fehlt ein lesbarer Betrag.'); return c; };
export const requireEuro = (line: number, currency: string) => { if (currency !== 'EUR') throw badLine(line, 'Die App führt nur Beträge in Euro.'); };

export interface Spec {
  /** Columns that must stand in one header row: they identify the bank. */
  header: string[];
  bookedOn: string;
  valueOn: string;
  amount: string;
  /** Amounts with a decimal point. A comma among them comes from a number cell of a spreadsheet (sheet.ts). */
  decimalPoint?: boolean;
  currency?: string;
  balance?: string;
  /** Column with the account's own IBAN on every row. */
  ownIban?: string;
  pending?: (r: Row) => boolean;
  /** A line after the bookings that is no booking (closing balance). */
  footer?: (r: CsvRecord) => boolean;
  party: (r: Row, amountCents: number) => Pick<BankRow, 'counterparty' | 'counterpartyIban' | 'purpose'> & { bankRef?: string | null };
  /** What stands around the table. */
  frame?: (around: CsvRecord[]) => Partial<Pick<ParsedFile, 'ownIban' | 'coversFrom' | 'coversTo' | 'openingCents' | 'closingCents'>>;
}

/** The first lines cut at a separator. Header names hold neither separators nor line breaks, so a plain split is enough here. */
export const topRows = (text: string, separator: string) => text.split(/\r\n|\n|\r/, 40).map((l) => l.split(separator).map((c) => c.trim().replace(/^"|"$/g, '')));
export const headerRow = (header: string[][], names: string[]) => header.findIndex((cells) => names.every((n) => cells.includes(n)));

export function csvImporter(key: string, label: string, spec: Spec): Importer {
  return {
    key,
    label,
    detect: ({ header }) => headerRow(header, spec.header) >= 0,
    parse({ text }) {
      const records = readCsv(text, headerRow(topRows(text, ';'), spec.header) < 0 ? ',' : ';');
      const at = headerRow(records.map((r) => r.cells), spec.header);
      const header = records[at]!.cells;
      const body = records.slice(at + 1).filter((r) => r.cells.some((c) => c !== ''));
      const footer = body.filter((r) => spec.footer?.(r));
      const rows: BankRow[] = [];
      const skipped: ParsedFile['skipped'] = [];
      const own = new Set<string>();
      for (const record of body) {
        if (footer.includes(record)) continue;
        const r = new Row(record, header);
        if (spec.ownIban) own.add(ibanOf(r.get(spec.ownIban)) ?? '');
        if (spec.pending?.(r)) { skipped.push({ line: r.line, reason: 'pending', bookedOn: bankDay(r.get(spec.bookedOn)) ?? bankDay(r.get(spec.valueOn)) ?? undefined, amountCents: parseAmount(r.get(spec.amount)) ?? undefined }); continue; }
        const bookedOn = dayOr(r.line, r.get(spec.bookedOn));
        const amount = r.get(spec.amount);
        const amountCents = centsOr(r.line, amount, spec.decimalPoint && !amount.includes(',') ? '.' : ',');
        if (spec.currency) requireEuro(r.line, r.get(spec.currency));
        if (amountCents === 0) { skipped.push({ line: r.line, reason: 'zero' }); continue; }
        rows.push({
          line: r.line, bookedOn, valueOn: bankDay(r.get(spec.valueOn)), amountCents, bankRef: null,
          balanceAfterCents: spec.balance ? centsOr(r.line, r.get(spec.balance)) : null, raw: r.raw, ...spec.party(r, amountCents),
        });
      }
      if (own.size > 1) throw severalAccounts();
      return finish({ format: key, ownIban: [...own][0] || null, ...spec.frame?.([...records.slice(0, at), ...footer]), rows, skipped });
    },
  };
}

export const severalAccounts = () => new Problem(422, 'several-accounts', 'In der Datei stehen mehrere Konten.', 'Lade die Umsätze für jedes Konto einzeln herunter. Es wurde nichts eingetragen.');
export const doesNotAddUp = (line?: number) => new Problem(422, 'does-not-add-up', 'Die Datei geht nicht auf.', 'Anfangsbestand und Buchungen ergeben nicht den Endbestand der Datei. Vielleicht fehlt eine Zeile. Lade die Datei noch einmal bei der Bank herunter. Es wurde nichts eingetragen.', line === undefined ? undefined : { line });

type Draft = Pick<ParsedFile, 'format' | 'rows' | 'skipped'> & Partial<ParsedFile>;
const add = (rows: readonly BankRow[]) => rows.reduce((n, r) => n + r.amountCents, 0);

/** Line of the first row whose printed balance does not follow from the row before; null when all do. */
const chainBreak = (rows: BankRow[]) => rows.find((r, i) => i > 0 && r.balanceAfterCents !== rows[i - 1]!.balanceAfterCents! + r.amountCents)?.line ?? null;

/** Oldest first, checked against the balances of the file (design.md §3.6, step 4). */
export function finish(d: Draft): ParsedFile {
  let rows = d.rows;
  let openingCents = d.openingCents ?? null;
  let closingCents = d.closingCents ?? null;
  const newestFirst = [...rows].reverse();
  if (rows.length && rows[0]!.bookedOn > rows.at(-1)!.bookedOn) rows = newestFirst;
  if (rows.length && rows.every((r) => r.balanceAfterCents !== null)) {
    // All on one day: only the balances tell which end is the older one.
    if (chainBreak(rows) !== null && rows[0]!.bookedOn === rows.at(-1)!.bookedOn && chainBreak(newestFirst) === null) rows = newestFirst;
    const broken = chainBreak(rows);
    if (broken !== null) throw doesNotAddUp(broken);
    openingCents ??= rows[0]!.balanceAfterCents! - rows[0]!.amountCents;
    closingCents ??= rows.at(-1)!.balanceAfterCents!;
  }
  if (openingCents !== null && closingCents !== null && openingCents + add(rows) !== closingCents) throw doesNotAddUp();
  // One of the two is enough: the other follows from the bookings.
  if (openingCents !== null) closingCents ??= openingCents + add(rows);
  if (closingCents !== null) openingCents ??= closingCents - add(rows);
  // Some banks sort by value date; the ledger runs by booking day.
  rows = [...rows].sort((a, b) => (a.bookedOn < b.bookedOn ? -1 : a.bookedOn > b.bookedOn ? 1 : 0));
  const [first, last] = [rows[0]?.bookedOn ?? null, rows.at(-1)?.bookedOn ?? null];
  const edge = (stated: string | null | undefined, day: string | null, keep: (a: string, b: string) => boolean) => (stated && day ? (keep(stated, day) ? stated : day) : (stated ?? day));
  const [from, coversTo] = [edge(d.coversFrom, first, (a, b) => a < b), edge(d.coversTo, last, (a, b) => a > b)];
  return { format: d.format, ownIban: d.ownIban ?? null, openingCents, closingCents, rows, skipped: d.skipped, coversFrom: from && coversTo && from > coversTo ? coversTo : (from ?? coversTo), coversTo };
}
