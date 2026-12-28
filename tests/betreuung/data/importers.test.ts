import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { importerFor, type ParsedFile } from '../../../src/server/betreuung/import/index.ts';
import { layoutOf, parseMapped } from '../../../src/server/betreuung/import/mapping.ts';
import { decode, parseAmount, parseDay, readCsv } from '../../../src/server/betreuung/import/text.ts';

const bytes = (name: string) => readFileSync(new URL(`../bank-samples/${name}`, import.meta.url));
const sample = (name: string) => decode(bytes(name));
const parse = (text: string): ParsedFile => importerFor(text)!.parse({ text });
const refusal = (f: () => unknown) => { try { f(); } catch (e) { return e as { type: string; extra?: { line?: number }; title: string }; } throw new Error('not refused'); };

const SIX = [
  ['2026-11-02', -5000, '', 'Geldautomat Musterstadt'],
  ['2026-11-02', -5000, '', 'Geldautomat Musterstadt'],
  ['2026-11-04', -98000, 'Seniorenheim Beispielhof', 'Heimkosten 11/2026'],
  ['2026-11-16', -25000, 'Erika Beispiel', 'Umbuchung Sparkonto'],
  ['2026-11-18', 1230, 'Apotheke am Beispielplatz', 'Erstattung Zuzahlung; Beleg 7'],
  ['2026-11-30', 131045, 'Rentenkasse Beispiel', 'Rente 11/2026'],
];
const IBANS = [null, null, 'DE52000000000000000003', 'DE79000000000000000002', 'DE95000000000000000005', 'DE25000000000000000004'];
const OWN = 'DE09000000000000000001';

/** What each layout can say beyond the six bookings: own IBAN, balance, range, other account, skipped rows. */
const FILES: [file: string, key: string, own: string | null, balance: boolean, from: string, ibans: boolean, skipped: string[]][] = [
  ['sparkasse-csv-camt-v8.csv', 'sparkasse', OWN, false, '2026-11-02', true, ['pending']],
  ['volksbank.csv', 'volksbank', OWN, true, '2026-11-02', true, []],
  ['dkb.csv', 'dkb', OWN, true, '2026-11-02', true, []],
  ['ing.csv', 'ing', OWN, true, '2026-11-01', false, []],
  ['postbank-deutsche-bank.csv', 'postbank', OWN, true, '2026-11-01', true, []],
  ['commerzbank.csv', 'commerzbank', OWN, false, '2026-11-02', true, ['zero']],
  ['comdirect.csv', 'comdirect', null, true, '2026-11-01', true, ['pending']],
  ['camt053-v08.xml', 'camt053', OWN, true, '2026-11-01', true, []],
];

/** Version 02 of the same statement: status and names without their wrapper elements. */
const camt02 = () => sample('camt053-v08.xml').replace('camt.053.001.08', 'camt.053.001.02').replace(/<Sts>\s*<Cd>(\w+)<\/Cd>\s*<\/Sts>/g, '<Sts>$1</Sts>').replace(/<\/?Pty>/g, '');

describe('the same month in eight formats', () => {
  it.each(FILES)('%s', (file, key, own, balance, from, ibans, skipped) => {
    const f = parse(sample(file));
    expect(f.format).toBe(key);
    expect(f.rows.map((r) => [r.bookedOn, r.amountCents, r.counterparty, r.purpose])).toEqual(SIX);
    expect(f.rows.map((r) => r.counterpartyIban)).toEqual(ibans ? IBANS : IBANS.map(() => null));
    expect([f.ownIban, f.openingCents, f.closingCents]).toEqual([own, balance ? 120000 : null, balance ? 119275 : null]);
    expect([f.coversFrom, f.coversTo]).toEqual([from, '2026-11-30']);
    expect(f.skipped.map((s) => s.reason)).toEqual(skipped);
    expect(f.rows.every((r) => Object.keys(r.raw).length > 3)).toBe(true);
  });

  it('reads CAMT.053 version 02', () => {
    const text = camt02();
    expect(text).not.toBe(sample('camt053-v08.xml'));
    expect(text).not.toContain('<Pty>');
    const { rows, ...frame } = parse(text);
    const { rows: rows8, ...frame8 } = parse(sample('camt053-v08.xml'));
    expect(frame).toEqual(frame8);
    expect(rows.map(({ raw: _r, line: _l, ...r }) => r)).toEqual(rows8.map(({ raw: _r, line: _l, ...r }) => r));
  });

  it('keeps the bank reference of CAMT and comdirect', () => {
    expect(parse(sample('camt053-v08.xml')).rows.map((r) => r.bankRef).slice(0, 2)).toEqual(['BEISPIEL-0001', 'BEISPIEL-0002']);
    expect(parse(sample('comdirect.csv')).rows.map((r) => r.bankRef)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `BEISPIEL000${n}/1`));
  });

  it('reads the same file as Windows-1252 and as UTF-8', () => {
    const text = sample('dkb.csv');
    const cp1252 = Buffer.from([...text].map((c) => (c === '€' ? 0x80 : c.charCodeAt(0))));
    expect(parse(decode(cp1252))).toEqual(parse(text));
  });

  it('reads an older Commerzbank file without the last three columns', () => {
    const text = sample('commerzbank.csv').split('\r\n').map((l) => l.replace(/;[^;]*;[^;]*;(?:"[^"]*"|[^;"]*)$/, '')).join('\r\n');
    expect(text).not.toContain('Verwendungszweck');
    expect(parse(text).rows.map((r) => r.amountCents)).toEqual(SIX.map((r) => r[1]));
    expect(parse(text).rows[2]!.purpose).toContain('Heimkosten 11/2026');
  });
});

describe('a file that cannot be right is refused as a whole', () => {
  it('names the line without a readable amount', () => {
    const lines = sample('volksbank.csv').split('\r\n');
    lines[3] = lines[3]!.replace(';-250,00;', ';;');
    expect(refusal(() => parse(lines.join('\r\n')))).toMatchObject({ type: 'unreadable-line', extra: { line: 4 } });
  });
  it('names the line with an impossible day', () => {
    expect(refusal(() => parse(sample('sparkasse-csv-camt-v8.csv').replace('"18.11.26"', '"31.11.26"')))).toMatchObject({ type: 'unreadable-line', extra: { line: 4 } });
  });
  it('counts lines inside a quoted cell', () => {
    const text = sample('commerzbank.csv').replace('"Apotheke am', '"Apotheke\r\nam').replace(';-250;', ';x;');
    expect(refusal(() => parse(text))).toMatchObject({ extra: { line: 6 } });
  });
  it('refuses another currency', () => {
    expect(refusal(() => parse(sample('volksbank.csv').replace('-980,00;EUR', '-980,00;CHF')))).toMatchObject({ type: 'unreadable-line', extra: { line: 5 } });
  });
  it.each([
    ['volksbank.csv', (t: string) => t.split('\r\n').filter((l) => !l.includes('-250,00')).join('\r\n')],
    ['ing.csv', (t: string) => t.replace(';12,30;', ';12,03;')],
    ['postbank-deutsche-bank.csv', (t: string) => t.replace(/.*Heimkosten.*\r\n/, '')],
    ['comdirect.csv', (t: string) => t.replace('"1.200,00 EUR"', '"1.300,00 EUR"')],
    ['camt053-v08.xml', (t: string) => t.replace('1192.75', '1192.57')],
  ])('refuses %s when it does not add up', (file, spoil) => {
    const text = spoil(sample(file));
    expect(text).not.toBe(sample(file));
    expect(refusal(() => parse(text))).toMatchObject({ type: 'does-not-add-up' });
  });
  it('refuses XML with a DTD, an unknown entity or a missing end', () => {
    const text = sample('camt053-v08.xml');
    expect(refusal(() => parse(text.replace('<Document', '<!DOCTYPE x [<!ENTITY e "x">]><Document')))).toMatchObject({ type: 'unreadable-line', extra: { line: 2 } });
    expect(refusal(() => parse(text.replace('Heimkosten', '&e;')))).toMatchObject({ type: 'unreadable-line' });
    expect(refusal(() => parse(text.slice(0, -20)))).toMatchObject({ type: 'unreadable-line' });
    expect(parse(text.replace('Rentenkasse Beispiel', 'Rente &amp; S&#246;hne')).rows[5]!.counterparty).toBe('Rente & Söhne');
  });
  it('refuses a line with thousands of columns at once', () => {
    const at = performance.now();
    expect(refusal(() => readCsv(`${'a;'.repeat(2_000_000)}\n`))).toMatchObject({ type: 'not-a-bank-file' });
    expect(importerFor(`${'a;'.repeat(2_000_000)}\n`)).toBeUndefined();
    expect(refusal(() => layoutOf(`${'a;'.repeat(2_000_000)}\n`))).toMatchObject({ type: 'not-a-bank-file' });
    expect(performance.now() - at).toBeLessThan(2000);
  });
  it('refuses a file with two accounts and one that is no text', () => {
    const text = sample('volksbank.csv').replace(/DE09000000000000000001(?=[^\r]*Heimkosten)/, 'DE79000000000000000002');
    expect(refusal(() => parse(text))).toMatchObject({ type: 'several-accounts' });
    expect(refusal(() => decode(Buffer.from('PK\0\0')))).toMatchObject({ type: 'not-a-bank-file' });
  });
});

describe('CAMT with one statement per day', () => {
  const day = (n: number, open: string, close: string, amount: string) => `<Stmt><Acct><Id><IBAN>${OWN}</IBAN></Id></Acct>
    <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${open}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-0${n}</Dt></Dt></Bal>
    <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${close}</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-0${n}</Dt></Dt></Bal>
    <Ntry><Amt Ccy="EUR">${amount}</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-11-0${n}</Dt></BookgDt></Ntry></Stmt>`;
  const file = (...days: string[]) => `<?xml version="1.0"?><c:Document xmlns:c="x"><BkToCstmrStmt>${days.join('')}</BkToCstmrStmt></c:Document>`;
  it('joins them, and refuses a missing day', () => {
    const [a, b, c] = [day(1, '100.00', '90.00', '10.00'), day(2, '90.00', '85', '5'), day(3, '85.00', '84.99', '0.01')];
    expect(parse(file(b, a, c))).toMatchObject({ openingCents: 10000, closingCents: 8499, coversFrom: '2026-11-01', coversTo: '2026-11-03', rows: [{ amountCents: -1000 }, { amountCents: -500 }, { amountCents: -1 }] });
    expect(refusal(() => parse(file(a, c)))).toMatchObject({ type: 'does-not-add-up' });
  });
});

describe('amounts, days and rows', () => {
  it.each([['1.310,45', 131045], ['12,3', 1230], ['-250', -25000], ['+7', 700], ['1.192,75 €', 119275], ['0', 0], ['-0,00', 0], ['1.234', 123400], ['0,29', 29], ['\u2212 5,00', -500]])('%s', (s, cents) => expect(parseAmount(s)).toBe(cents));
  it.each(['', 'x', '1.5', '1,234.56', '12,345', '1.23,45', '--5', '5 USD', '99999999999'])('no amount: %s', (s) => expect(parseAmount(s)).toBeNull());
  it('reads the decimal point when told so', () => expect([parseAmount('1,310.45', '.'), parseAmount('1.310,45', '.')]).toEqual([131045, null]));
  it('knows the calendar', () => {
    expect([parseDay('1.2.2026', 'dd.mm.yyyy'), parseDay('29.02.28', 'dd.mm.yy'), parseDay('29.02.2026', 'dd.mm.yyyy'), parseDay('2026-13-01', 'yyyy-mm-dd'), parseDay('31/12/2026', 'dd/mm/yyyy')]).toEqual(['2026-02-01', '2028-02-29', null, null, '2026-12-31']);
  });
  it('reads quotes, doubled quotes and separators inside cells', () => {
    expect(readCsv('a;"b ""c""; d"\r\n\r\n"x\ny";z')).toEqual([{ line: 1, cells: ['a', 'b "c"; d'] }, { line: 2, cells: [''] }, { line: 3, cells: ['x\ny', 'z'] }]);
  });
});

describe('an unknown bank', () => {
  const text = 'Kontoauszug Beispielbank\n\nDatum,Text,Ein,Aus,Saldo\n2026-11-02,Abhebung,,50.00,1150.00\n2026-11-03,"Rente, November","1,310.45",,2460.45\n';
  const columns = { bookedOn: 0, purpose: 1, credit: 2, debit: 3, balance: 4 };
  it('is recognised by no importer and shows its columns', () => {
    expect(importerFor(text)).toBeUndefined();
    expect(layoutOf(text)).toMatchObject({ columns: ['Datum', 'Text', 'Ein', 'Aus', 'Saldo'], body: [{ line: 4 }, { line: 5 }], headerHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
  it('is read with the columns the person chose', () => {
    expect(parseMapped(text, { columns, dateFormat: 'yyyy-mm-dd', decimal: '.' })).toMatchObject({ format: 'mapping', openingCents: 120000, closingCents: 246045, rows: [{ amountCents: -5000, purpose: 'Abhebung' }, { amountCents: 131045, purpose: 'Rente, November' }] });
  });
  it('is refused with the wrong format, a missing column or two amounts', () => {
    expect(refusal(() => parseMapped(text, { columns, dateFormat: 'dd.mm.yyyy', decimal: '.' }))).toMatchObject({ type: 'unreadable-line', extra: { line: 4 } });
    expect(refusal(() => parseMapped(text, { columns: { bookedOn: 0 }, dateFormat: 'yyyy-mm-dd', decimal: '.' }))).toMatchObject({ type: 'validation' });
    expect(refusal(() => parseMapped(text, { columns: { bookedOn: 0, amount: 9 }, dateFormat: 'yyyy-mm-dd', decimal: '.' }))).toMatchObject({ type: 'validation' });
    expect(refusal(() => parseMapped(text.replace(',,50.00', ',7,50.00'), { columns, dateFormat: 'yyyy-mm-dd', decimal: '.' }))).toMatchObject({ type: 'unreadable-line' });
  });
  it('does not lose the first booking of a file without a header', () => {
    expect(layoutOf('02.11.2026;-50,00;Abhebung\n03.11.2026;12,30;Erstattung\n')).toMatchObject({ columns: ['1', '2', '3'], body: [{ line: 1 }, { line: 2 }], headerHash: null });
  });
  it('is no bank file without columns or as XML of another kind', () => {
    for (const t of ['nur Text', '<html><body>x</body></html>', '']) expect(refusal(() => layoutOf(t))).toMatchObject({ type: 'not-a-bank-file' });
  });
});
