import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { importerFor } from '../../../src/server/betreuung/import/index.ts';
import { layoutOf, parseMapped } from '../../../src/server/betreuung/import/mapping.ts';
import { textOf } from '../../../src/server/betreuung/import/sheet.ts';
import { decode, readCsv } from '../../../src/server/betreuung/import/text.ts';
import { zip } from '../../../src/server/exports/zip.ts';
import { PROBLEM_TEXTS } from '../../../src/server/lang/catalog/problems.ts';

/** Spreadsheets from a bank, written by hand here so that every odd cell is visible. All bookings are invented. */
const pack = (files: Record<string, string>) => zip(Object.entries(files).map(([name, xml]) => ({ name, data: Buffer.from(xml) })));
const rels = (...targets: [type: string, target: string][]) => `<Relationships>${targets.map(([type, target], i) => `<Relationship Id="r${i}" Type="http://x/${type}" Target="${target}"/>`).join('')}</Relationships>`;
/** Styles: 0 plain, 1 the built-in date, 2 a German date of its own, 3 an amount with a word in quotes. */
const STYLES = '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="165" formatCode="0.00 &quot;dm&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>';
function xlsx(sheets: string[], { strings = '', book = '' } = {}) {
  return pack({
    'xl/workbook.xml': `<workbook>${book}<sheets>${sheets.map((_, i) => `<sheet name="S${i}" r:id="r${i}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels(...sheets.map((_, i): [string, string] => ['worksheet', `worksheets/sheet${i}.xml`]), ['sharedStrings', '/xl/strings.xml'], ['styles', 'styles.xml']),
    'xl/strings.xml': `<sst>${strings}</sst>`,
    'xl/styles.xml': STYLES,
    ...Object.fromEntries(sheets.map((rows, i) => [`xl/worksheets/sheet${i}.xml`, `<x:worksheet><x:sheetData>${rows}</x:sheetData></x:worksheet>`])),
  });
}
const ods = (...tables: string[]) => pack({ 'content.xml': `<office:document-content><office:body><office:spreadsheet>${tables.map((t) => `<table:table>${t}</table:table>`).join('')}</office:spreadsheet></office:body></office:document-content>` });
const words = (...cells: string[]) => `<row>${cells.map((c) => `<c t="inlineStr"><is><t>${c}</t></is></c>`).join('')}</row>`;
const odsWords = (...cells: string[]) => `<table:table-row>${cells.map((c) => `<table:table-cell office:value-type="string"><text:p>${c}</text:p></table:table-cell>`).join('')}</table:table-row>`;
const sample = (name: string) => readFileSync(new URL(`../bank-samples/${name}`, import.meta.url));
const parse = (b: Buffer) => { const text = textOf(b); return importerFor(text)!.parse({ text }); };
const refusal = (f: () => unknown) => { try { f(); } catch (e) { return e as { type: string; message: string; detail: string; extra?: object }; } throw new Error('not refused'); };
const COLUMNS = { columns: { bookedOn: 0, purpose: 1, amount: 2 }, dateFormat: 'dd.mm.yyyy', decimal: ',' } as const;
const HEAD = words('Tag', 'Zweck', 'Euro');
const cents = (cells: string) => parseMapped(textOf(xlsx([`${HEAD}<row><c s="1"><v>46328</v></c><c/>${cells}</row>`])), COLUMNS).rows[0]?.amountCents;

describe('Tomorrow', () => {
  it('reads CSV, XLSX and ODS as the same bookings', () => {
    const csv = parse(sample('tomorrow.csv'));
    expect(csv).toMatchObject({ format: 'tomorrow', ownIban: null, openingCents: null, closingCents: null, coversFrom: '2026-11-02', coversTo: '2026-11-30' });
    for (const name of ['tomorrow.xlsx', 'tomorrow.ods']) expect(parse(sample(name)).rows.map(({ raw: _r, ...r }) => r)).toEqual(csv.rows.map(({ raw: _r, ...r }) => r));
  });
  it('takes the kind of booking where name and purpose are empty, and only euros', () => {
    const text = sample('tomorrow.csv').toString().replaceAll('Geldautomat Musterstadt', '');
    expect(parse(Buffer.from(text)).rows[0]).toMatchObject({ counterparty: '', counterpartyIban: null, purpose: 'Card Payment' });
    expect(refusal(() => parse(Buffer.from(text.replace('12.30,EUR', '12.30,USD'))))).toMatchObject({ type: 'unreadable-line', extra: { line: 3 } });
    expect(refusal(() => parse(Buffer.from(text.replace('12.30,EUR', '1.234,EUR'))))).toMatchObject({ type: 'unreadable-line', extra: { line: 3 } });
  });
});

it('reads a German bank file that was saved as a spreadsheet', () => {
  const { rows: got, ...frame } = parse(ods(readCsv(decode(sample('dkb.csv'))).map((r) => odsWords(...r.cells)).join('')));
  const { rows: want, ...same } = parse(sample('dkb.csv'));
  expect(frame).toMatchObject({ format: same.format, ownIban: same.ownIban, closingCents: same.closingCents });
  expect(got.map((r) => [r.bookedOn, r.amountCents])).toEqual(want.map((r) => [r.bookedOn, r.amountCents]));
});

describe('XLSX', () => {
  it('reads shared and formatted words, days, empty cells and the stored value of a formula', () => {
    const file = xlsx([`${HEAD}<row r="4"><c r="A4" s="2"><v>46328.75</v></c><c r="C4" s="3"><f>SUM(X1:X9)</f><v>-12.3</v></c></row><row r="5"><c r="A5" t="d"><v>2026-11-04</v></c><c r="B5" t="s"><v>0</v></c><c r="C5" t="str"><v>1.310,45</v></c></row>`],
      { strings: '<si><r><t>Miete </t></r><r><t>&amp; "Strom"; 11/2026</t></r><rPh><t>x</t></rPh></si>' });
    expect(parseMapped(textOf(file), COLUMNS).rows).toMatchObject([
      { line: 4, bookedOn: '2026-11-02', purpose: '', amountCents: -1230 },
      { line: 5, bookedOn: '2026-11-04', purpose: 'Miete & "Strom"; 11/2026', amountCents: 131045 },
    ]);
  });
  it('counts days from 1904 when the file says so', () => {
    const file = (book: string, day: number) => xlsx([`${HEAD}<row><c s="1"><v>${day}</v></c><c/><c><v>1</v></c></row>`], { book });
    expect(parseMapped(textOf(file('<workbookPr date1904="1"/>', 44866)), COLUMNS).rows[0]!.bookedOn).toBe('2026-11-02');
    expect(parseMapped(textOf(file('<workbookPr date1904="0"/>', 46328)), COLUMNS).rows[0]!.bookedOn).toBe('2026-11-02');
  });
  it.each([['-12.300000000000001', -1230], ['0.29', 29], ['1.005E3', 100500], ['1310', 131000], ['1234567.8899999999', 123456789]])('amount %s to the cent', (v, want) => expect(cents(`<c><v>${v}</v></c>`)).toBe(want));
  it.each(['1.234', '12.345', '0.005'])('no amount, and never thousands: %s', (v) => {
    const text = textOf(xlsx([`${HEAD}<row><c s="1"><v>46328</v></c><c/><c><v>${v}</v></c></row>`]));
    for (const decimal of [',', '.'] as const) expect(refusal(() => parseMapped(text, { ...COLUMNS, decimal }))).toMatchObject({ type: 'unreadable-line', extra: { line: 2 } });
  });
  it.each(['<c><f>1+1</f></c>', '<c t="e"><v>#REF!</v></c>', ''])('refuses a line without a stored amount: %s', (c) => expect(refusal(() => cents(c))).toMatchObject({ type: 'unreadable-line', extra: { line: 2 } }));
  it('takes the first sheet with a header row', () => {
    expect(layoutOf(textOf(xlsx([words('Umsätze'), HEAD + words('02.11.2026', 'Brot', '-3,20'), words('A', 'B', 'C', 'D')]))).columns).toEqual(['Tag', 'Zweck', 'Euro']);
  });
  it('is not confused by commas in the words', () => {
    expect(layoutOf(textOf(xlsx([HEAD + words('02.11.2026', 'a, b, c, d, e', '-3,20')]))).columns).toHaveLength(3);
  });
});

describe('ODS', () => {
  const cell = (attrs: string, text = '') => `<table:table-cell ${attrs}><text:p>${text}</text:p></table:table-cell>`;
  const day = cell('office:value-type="date" office:date-value="2026-11-02T10:00:00"', '2. Nov');
  it('repeats rows and cells, and ignores the empty rest of the sheet', () => {
    const file = ods(`<table:table-header-rows>${odsWords('Tag', 'Wert', 'Zweck', 'Euro')}</table:table-header-rows>
      <table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="2" office:value-type="date" office:date-value="2026-11-02"/><table:table-cell/>${cell('office:value-type="currency" office:value="-50"', '-50,00 €')}<table:table-cell table:number-columns-repeated="16380"/></table:table-row>
      <table:table-row table:number-rows-repeated="3"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>
      <table:table-row>${day}${day}<table:table-cell office:value-type="string"><text:p>Rente <text:span>für </text:span><text:a xlink:href="x">Nov</text:a>ember</text:p><text:p>2026</text:p></table:table-cell>${cell('office:value-type="float" office:value="1310.45"')}</table:table-row>
      <table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>`);
    const { rows } = parseMapped(textOf(file), { ...COLUMNS, columns: { bookedOn: 0, valueOn: 1, purpose: 2, amount: 3 } });
    expect(rows).toMatchObject([{ line: 2, valueOn: '2026-11-02', amountCents: -5000 }, { line: 3, amountCents: -5000 }, { line: 7, purpose: 'Rente für November 2026', amountCents: 131045 }]);
  });
});

describe('a hostile spreadsheet', () => {
  const big = 'x'.repeat(1000);
  const cases: [string, () => Buffer, string][] = [
    ['old XLS, or XLSX with a password', () => Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(600)]), 'locked-sheet'],
    ['ODS with a password', () => pack({ 'META-INF/manifest.xml': '<m><encryption-data/></m>', 'content.xml': 'garbage' }), 'locked-sheet'],
    ['encrypted entries', () => { const b = ods(HEAD); b.writeUInt16LE(1, b.indexOf('PK\u0001\u0002') + 8); return b; }, 'locked-sheet'],
    ['a zip bomb', () => ods(' '.repeat(50_000_000)), 'too-large'],
    ['a bomb in parts', () => xlsx([HEAD + ' '.repeat(6_000_000), ' '.repeat(6_000_000)].reverse()), 'too-large'],
    ['a bomb that lies about its size', () => { const b = ods(' '.repeat(50_000_000)); b.writeUInt32LE(10, b.indexOf('PK\u0001\u0002') + 24); return b; }, 'too-large'],
    ['too many entries', () => pack(Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`${i}.xml`, '']))), 'too-large'],
    ['a row far down', () => xlsx(['<row r="1048576"><c><v>1</v></c></row>']), 'too-large'],
    ['a column far right', () => xlsx(['<row><c r="XFD1"><v>1</v></c></row>']), 'too-large'],
    ['201 columns', () => xlsx([`<row>${'<c><v>1</v></c>'.repeat(201)}</row>`]), 'too-large'],
    ['repeated columns', () => ods('<table:table-row><table:table-cell table:number-columns-repeated="999999999"><text:p>x</text:p></table:table-cell></table:table-row>'), 'too-large'],
    ['repeated rows', () => ods(`<table:table-row table:number-rows-repeated="999999999"><table:table-cell><text:p>x</text:p></table:table-cell></table:table-row>`), 'too-large'],
    ['a long text many times', () => ods(`<table:table-row table:number-rows-repeated="19999"><table:table-cell table:number-columns-repeated="200"><text:p>${big}</text:p></table:table-cell></table:table-row>`), 'too-large'],
    // 400 sheets of 19,999 repeated rows fit into 615 bytes and took all memory of the server.
    ['repeated rows on many sheets', () => ods(Array.from({ length: 90 }, () => '<table:table-row table:number-rows-repeated="19999"><table:table-cell><text:p>x</text:p></table:table-cell></table:table-row>').join('</table:table><table:table>')), 'too-large'],
    ['a filled cell far right in every row', () => ods('<table:table-row table:number-rows-repeated="19999"><table:table-cell table:number-columns-repeated="199"/><table:table-cell><text:p>x</text:p></table:table-cell></table:table-row>'), 'too-large'],
    ['more than 100 sheets', () => ods('</table:table><table:table>'.repeat(100)), 'too-large'],
    ['a repetition that is no number', () => ods('<table:table-row table:number-rows-repeated="-1"/>'), 'damaged-sheet'],
    ['an external entity', () => pack({ 'content.xml': '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>' }), 'damaged-sheet'],
    ['deep nesting', () => ods('<table:table-rows>'.repeat(200_000) + '</table:table-rows>'.repeat(200_000)), 'damaged-sheet'],
    ['a missing shared text', () => xlsx(['<row><c t="s"><v>7</v></c></row>']), 'damaged-sheet'],
    ['a flipped byte', () => { const b = ods(HEAD); b[45]! ^= 0xff; return b; }, 'damaged-sheet'],
    ['a cut file', () => sample('tomorrow.xlsx').subarray(0, 3000), 'damaged-sheet'],
    ['offsets outside the file', () => { const b = ods(HEAD); b.writeUInt32LE(0xfffffff0, b.indexOf('PK\u0001\u0002') + 42); return b; }, 'damaged-sheet'],
    ['another kind of ZIP', () => pack({ 'word/document.xml': '<w/>' }), 'not-a-bank-file'],
  ];
  it.each(cases)('is refused: %s', (_, file, type) => {
    const bytes = file();
    const at = performance.now();
    const p = refusal(() => textOf(bytes));
    expect(p.type).toBe(type);
    expect(performance.now() - at).toBeLessThan(2000);
    for (const text of [p.message, p.detail]) expect(PROBLEM_TEXTS.map(([de]) => de)).toContain(text);
  });
  it('writes a formula as its value only', () => {
    expect(textOf(xlsx([`${HEAD}<row><c t="str"><f>HYPERLINK("http://x")</f><v>x</v></c></row>`]))).not.toContain('HYPERLINK');
  });
});
