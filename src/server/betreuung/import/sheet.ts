import { crc32, inflateRawSync } from 'node:zlib';
import { colIndex, isDateFormat } from '../../../shared/xlsx.ts';
import { Problem } from '../../http/problem.ts';
import { importerFor } from './index.ts';
import { layoutOf } from './mapping.ts';
import { decode, MAX_COLUMNS, notABankFile } from './text.ts';
import { all, readXml, textAt, type XmlNode } from './xml.ts';

/**
 * XLSX and ODS (design.md §3.6): one sheet becomes the CSV text a German bank would write, and from there everything is the
 * one path of the CSV files. The file is hostile until read: every size is bounded, and a formula is only its stored value.
 */

/** Unpacked XML and text of the cells: no more than a plain bank file may have. */
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ENTRIES = 1000;
/** Far more than an account has in a year. */
const MAX_ROWS = 20_000;
/** Over all sheets of a file, the empty cells before a filled one and the skipped rows included: repetitions cost no bytes in the file, but memory here. */
const MAX_CELLS = 400_000;
const MAX_SHEETS = 100;

const tooLarge = () => new Problem(413, 'too-large', 'Die Tabelle ist zu groß.', 'Eine Tabelle darf höchstens 20.000 Zeilen, 200 Spalten und entpackt 10 MB haben. Wähle bei der Bank einen kürzeren Zeitraum. Es wurde nichts eingetragen.');
const locked = () => new Problem(422, 'locked-sheet', 'Diese Tabelle lässt sich nicht öffnen.', 'Sie hat ein Passwort oder das alte Format XLS. Speichere sie in Excel oder LibreOffice ohne Passwort als XLSX oder ODS. Es wurde nichts eingetragen.');
const damaged = () => new Problem(422, 'damaged-sheet', 'Die Tabelle ist beschädigt.', 'Lade sie bei der Bank noch einmal herunter. Es wurde nichts eingetragen.');

/** The text of any bank file, whatever it came as. */
export function textOf(bytes: Buffer): string {
  // The old Office container: .xls, and every XLSX with a password.
  if (bytes.toString('hex', 0, 8) === 'd0cf11e0a1b11ae1') throw locked();
  if (bytes.toString('latin1', 0, 4) !== 'PK\u0003\u0004') return decode(bytes);
  try {
    return sheetText(bytes);
  } catch (e) {
    // A line of the XML inside tells the person nothing; reading past the end is a RangeError.
    if (e instanceof RangeError || (e instanceof Problem && e.type === 'unreadable-line')) throw damaged();
    throw e;
  }
}

function sheetText(bytes: Buffer): string {
  const read = unzip(bytes);
  if (read('META-INF/manifest.xml')?.includes('encryption-data')) throw locked();
  const ods = read('content.xml');
  const texts: string[] = [];
  for (const sheet of ods === undefined ? xlsxSheets(read) : odsSheets(ods)) {
    const text = sheet.map((cells) => cells.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\n');
    if (importerFor(text)) return text;
    texts.push(text);
  }
  const found = texts.find((t) => { try { return layoutOf(t).headerHash; } catch { return false; } }) ?? texts[0];
  if (found === undefined) throw notABankFile();
  return found;
}

/** Reads entries of a ZIP archive by name; together they may not unpack to more than the bound. */
function unzip(b: Buffer) {
  const end = b.lastIndexOf('PK\u0005\u0006');
  if (end < 0) throw damaged();
  const count = b.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) throw tooLarge();
  const entries = new Map<string, number>();
  for (let i = 0, p = b.readUInt32LE(end + 16); i < count; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw damaged();
    const name = p + 46;
    entries.set(b.toString('utf8', name, name + b.readUInt16LE(p + 28)), p);
    p = name + b.readUInt16LE(p + 28) + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  let left = MAX_BYTES;
  return (name: string): string | undefined => {
    const p = entries.get(name);
    if (p === undefined) return undefined;
    if (b.readUInt16LE(p + 8) & 1) throw locked();
    const local = b.readUInt32LE(p + 42);
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const packed = b.subarray(start, start + b.readUInt32LE(p + 20));
    let data = packed;
    if (b.readUInt16LE(p + 10) !== 0) {
      try {
        data = inflateRawSync(packed, { maxOutputLength: Math.max(left, 1) });
      } catch (e) {
        throw (e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? tooLarge() : damaged();
      }
    }
    left -= data.length;
    if (left < 0) throw tooLarge();
    if (crc32(data) !== b.readUInt32LE(p + 16)) throw damaged();
    return decode(data);
  };
}

/** What all sheets of one file may hold together. */
class Budget {
  chars = MAX_BYTES;
  cells = MAX_CELLS;
  private sheets = MAX_SHEETS;
  sheet() {
    if (--this.sheets < 0) throw tooLarge();
    return new Sheet(this);
  }
}

/** Collects cells at their place; the index of a row stays its number in the sheet, so a message names the right line. */
class Sheet {
  readonly rows: string[][] = [];
  private readonly left: Budget;
  constructor(left: Budget) {
    this.left = left;
  }
  set(row: number, column: number, value: string) {
    // One line per row, in the text as in the sheet.
    const text = value.replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (row >= MAX_ROWS || column >= MAX_COLUMNS) throw tooLarge();
    const cells = this.rows[row] ?? [];
    this.left.chars -= text.length;
    this.left.cells -= Math.max(0, row + 1 - this.rows.length) + Math.max(0, column + 1 - cells.length);
    if (this.left.chars < 0 || this.left.cells < 0) throw tooLarge();
    while (this.rows.length <= row) this.rows.push([]);
    this.rows[row] = cells;
    while (cells.length < column) cells.push('');
    cells[column] = text;
  }
}

/** A stored number as a German amount. Spreadsheets keep 12.3 as 12.300000000000001, so a hair beside a cent is that cent. */
function numberText(raw: string) {
  const n = Number(raw);
  if (/^-?\d+$/.test(raw) || raw === '' || !Number.isFinite(n)) return raw;
  const cents = n.toFixed(2);
  if (Math.abs(n - Number(cents)) < 1e-6) return cents.replace('.', ',').replace(/,00$/, '');
  // Three decimals could be read as thousands: a fourth keeps the number from ever passing as an amount.
  return String(n).replace('.', ',').replace(/(,\d{3})$/, '$10');
}
/** Days since 1970 as a German day, without the time. */
function dayText(days: number) {
  const [y, m, d] = new Date(Math.floor(days) * 86_400_000).toISOString().slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

function* xlsxSheets(read: (name: string) => string | undefined): Generator<string[][]> {
  const book = read('xl/workbook.xml');
  if (book === undefined) throw notABankFile();
  const workbook = readXml(book);
  const parts = all(readXml(read('xl/_rels/workbook.xml.rels') ?? ''), 'Relationship').map((r) => r.attrs);
  const part = (is: (r: Record<string, string>) => boolean | undefined) => {
    const target = parts.find(is)?.Target;
    return target && read(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  };
  const strings = all(readXml(part((r) => r.Type?.endsWith('/sharedStrings')) || '<sst/>'), 'si').map(runs);
  const styles = readXml(part((r) => r.Type?.endsWith('/styles')) || '<styleSheet/>');
  const formats = new Map(all(styles, 'numFmts/numFmt').map((f) => [f.attrs.numFmtId, f.attrs.formatCode]));
  const dates = all(styles, 'cellXfs/xf').map(({ attrs: { numFmtId } }) => isDateFormat(Number(numFmtId), formats.get(numFmtId)));
  // Day 0 of Excel is 1899-12-30, on old Macs 1904-01-01.
  const epoch = /^(1|true)$/.test(all(workbook, 'workbookPr')[0]?.attrs.date1904 ?? '') ? 24_107 : 25_569;
  const value = (c: XmlNode) => {
    const v = textAt(c, 'v');
    switch (c.attrs.t ?? 'n') {
      case 's': {
        const text = strings[Number(v)];
        if (text === undefined) throw damaged();
        return text;
      }
      case 'inlineStr': return all(c, 'is').map(runs).join('');
      case 'd': return dayText(Date.parse(`${v.slice(0, 10)}T00:00:00Z`) / 86_400_000);
      // Excel knows days up to the year 9999.
      case 'n': return dates[Number(c.attrs.s ?? 0)] && Number(v) >= 1 && Number(v) < 2_958_466 ? dayText(Number(v) - epoch) : numberText(v);
      default: return v;
    }
  };
  const budget = new Budget();
  for (const s of all(workbook, 'sheets/sheet')) {
    const xml = part((r) => r.Id === s.attrs['r:id']);
    if (!xml) throw damaged();
    const sheet = budget.sheet();
    let row = -1;
    for (const r of all(readXml(xml), 'sheetData/row')) {
      row = r.attrs.r ? Number(r.attrs.r) - 1 : row + 1;
      if (!(row >= 0)) throw damaged();
      let column = -1;
      for (const c of all(r, 'c')) {
        column = colIndex(c.attrs.r ?? '') ?? column + 1;
        sheet.set(row, column, value(c));
      }
    }
    yield sheet.rows;
  }
}
/** Text of a shared or inline string; formatted text comes in several runs. */
const runs = (n: XmlNode) => n.children.flatMap((c) => (c.name === 't' ? [c] : c.name === 'r' ? all(c, 't') : [])).map((t) => t.text).join('');

function* odsSheets(xml: string): Generator<string[][]> {
  // Links and formatting inside a cell go, their words stay in place: the reader keeps text and elements apart.
  const plain = xml.replace(/<text:(?:s|tab|line-break)\b[^<>]*>/g, ' ').replace(/<\/?text:(?:span|a)\b[^<>]*>/g, '');
  const budget = new Budget();
  for (const table of all(readXml(plain), 'body/spreadsheet/table')) {
    const sheet = budget.sheet();
    let row = 0;
    for (const r of odsRows(table)) {
      const cells: [column: number, value: string][] = [];
      let column = 0;
      for (const c of r.children) {
        if (c.name !== 'table-cell' && c.name !== 'covered-table-cell') continue;
        const value = odsValue(c);
        const next = column + repeated(c, 'table:number-columns-repeated');
        if (value.trim()) {
          if (next > MAX_COLUMNS) throw tooLarge();
          for (; column < next; column++) cells.push([column, value]);
        }
        column = next;
      }
      const next = row + repeated(r, 'table:number-rows-repeated');
      // Two equal bookings one below the other are one repeated row.
      if (cells.length) for (; row < next; row++) for (const [at, value] of cells) sheet.set(row, at, value);
      row = next;
    }
    yield sheet.rows;
  }
}
/** Rows in order, also those inside header rows and groups. */
const odsRows = (n: XmlNode): XmlNode[] => n.children.flatMap((c) => (c.name === 'table-row' ? [c] : /^table-(rows|header-rows|row-group)$/.test(c.name) ? odsRows(c) : []));
const repeated = (n: XmlNode, name: string) => {
  const times = Number(n.attrs[name] ?? 1);
  if (!Number.isSafeInteger(times) || times < 1) throw damaged();
  return times;
};
function odsValue(c: XmlNode) {
  switch (c.attrs['office:value-type']) {
    case 'date': return dayText(Date.parse(`${(c.attrs['office:date-value'] ?? '').slice(0, 10)}T00:00:00Z`) / 86_400_000);
    case 'float': case 'currency': return numberText(c.attrs['office:value'] ?? '');
    default: return all(c, 'p').map((p) => p.text).join(' ');
  }
}
