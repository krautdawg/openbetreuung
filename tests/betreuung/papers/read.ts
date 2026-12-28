import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync, inflateSync } from 'node:zlib';

/** The text of a PDF made by pdfkit, page by page: reads the content streams and the ToUnicode map of each font, so CI needs no extra tool. */
export function pdfPages(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1');
  const objects = new Map<string, { dict: string; stream: Buffer | null }>();
  for (const m of raw.matchAll(/(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) {
    const at = m[2]!.indexOf('\nstream\n');
    const dict = at < 0 ? m[2]! : m[2]!.slice(0, at);
    const bytes = at < 0 ? null : Buffer.from(m[2]!.slice(at + 8, m[2]!.lastIndexOf('\nendstream')), 'latin1');
    objects.set(m[1]!, { dict, stream: bytes && (/FlateDecode/.test(dict) ? inflateSync(bytes) : bytes) });
  }
  const ref = (dict: string, key: string) => objects.get(new RegExp(`/${key} (\\d+) 0 R`).exec(dict)?.[1] ?? '');
  const maps = new Map<string, Map<number, string>>();
  const fontMap = (id: string) => {
    if (!maps.has(id)) {
      const map = new Map<number, string>();
      const cmap = ref(objects.get(id)!.dict, 'ToUnicode')?.stream?.toString('latin1') ?? '';
      for (const block of cmap.matchAll(/beginbfrange\s([\s\S]*?)endbfrange/g)) {
        for (const r of block[1]!.matchAll(/<([0-9a-f]+)> <([0-9a-f]+)> \[([^\]]*)\]/gi)) {
          [...r[3]!.matchAll(/<([0-9a-f ]+)>/gi)].forEach((c, i) => map.set(parseInt(r[1]!, 16) + i, Buffer.from(c[1]!.replaceAll(' ', ''), 'hex').swap16().toString('utf16le')));
        }
      }
      maps.set(id, map);
    }
    return maps.get(id)!;
  };
  const kids = [...objects.values()].find((o) => /\/Type \/Pages/.test(o.dict))!.dict.match(/\/Kids \[([^\]]*)\]/)![1]!;
  return [...kids.matchAll(/(\d+) 0 R/g)].map((k) => {
    const page = objects.get(k[1]!)!;
    const resources = ref(page.dict, 'Resources')?.dict ?? page.dict;
    const fonts = new Map([...resources.matchAll(/\/(F\d+) (\d+) 0 R/g)].map((f) => [f[1]!, f[2]!]));
    let map = new Map<number, string>();
    const out: string[] = [];
    for (const t of ref(page.dict, 'Contents')!.stream!.toString('latin1').matchAll(/\/(F\d+) [\d.]+ Tf|\[((?:<[0-9a-f]*>[^\]]*)+)\] TJ/gi)) {
      if (t[1]) map = fontMap(fonts.get(t[1])!);
      else out.push([...t[2]!.matchAll(/<([0-9a-f]*)>/gi)].flatMap((h) => h[1]!.match(/.{4}/g) ?? []).map((g) => map.get(parseInt(g, 16)) ?? '?').join(''));
    }
    return out.join('\n');
  });
}
export const pdfText = (pdf: Buffer) => pdfPages(pdf).join('\n');

/** The entries of a ZIP by their central directory. */
export function unzip(file: Buffer) {
  const out = new Map<string, Buffer>();
  let at = file.readUInt32LE(file.length - 6);
  while (file.readUInt32LE(at) === 0x02014b50) {
    const [size, nameLength, offset] = [file.readUInt32LE(at + 20), file.readUInt16LE(at + 28), file.readUInt32LE(at + 42)];
    const start = offset + 30 + file.readUInt16LE(offset + 26);
    out.set(file.subarray(at + 46, at + 46 + nameLength).toString('utf8'), inflateRawSync(file.subarray(start, start + size)));
    at += 46 + nameLength;
  }
  return out;
}

/** An encrypted PDF, as a bank may send it: pdf-lib refuses to open it. */
export function protectedPdf() {
  return Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n3 0 obj\n<< /Filter /Standard /V 1 /R 2 /O (x) /U (x) /P -4 >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 3 0 R /Size 4 >>\n%%EOF');
}

/** Second reading with poppler for the folder, whose pages pdf-lib wrote; null where it is not installed. */
export function popplerText(pdf: Buffer): string | null {
  const dir = mkdtempSync(join(tmpdir(), 'ob-pdf-'));
  try {
    writeFileSync(join(dir, 'a.pdf'), pdf);
    return execFileSync('pdftotext', ['-layout', join(dir, 'a.pdf'), '-'], { encoding: 'utf8' });
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
