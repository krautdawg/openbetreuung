import { z } from 'zod';
import { flag } from './common.ts';

export const deletionCheck = z.object({
  /** Exactly what has to be typed. */
  personName: z.string(),
  /** Why it cannot go yet; empty: it can. */
  blockers: z.array(z.string()),
  counts: z.object({ accounts: z.number(), entries: z.number(), receipts: z.number(), statements: z.number(), assets: z.number(), contacts: z.number(), papers: z.number(), files: z.number() }),
  /** The newest export that can still be downloaded. */
  lastExport: z.object({ fileId: z.uuid(), createdAt: z.string(), expiresAt: z.string(), sizeBytes: z.number() }).nullable(),
  deleteAfter: z.string().nullable(),
});
export type DeletionCheck = z.infer<typeof deletionCheck>;
export const deleteInput = z.object({ confirmName: z.string().trim().min(1).max(250) });
export const exportParams = z.object({ id: z.uuid(), fileId: z.uuid() });
/** `check=true` answers `{ ready: true }` instead of the file: rights and second factor are fine, and the download may start. */
export const exportQuery = z.object({ check: flag });
