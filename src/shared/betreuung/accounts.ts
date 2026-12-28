import { z } from 'zod';
import { ACCOUNT_KINDS, cents, day, share, text } from './common.ts';
import { patchOf } from '../patch.ts';

const fields = z.object({
  label: z.string().trim().min(1, 'Bitte einen Namen für das Konto angeben.').max(80),
  bankName: text(120).optional(),
  iban: z.string().transform((v) => v.replace(/\s/g, '').toUpperCase()).pipe(z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/, 'Diese IBAN ist nicht vollständig.')).nullish(),
  number: text(40).optional(),
  holder: text(160).optional(),
  blocked: z.enum(['yes', 'no', 'unknown']).default('unknown'),
  openingEvidence: text(300).optional(),
  openingCents: cents,
  /** First day the account counts here; default: the first day of the books. */
  trackedFrom: day.optional(),
  /** Bookings from this day on; null = balances only. */
  ledgerFrom: day.nullish(),
  foundOn: day.nullish(),
});
export const accountInput = fields.extend({
  kind: z.enum(ACCOUNT_KINDS),
  /** Fixed for the life of the row: a changed share closes this account and opens a successor. */
  shareNum: share.shareNum.default(1),
  shareDen: share.shareDen.default(1),
  /** The person manages this account alone (§ 1865 Abs. 3 S. 4 BGB): listed, not counted. */
  selfManaged: z.boolean().default(false),
});
export type AccountInput = z.input<typeof accountInput>;
export const accountPatch = patchOf(fields).extend({ closedOn: day.nullable().optional() }).strict();

export const account = z.object({
  id: z.uuid(),
  version: z.string(),
  kind: z.enum(ACCOUNT_KINDS),
  label: z.string(),
  bankName: z.string().nullable(),
  iban: z.string().nullable(),
  number: z.string().nullable(),
  holder: z.string().nullable(),
  shareNum: z.number(),
  shareDen: z.number(),
  blocked: z.enum(['yes', 'no', 'unknown']),
  selfManaged: z.boolean(),
  trackedFrom: z.string(),
  openingCents: cents,
  openingEvidence: z.string().nullable(),
  ledgerFrom: z.string().nullable(),
  foundOn: z.string().nullable(),
  closedOn: z.string().nullable(),
  /** Number of the account on papers, the first part of every receipt number. */
  position: z.number(),
  /** The day the two balances are for. */
  balanceOn: z.string(),
  /** Full balance; null while it is not known. */
  balanceCents: cents.nullable(),
  /** The person's part of it. */
  shareCents: cents.nullable(),
});
export type Account = z.infer<typeof account>;
export const accountList = z.array(account);
export const accountQuery = z.object({ on: day.optional() });
export const accountParams = z.object({ id: z.uuid(), accountId: z.uuid() });
export const balanceCheckQuery = z.object({ periodId: z.uuid().optional(), on: day.optional() });
