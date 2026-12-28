import { camt053 } from './camt053.ts';
import { comdirect } from './comdirect.ts';
import { commerzbank } from './commerzbank.ts';
import { dkb } from './dkb.ts';
import { ing } from './ing.ts';
import { postbank } from './postbank.ts';
import { sparkasse } from './sparkasse.ts';
import { topRows } from './table.ts';
import { tomorrow } from './tomorrow.ts';
import { volksbank } from './volksbank.ts';

/** Bank files (design.md §3.6). The three interfaces are the contract; one file per format joins `importers`. */
export interface BankRow { line: number; bookedOn: string; valueOn: string | null; amountCents: number; counterparty: string; counterpartyIban: string | null; purpose: string; bankRef: string | null; balanceAfterCents: number | null; raw: Record<string, string> }
export interface ParsedFile { format: string; ownIban: string | null; coversFrom: string | null; coversTo: string | null; openingCents: number | null; closingCents: number | null; rows: BankRow[]; skipped: { line: number; reason: 'pending' | 'zero'; /** Day and amount of a pending row, as far as the file states them. */ bookedOn?: string; amountCents?: number }[] }
export interface Importer { key: string; label: string; detect(file: { text: string; header: string[][] }): boolean; parse(file: { text: string }): ParsedFile }

export const importers: Importer[] = [sparkasse, volksbank, dkb, ing, postbank, commerzbank, comdirect, tomorrow, camt053];

/** The importer whose header names stand near the top of the file, whatever the file is called. */
export function importerFor(text: string): Importer | undefined {
  const header = [';', ','].flatMap((separator) => topRows(text, separator));
  return importers.find((i) => i.detect({ text, header }));
}
