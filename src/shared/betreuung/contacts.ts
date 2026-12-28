import { z } from 'zod';
import { CONTACT_KINDS, day, rangeQuery, text } from './common.ts';
import { patchOf } from '../patch.ts';

export const contactInput = z.object({
  happenedOn: day,
  kind: z.enum(CONTACT_KINDS),
  place: text(120).optional(),
  minutes: z.number().int().min(1).max(1440).nullish(),
  note: text(4000).optional(),
});
export type ContactInput = z.input<typeof contactInput>;
export const contactPatch = patchOf(contactInput).strict();
export const contact = z.object({
  id: z.uuid(),
  version: z.string(),
  happenedOn: z.string(),
  kind: z.enum(CONTACT_KINDS),
  place: z.string().nullable(),
  minutes: z.number().nullable(),
  note: z.string().nullable(),
  status: z.enum(['proposed', 'confirmed']),
  viaAgent: z.boolean(),
  /** Who entered it; the name of the agent's user for a proposal. */
  createdBy: z.string().nullable(),
  createdAt: z.string(),
});
export type Contact = z.infer<typeof contact>;
export const contactList = z.array(contact);
export const contactQuery = rangeQuery.extend({ status: z.enum(['proposed', 'confirmed']).optional() });
export const contactParams = z.object({ id: z.uuid(), contactId: z.uuid() });
