import { inflateSync } from 'node:zlib';
import { Problem } from '../http/problem.ts';

/** What an uploaded receipt really is, by its first bytes: never by its name or header. */
export interface ReceiptFile { mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp'; bytes: Buffer; /** EXIF rotation in degrees, for the PDF. */ rotate: 0 | 90 | 180 | 270 }

const at = (b: Buffer, offset: number, ascii: string) => b.toString('latin1', offset, offset + ascii.length) === ascii;

function typeOf(b: Buffer): ReceiptFile['mimeType'] | null {
  // Some banks put a byte order mark or a line break before the header.
  if (/^(\u00ef\u00bb\u00bf)?\s*%PDF-/.test(b.toString('latin1', 0, 16))) return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (at(b, 0, '\u0089PNG\r\n\u001a\n')) return 'image/png';
  if (at(b, 0, 'RIFF') && at(b, 8, 'WEBP')) return 'image/webp';
  return null;
}

/** Clockwise turn that puts a phone photo upright, from the EXIF orientation. A damaged header means "as it is". */
function jpegRotation(b: Buffer): ReceiptFile['rotate'] {
  try {
    for (let p = 2; b[p] === 0xff && b[p + 1] !== 0xda; p += 2 + b.readUInt16BE(p + 2)) {
      if (b[p + 1] !== 0xe1 || !at(b, p + 4, 'Exif\0\0')) continue;
      const tiff = p + 10;
      const little = at(b, tiff, 'II');
      const u16 = (o: number) => (little ? b.readUInt16LE(o) : b.readUInt16BE(o));
      const ifd = tiff + (little ? b.readUInt32LE(tiff + 4) : b.readUInt32BE(tiff + 4));
      for (let i = 0, n = u16(ifd); i < n; i++) {
        const entry = ifd + 2 + i * 12;
        if (u16(entry) !== 0x0112) continue;
        // shortcut: mirrored orientations (2, 4, 5, 7) are only turned; no phone camera writes them.
        return ({ 3: 180, 4: 180, 5: 90, 6: 90, 7: 270, 8: 270 } as const)[u16(entry + 8)] ?? 0;
      }
      return 0;
    }
  } catch {
    // Offsets that point outside the file.
  }
  return 0;
}

/** Larger than any phone photo or scan saved as PNG, small enough to unpack for the court's folder. */
const MAX_PIXELS = 50_000_000;
const tooLarge = () => new Problem(413, 'image-too-large', 'Dieses Bild ist zu groß.', 'Möglich sind PNG-Bilder bis 50 Megapixel. Speichere es kleiner oder als JPEG oder PDF.');

/**
 * A PNG of a few kilobytes can unpack to gigabytes, and the folder for the court unpacks it (JPEG and PDF go in as they
 * are). So its header must name a sane size, and its data must not hold more than that.
 */
function requireSanePng(b: Buffer) {
  // Cut off before the end of its header: damaged, see below.
  if (b.length < 33) return;
  const [width, height, depth] = [b.readUInt32BE(16), b.readUInt32BE(20), b[24]!];
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[b[25]!] ?? 4;
  if (width * height > MAX_PIXELS) throw tooLarge();
  const data: Buffer[] = [];
  for (let p = 8; p + 8 <= b.length; p += 12 + b.readUInt32BE(p)) {
    // The frames of an animation have sizes of their own, and no receipt moves.
    if (at(b, p + 4, 'acTL') || at(b, p + 4, 'fcTL')) throw tooLarge();
    if (at(b, p + 4, 'IDAT')) data.push(b.subarray(p + 8, p + 8 + b.readUInt32BE(p)));
  }
  // Interlaced rows start seven times, hence the doubled filter bytes and a little room.
  const maxOutputLength = height * (Math.ceil((width * channels * depth) / 8) + 1) + 2 * height + width + 64;
  try {
    inflateSync(Buffer.concat(data), { maxOutputLength });
  } catch (err) {
    // Damaged data stays the person's file; it goes into the folder as it is.
    if ((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
  }
}

/** Refuses everything that is not one of the four types. The bytes stay as uploaded; only the PDF for the court turns a photo. */
export function readReceipt(bytes: Buffer): ReceiptFile {
  const mimeType = typeOf(bytes);
  if (!mimeType) throw new Problem(415, 'file-type', 'Diese Datei können wir nicht lesen.', 'Möglich sind PDF, JPEG, PNG und WebP. Es zählt der Inhalt der Datei, nicht ihr Name.');
  if (mimeType === 'image/png') requireSanePng(bytes);
  return { mimeType, bytes, rotate: mimeType === 'image/jpeg' ? jpegRotation(bytes) : 0 };
}

/** A bank statement comes as the bank's PDF. */
export function requirePdf(bytes: Buffer) {
  if (typeOf(bytes) !== 'application/pdf') throw new Problem(415, 'file-type', 'Ein Kontoauszug muss eine PDF-Datei sein.', 'Lade die PDF-Datei Deiner Bank hoch. Einen Auszug auf Papier scannst Du als PDF ein.');
}
