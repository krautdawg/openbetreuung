import { createHash } from 'node:crypto';
import type { z } from 'zod';
import type { importMapping } from '../../../shared/betreuung/imports.ts';
import { Problem } from '../../http/problem.ts';
import type { BankRow, ParsedFile } from './index.ts';
import { centsOr, finish, Row } from './table.ts';
import { anyDay, badLine, ibanOf, notABankFile, parseDay, readCsv, type CsvRecord } from './text.ts';

/** A file no importer knows: the person says which column is what (design.md §3.6). */
export type Mapping = Pick<z.infer<typeof importMapping>, 'columns' | 'dateFormat' | 'decimal'>;

export const validation = (errors: { field: string; message: string }[]) => new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors });

export interface Layout {
  columns: string[];
  body: CsvRecord[];
  /** Key of a remembered mapping; null when the file has no header row to recognise it by. */
  headerHash: string | null;
}

export function layoutOf(text: string): Layout {
  if (text.trimStart().startsWith('<')) throw notABankFile();
  const bare = text.replace(/"[^"]*"/g, '');
  const separator = [';', ',', '\t'].reduce((best, s) => (bare.split(s).length > bare.split(best).length ? s : best));
  const records = readCsv(text, separator).filter((r) => r.cells.some((c) => c !== ''));
  // The header is the first of the fullest rows; what stands above it is the bank's preamble.
  const filled = (r: CsvRecord) => r.cells.filter((c) => c !== '').length;
  const at = records.findIndex((r) => filled(r) === Math.max(...records.slice(0, 40).map(filled)));
  const top = records[at];
  if (!top || filled(top) < 2) throw notABankFile();
  // A file without names for its columns: the first row is a booking already and must not get lost.
  if (top.cells.some(anyDay)) return { columns: top.cells.map((_, i) => String(i + 1)), body: records.slice(at), headerHash: null };
  return { columns: top.cells, body: records.slice(at + 1), headerHash: createHash('sha256').update(top.cells.join('\u001f')).digest('hex') };
}

export function parseMapped(text: string, m: Mapping): ParsedFile {
  const { columns, body } = layoutOf(text);
  const c = m.columns;
  if (c.amount == null && c.credit == null && c.debit == null) throw validation([{ field: 'columns.amount', message: 'Bitte die Spalte mit dem Betrag wählen.' }]);
  for (const [field, index] of Object.entries(c)) if (index != null && index >= columns.length) throw validation([{ field: `columns.${field}`, message: 'Diese Spalte gibt es in der Datei nicht.' }]);
  const rows: BankRow[] = [];
  const skipped: ParsedFile['skipped'] = [];
  for (const record of body) {
    const { line, cells } = record;
    const cell = (i: number | null | undefined) => (i == null ? '' : (cells[i] ?? ''));
    const bookedOn = parseDay(cell(c.bookedOn), m.dateFormat);
    if (!bookedOn) throw badLine(line, 'Dort fehlt ein lesbares Datum.');
    const amountCents = c.amount != null ? centsOr(line, cell(c.amount), m.decimal) : inOut(line, cell(c.credit), cell(c.debit), m.decimal);
    if (amountCents === 0) { skipped.push({ line, reason: 'zero' }); continue; }
    rows.push({
      line, bookedOn, valueOn: parseDay(cell(c.valueOn), m.dateFormat), amountCents, counterparty: cell(c.counterparty), counterpartyIban: ibanOf(cell(c.counterpartyIban)),
      purpose: cell(c.purpose), bankRef: null, balanceAfterCents: c.balance != null ? centsOr(line, cell(c.balance), m.decimal) : null, raw: new Row(record, columns).raw,
    });
  }
  return finish({ format: 'mapping', rows, skipped });
}

/** Two columns: the sign comes from the column, whatever the bank writes in front of the number. */
function inOut(line: number, credit: string, debit: string, decimal: ',' | '.') {
  const [into, out] = [credit, debit].map((s) => (s ? Math.abs(centsOr(line, s, decimal)) : 0)) as [number, number];
  if ((!credit && !debit) || (into && out)) throw badLine(line, 'Dort fehlt ein lesbarer Betrag.');
  return into || (out ? -out : 0);
}
