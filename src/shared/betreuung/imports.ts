import { z } from 'zod';
import { cents, day } from './common.ts';

/** `outside`: a day on which the account keeps no bookings (before the ledger starts, after the account was closed). `pending` and `zero` appear in the counts only. */
export const ROW_STATES = ['new', 'known', 'similar', 'outside', 'pending', 'zero'] as const;
export const importRow = z.object({
  line: z.number().int(),
  state: z.enum(ROW_STATES),
  bookedOn: z.string(),
  amountCents: cents,
  counterparty: z.string(),
  purpose: z.string(),
  /** For `similar`: the booking it looks like. */
  similarTo: z.object({ entryId: z.uuid(), bookedOn: z.string(), amountCents: cents, counterparty: z.string().nullable(), purpose: z.string().nullable() }).nullable(),
});
export type ImportRow = z.infer<typeof importRow>;
export const importRun = z.object({
  id: z.uuid(),
  accountId: z.uuid(),
  fileName: z.string(),
  format: z.string(),
  status: z.enum(['preview', 'committed', 'undone']),
  coversFrom: z.string().nullable(),
  coversTo: z.string().nullable(),
  openingCents: cents.nullable(),
  closingCents: cents.nullable(),
  counts: z.object({ new: z.number(), known: z.number(), similar: z.number(), outside: z.number(), pending: z.number(), zero: z.number() }).partial(),
  createdAt: z.string(),
  committedAt: z.string().nullable(),
  undoneAt: z.string().nullable(),
});
export type ImportRun = z.infer<typeof importRun>;
export const importPreview = importRun.extend({
  /** true: no known layout; `columns` and `sample` show the first rows, and nothing is classified. */
  needsMapping: z.boolean(),
  columns: z.array(z.string()),
  sample: z.array(z.array(z.string())),
  rows: z.array(importRow),
  /** Days between the last import of this account and this file. */
  gap: z.object({ from: z.string(), to: z.string() }).nullable(),
  /** The file names no balance: the person types day and balance from the bank statement. */
  needsBalance: z.boolean(),
  /** Balance of the ledger after this import, with the new rows and without the similar ones: each of them decided as new comes on top. */
  computedClosingCents: cents.nullable(),
  /** The account keeps balances only: ask first whether bookings should start. */
  startsLedger: z.boolean(),
});
export type ImportPreview = z.infer<typeof importPreview>;
export const importList = z.array(importRun);

const column = z.number().int().min(0).max(199);
export const importMapping = z.object({
  columns: z.object({
    bookedOn: column,
    valueOn: column.nullish(),
    /** One signed column, or one for money in and one for money out. */
    amount: column.nullish(),
    credit: column.nullish(),
    debit: column.nullish(),
    counterparty: column.nullish(),
    counterpartyIban: column.nullish(),
    purpose: column.nullish(),
    balance: column.nullish(),
  }),
  dateFormat: z.enum(['dd.mm.yyyy', 'dd.mm.yy', 'yyyy-mm-dd', 'dd/mm/yyyy']),
  decimal: z.enum([',', '.']),
  /** Keep it for files with the same header row. */
  remember: z.boolean().default(false),
  name: z.string().trim().min(1).max(80).optional(),
});
export const importCommit = z.object({
  /** One decision per `similar` row: the same booking, or a new one. */
  decisions: z.array(z.object({ line: z.number().int(), take: z.enum(['same', 'new']) })).max(5000).default([]),
  /** Only when the file has no balance of its own. */
  coversTo: day.optional(),
  closingCents: cents.optional(),
  startLedgerFrom: day.optional(),
});
export const importQuery = z.object({ accountId: z.uuid().optional() });
export const importParams = z.object({ id: z.uuid(), importId: z.uuid() });
