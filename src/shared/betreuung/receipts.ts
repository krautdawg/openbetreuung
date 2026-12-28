import { z } from 'zod';
import { cents, day, flag, rangeQuery } from './common.ts';

export const receipt = z.object({
  id: z.uuid(),
  version: z.string(),
  label: z.string(),
  datedOn: z.string().nullable(),
  amountCents: cents.nullable(),
  /** One contract or notice for many bookings. */
  wholeYear: z.boolean(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  entries: z.array(z.object({ id: z.uuid(), accountId: z.uuid(), bookedOn: z.string(), amountCents: cents, purpose: z.string().nullable() })),
  /** Linked to a booking in a closed period. */
  locked: z.boolean(),
  createdAt: z.string(),
});
export type Receipt = z.infer<typeof receipt>;
export const receiptList = z.array(receipt);
export const receiptQuery = rangeQuery.extend({ unlinked: flag });
/** Raw bytes in the body (PDF, JPEG, PNG, WebP), the name in X-File-Name. */
export const receiptUploadQuery = z.object({ entryId: z.uuid().optional() });
export const receiptPatch = z.object({ label: z.string().trim().min(1).max(200), datedOn: day.nullable(), amountCents: cents.positive().nullable(), wholeYear: z.boolean() }).partial().strict();
export const entryReceiptsInput = z.object({ receiptIds: z.array(z.uuid()).max(50) });
export const receiptParams = z.object({ id: z.uuid(), receiptId: z.uuid() });
/** Shown in the page instead of downloaded. */
export const fileQuery = z.object({ inline: flag });
