import { z } from 'zod';
import { category } from './categories.ts';
import { ASSET_KINDS, cents, day, share, text } from './common.ts';
import { patchOf } from '../patch.ts';

export const assetValueInput = z.object({ valuedOn: day, valueCents: cents.min(0), basis: z.enum(['statement', 'estimate']), evidenceNote: text(300).optional() });
const fields = z.object({
  label: z.string().trim().min(2, 'Bitte eine Bezeichnung angeben.').max(200),
  details: text(2000).optional(),
  shareNum: share.shareNum.default(1),
  shareDen: share.shareDen.default(1),
  /** First day it belongs to the person; default: the first day of the books. */
  heldFrom: day.optional(),
  /** Known only later: counts from this day on. */
  foundOn: day.nullish(),
});
/** Asset or debt follows from the kind. */
export const assetInput = fields.extend({ kind: z.enum(ASSET_KINDS), value: assetValueInput });
export type AssetInput = z.input<typeof assetInput>;
export const assetPatch = patchOf(fields).extend({ heldUntil: day.nullable().optional() }).strict();

export const asset = z.object({
  id: z.uuid(),
  version: z.string(),
  side: z.enum(['asset', 'debt']),
  kind: z.enum(ASSET_KINDS),
  label: z.string(),
  details: z.string().nullable(),
  shareNum: z.number(),
  shareDen: z.number(),
  heldFrom: z.string(),
  foundOn: z.string().nullable(),
  heldUntil: z.string().nullable(),
  /** On the day asked for: the last value on or before it, and the person's part. Positive for debts too. */
  valueCents: cents.nullable(),
  shareCents: cents.nullable(),
  values: z.array(z.object({ id: z.uuid(), valuedOn: z.string(), valueCents: cents, basis: z.enum(['statement', 'estimate']), evidenceNote: z.string().nullable(), locked: z.boolean() })),
});
export type Asset = z.infer<typeof asset>;
export const onQuery = z.object({ on: day.optional() });
/** In the order of the inventory; the total subtracts debts and is null while a value is missing. */
/** `booksFrom`: the day of the opening list, on which the first value of everything already there is due. */
export const assetList = z.object({ on: z.string(), booksFrom: z.string().nullable(), items: z.array(asset), totalCents: cents.nullable() });
export type AssetList = z.infer<typeof assetList>;
export const assetParams = z.object({ id: z.uuid(), assetId: z.uuid() });
export const assetValueParams = assetParams.extend({ valueId: z.uuid() });

export const INTERVALS = [1, 2, 3, 6, 12] as const;
export const regularItemInput = z.object({
  direction: z.enum(['income', 'expense']),
  category,
  label: z.string().trim().min(2, 'Bitte eine Bezeichnung angeben.').max(200),
  counterparty: text(200).optional(),
  amountCents: cents.positive('Bitte einen Betrag angeben.'),
  intervalMonths: z.union(INTERVALS.map((n) => z.literal(n))),
  validFrom: day,
  validUntil: day.nullish(),
});
export type RegularItemInput = z.input<typeof regularItemInput>;
export const regularItemPatch = patchOf(regularItemInput).strict();
export const regularItem = z.object({
  id: z.uuid(),
  version: z.string(),
  direction: z.enum(['income', 'expense']),
  category,
  label: z.string(),
  counterparty: z.string().nullable(),
  amountCents: cents,
  intervalMonths: z.number(),
  validFrom: z.string(),
  validUntil: z.string().nullable(),
  monthlyCents: cents,
});
export type RegularItem = z.infer<typeof regularItem>;
export const regularItemList = z.object({ on: z.string(), items: z.array(regularItem), monthlyIncomeCents: cents, monthlyExpensesCents: cents });
export type RegularItemList = z.infer<typeof regularItemList>;
export const itemParams = z.object({ id: z.uuid(), itemId: z.uuid() });
