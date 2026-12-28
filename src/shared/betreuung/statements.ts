import { z } from 'zod';
import { cents, day, STATEMENT_SOURCES } from './common.ts';
import { accountCoverage } from './figures.ts';

/** A balance typed from the paper, or a cash count. */
export const statementInput = z.object({ accountId: z.uuid(), on: day, closingCents: cents, source: z.enum(['typed', 'count']).default('typed') });
export type StatementInput = z.input<typeof statementInput>;
/** The bank's PDF comes as raw bytes; these belong to it. */
export const statementUploadQuery = z.object({ coversFrom: day, coversTo: day, closingCents: z.coerce.number().pipe(cents) });
export const statementPatch = z.object({ coversFrom: day, coversTo: day, closingCents: cents }).partial().strict();
export const statement = z.object({
  id: z.uuid(),
  version: z.string(),
  accountId: z.uuid(),
  source: z.enum(STATEMENT_SOURCES),
  coversFrom: z.string().nullable(),
  coversTo: z.string(),
  openingCents: cents.nullable(),
  closingCents: cents,
  fileName: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  locked: z.boolean(),
  createdAt: z.string(),
});
export type Statement = z.infer<typeof statement>;
export const statementList = z.array(statement);
export const statementQuery = z.object({ accountId: z.uuid().optional() });
export const statementParams = z.object({ id: z.uuid(), statementId: z.uuid() });
export const coverageQuery = z.object({ periodId: z.uuid().optional() });
export const coverage = z.object({ from: z.string(), to: z.string(), accounts: z.array(accountCoverage) });
export type Coverage = z.infer<typeof coverage>;
