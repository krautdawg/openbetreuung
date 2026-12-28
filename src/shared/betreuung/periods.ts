import { z } from 'zod';
import { day, PERIOD_SET_BY } from './common.ts';
import { sums } from './figures.ts';
import { patchOf } from '../patch.ts';

export const periodInput = z.object({ endsOn: day, setBy: z.enum(['court', 'suggestion']).default('court'), courtLetterOn: day.nullish() });
export type PeriodInput = z.input<typeof periodInput>;
export const periodPatch = patchOf(periodInput).strict();
export const period = z.object({
  id: z.uuid(),
  version: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  setBy: z.enum(PERIOD_SET_BY),
  courtLetterOn: z.string().nullable(),
  locked: z.boolean(),
  /** More than twelve months and not set by the court (§ 1865 Abs. 2 BGB). */
  tooLong: z.boolean(),
  sums,
});
export type Period = z.infer<typeof period>;
export const periodList = z.array(period);
/** Bookings that belong to another period now, none changed or deleted; and notes about deadlines that went along with the day. */
export const periodMoved = period.extend({ movedEntries: z.number().int(), movedMarks: z.number().int() });
export const periodParams = z.object({ id: z.uuid(), periodId: z.uuid() });
