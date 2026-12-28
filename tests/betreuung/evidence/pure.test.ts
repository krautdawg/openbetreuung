import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Books } from '../../../src/server/betreuung/balance.ts';
import { coverageOf } from '../../../src/server/betreuung/coverage.ts';
import { readReceipt, requirePdf } from '../../../src/server/betreuung/images.ts';

const YEAR = { from: '2026-01-01', to: '2026-12-31' };
const account = (over = {}) => ({ id: 'a', kind: 'current', self_managed: false, tracked_from: '2026-01-01', closed_on: null, ...over });
const pdf = (covers_from: string, covers_to: string, source = 'statement') => ({ account_id: 'a', source, covers_from, covers_to });
const missing = (statements: object[], over = {}, range = YEAR) => coverageOf({ accounts: [account(over)], statements } as unknown as Books, range)[0]?.missing;

describe('coverage of the bank statements', () => {
  it('names the missing March', () => {
    expect(missing([pdf('2026-04-01', '2026-12-31'), pdf('2026-01-01', '2026-02-28')])).toEqual([{ from: '2026-03-01', to: '2026-03-31' }]);
  });
  it('joins overlapping and touching statements and cuts them to the range', () => {
    expect(missing([pdf('2025-12-15', '2026-06-30'), pdf('2026-02-01', '2026-02-28'), pdf('2026-07-01', '2027-01-15')])).toEqual([]);
    expect(missing([pdf('2027-02-01', '2027-02-28')])).toEqual([YEAR]);
    expect(missing([])).toEqual([YEAR]);
  });
  it('asks only for the days the account existed, and only for the PDFs of the bank', () => {
    expect(missing([pdf('2026-03-10', '2026-04-30')], { tracked_from: '2026-03-10', closed_on: '2026-05-20' })).toEqual([{ from: '2026-05-01', to: '2026-05-20' }]);
    expect(missing([pdf('2026-01-01', '2026-12-31', 'import')])).toEqual([YEAR]);
  });
  it('leaves out cash, the care home account and what the person manages alone', () => {
    for (const over of [{ kind: 'cash' }, { kind: 'care_home' }, { self_managed: true }, { closed_on: '2025-12-31' }]) expect(missing([], over)).toBeUndefined();
  });
});

/** A JPEG with nothing but an EXIF orientation. */
function photo(orientation: number, little = true) {
  const t = Buffer.alloc(26);
  const u16 = (v: number, o: number) => (little ? t.writeUInt16LE(v, o) : t.writeUInt16BE(v, o));
  const u32 = (v: number, o: number) => (little ? t.writeUInt32LE(v, o) : t.writeUInt32BE(v, o));
  t.write(little ? 'II' : 'MM', 0, 'latin1');
  u16(42, 2); u32(8, 4); u16(1, 8); u16(0x0112, 10); u16(3, 12); u32(1, 14); u16(orientation, 18);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, body.length + 2]);
  return Buffer.concat([head, body, Buffer.from([0xff, 0xda])]);
}

describe('type and rotation of a receipt', () => {
  it('goes by the content', () => {
    expect(readReceipt(Buffer.from('%PDF-1.7 x')).mimeType).toBe('application/pdf');
    expect(readReceipt(Buffer.from('\u00ef\u00bb\u00bf\r\n%PDF-1.7', 'latin1')).mimeType).toBe('application/pdf');
    expect(readReceipt(Buffer.from('\u0089PNG\r\n\u001a\n....', 'latin1')).mimeType).toBe('image/png');
    expect(readReceipt(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')).mimeType).toBe('image/webp');
    for (const bad of ['<html>%PDF-1.4', 'MZ\u0090', 'GIF89a', '\0\0\0 ftypheic', '<svg xmlns="x"/>', '%']) expect(() => readReceipt(Buffer.from(bad, 'latin1')), bad).toThrow('Diese Datei können wir nicht lesen.');
    expect(() => requirePdf(photo(1))).toThrow('Ein Kontoauszug muss eine PDF-Datei sein.');
  });
  it('refuses a picture that unpacks to more than it says, or to more than fifty megapixels', () => {
    const bomb = (width: number, height: number, bytes: number, extra = Buffer.alloc(0)) => {
      const chunk = (type: string, data: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(data.length); return Buffer.concat([n, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]); };
      const head = Buffer.alloc(13);
      head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 0;
      return Buffer.concat([Buffer.from('\u0089PNG\r\n\u001a\n', 'latin1'), chunk('IHDR', head), extra, chunk('IDAT', deflateSync(Buffer.alloc(bytes)))]);
    };
    expect(readReceipt(bomb(100, 100, 100 * 101)).mimeType).toBe('image/png');
    for (const bad of [bomb(60_000, 60_000, 10), bomb(10, 10, 5_000_000), bomb(10, 10, 110, Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.from('acTL', 'latin1'), Buffer.alloc(4)]))]) expect(() => readReceipt(bad)).toThrow('Dieses Bild ist zu groß.');
  });
  it('reads how the phone was held, in both byte orders, and survives a damaged header', () => {
    expect([1, 3, 6, 8, 99].map((o) => readReceipt(photo(o)).rotate)).toEqual([0, 180, 90, 270, 0]);
    expect(readReceipt(photo(6, false)).rotate).toBe(90);
    expect(readReceipt(photo(6).subarray(0, 24)).rotate).toBe(0);
    expect(readReceipt(Buffer.from([0xff, 0xd8, 0xff])).rotate).toBe(0);
  });
});
