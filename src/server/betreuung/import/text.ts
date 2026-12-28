import { isoDate } from '../../../shared/dates.ts';
import { Problem } from '../../http/problem.ts';

/** Bytes to rows, amounts and days (design.md §3.6, steps 1 and 2). Money never passes through a float, and nothing is guessed. */

/** One unreadable line refuses the whole file. The text names the line, never its content. */
export const badLine = (line: number, detail: string) => new Problem(422, 'unreadable-line', `Zeile ${line} der Datei lässt sich nicht lesen.`, `${detail} Es wurde nichts eingetragen.`, { line });
export const notABankFile = () => new Problem(422, 'not-a-bank-file', 'Das ist keine Umsatzdatei.', 'Lade bei Deiner Bank die Umsätze als CSV-, XLSX-, ODS- oder CAMT-Datei herunter. Es wurde nichts eingetragen.');

/** UTF-8 with or without BOM; bytes that are no valid UTF-8 are Windows-1252. */
export function decode(bytes: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  // A PDF or another binary file; spreadsheets went another way (sheet.ts).
  if (text.includes('\0')) throw notABankFile();
  return text;
}

export interface CsvRecord { line: number; cells: string[] }

/** More columns than any bank writes. Cells are found by name, so a line of thousands would keep the server busy. */
export const MAX_COLUMNS = 200;

/** RFC 4180 with any separator. Quotes count only at the start of a cell; the line is the one a text editor shows. */
export function readCsv(text: string, separator = ';'): CsvRecord[] {
  const out: CsvRecord[] = [];
  let [line, start, cell, quoted] = [1, 1, '', false];
  let cells: string[] = [];
  const endCell = () => {
    if (cells.length === MAX_COLUMNS) throw notABankFile();
    cells.push(cell.trim());
    cell = '';
  };
  const endRecord = () => { endCell(); out.push({ line: start, cells }); cells = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const newline = c === '\n' || (c === '\r' && text[i + 1] !== '\n');
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === separator) endCell();
    else if (newline) endRecord();
    else if (c !== '\r') cell += c;
    if (newline) {
      line++;
      if (!quoted) start = line;
    }
  }
  if (quoted) throw badLine(start, 'Ein Anführungszeichen ist nicht geschlossen.');
  if (cell !== '' || cells.length) endRecord();
  return out;
}

/** "1.310,45", "12,3", "-250", "1.192,75 €" in whole cents; null when it is no amount. With decimal "." the signs swap. */
export function parseAmount(s: string, decimal: ',' | '.' = ','): number | null {
  const bare = s.replace(/\s*(€|EUR)$/, '').replace(/[\s\u00a0]/g, '').replace(/^\u2212/, '-');
  const m = (decimal === ',' ? /^([+-]?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/ : /^([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/).exec(bare);
  if (!m) return null;
  const digits = m[2]!.replace(/[.,]/g, '');
  // The same bound as `cents` in shared/betreuung/common.ts.
  if (digits.replace(/^0+/, '').length > 10) return null;
  const value = Number(digits) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] === '-' && value ? -value : value;
}

const DATES = {
  'dd.mm.yyyy': /^(?<d>\d{1,2})\.(?<m>\d{1,2})\.(?<y>\d{4})$/,
  'dd.mm.yy': /^(?<d>\d{1,2})\.(?<m>\d{1,2})\.(?<y>\d{2})$/,
  'yyyy-mm-dd': /^(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})$/,
  'dd/mm/yyyy': /^(?<d>\d{1,2})\/(?<m>\d{1,2})\/(?<y>\d{4})$/,
};
export type DateFormat = keyof typeof DATES;

/** A day that exists in the calendar, or null. */
export function parseDay(s: string, format: DateFormat): string | null {
  const g = DATES[format].exec(s.trim())?.groups;
  if (!g) return null;
  const iso = `${g.y!.padStart(4, '20')}-${g.m!.padStart(2, '0')}-${g.d!.padStart(2, '0')}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(t) || isoDate(new Date(t)) !== iso ? null : iso;
}
/** The days banks write: German with a year of two or four digits, or ISO. None of them can be taken for another. */
export const bankDay = (s: string) => parseDay(s, 'dd.mm.yyyy') ?? parseDay(s, 'dd.mm.yy') ?? parseDay(s, 'yyyy-mm-dd');
export const anyDay = (s: string) => (Object.keys(DATES) as DateFormat[]).some((f) => parseDay(s, f) !== null);

export const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/;
/** An IBAN without spaces, or null for an account number or an empty cell. */
export function ibanOf(s: string): string | null {
  const v = s.replace(/\s/g, '').toUpperCase();
  return IBAN.test(v) ? v : null;
}
