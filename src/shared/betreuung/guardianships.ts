import { z } from 'zod';
import { ALLOWANCE_MODES, ALLOWANCE_PAYERS, BALANCE_SCOPES, cents, day, END_REASONS, GUARDIANSHIP_STATUS, LANDS, RELATIONSHIPS, text } from './common.ts';
import { accountCheck, figures } from './figures.ts';
import { duty } from './duties.ts';
import { owedPaper } from './owed.ts';
import { patchOf } from '../patch.ts';

/** The person cared for: stored in `person`, edited here. */
export const wardInput = z.object({
  firstName: z.string().trim().min(1, 'Bitte den Vornamen angeben.').max(100),
  lastName: z.string().trim().min(1, 'Bitte den Nachnamen angeben.').max(100),
  birthDate: day.nullable(),
  street: text(200),
  postalCode: text(20),
  city: text(100),
});

/** Every answer of the setup and every field of "Angaben"; each one may come alone and later. */
export const guardianshipFields = z.object({
  courtName: z.string().trim().min(2).max(120).nullable(),
  courtStreet: text(200),
  courtPostalCode: text(20),
  courtCity: text(100),
  fileNumber: z.string().trim().min(1).max(60).nullable(),
  land: z.enum(LANDS).nullable(),
  orderedOn: day.nullable(),
  effectiveOn: day.nullable(),
  booksFrom: day.nullable(),
  reviewOn: day.nullable(),
  includesAssets: z.boolean().nullable(),
  taskAreas: z.array(z.string().trim().min(2).max(120)).max(30),
  consentReservation: text(500),
  relationship: z.enum(RELATIONSHIPS).nullable(),
  courtExemptOn: day.nullable(),
  exemptionLiftedOn: day.nullable(),
  initialReportRequestedOn: day.nullable(),
  overviewIntervalYears: z.number().int().min(1).max(5),
  receiptsWaivedOn: day.nullable(),
  balanceScope: z.enum(BALANCE_SCOPES),
  pocketMoneyCents: cents.positive().nullable(),
  pocketMoneyAgreedOn: day.nullable(),
  allowanceMode: z.enum(ALLOWANCE_MODES),
  allowancePayer: z.enum(ALLOWANCE_PAYERS),
  allowanceFirstClaimedOn: day.nullable(),
  guardianName: z.string().trim().min(2).max(160).nullable(),
  guardianStreet: text(200),
  guardianPostalCode: text(20),
  guardianCity: text(100),
  guardianPhone: text(50),
  guardianEmail: z.email('Bitte eine gültige E-Mail-Adresse angeben.').max(254).nullable(),
  informedOn: day.nullable(),
  informedNotReason: z.string().trim().min(3).max(500).nullable(),
  certificateReturnedOn: day.nullable(),
  deleteAfter: day.nullable(),
});

export const guardianshipPatch = patchOf(guardianshipFields).extend({
  person: patchOf(wardInput).strict().optional(),
  /** Setup: the question about other letters of the court is answered, also with "nothing". */
  courtOrdersAnswered: z.literal(true).optional(),
}).strict();
export type GuardianshipPatch = z.input<typeof guardianshipPatch>;
/** Only the names are needed to start; everything else is asked step by step. */
export const guardianshipCreate = guardianshipPatch.extend({ person: patchOf(wardInput).extend({ firstName: wardInput.shape.firstName, lastName: wardInput.shape.lastName }).strict() });
export type GuardianshipCreate = z.input<typeof guardianshipCreate>;

export const SETUP_STEPS = ['person', 'relationship', 'assets', 'court_orders', 'court', 'result', 'accounts'] as const;

export const guardianship = guardianshipFields.extend({
  id: z.uuid(),
  version: z.string(),
  status: z.enum(GUARDIANSHIP_STATUS),
  /** `birthDate` is left out for roles without this field. */
  person: z.object({ id: z.uuid(), firstName: z.string().nullable(), lastName: z.string().nullable(), birthDate: z.string().nullable().optional(), street: z.string().nullable(), postalCode: z.string().nullable(), city: z.string().nullable() }),
  owed: z.array(owedPaper),
  /** Exempt from the yearly account today (§ 1859 BGB). */
  exempt: z.boolean(),
  setupSteps: z.array(z.object({ key: z.enum(SETUP_STEPS), done: z.boolean() })),
  lockedThrough: z.string().nullable(),
  correctingFrom: z.string().nullable(),
  correctingTo: z.string().nullable(),
  inventoryLocked: z.boolean(),
  endReason: z.enum(END_REASONS).nullable(),
  endOn: z.string().nullable(),
  endKnownOn: z.string().nullable(),
  createdAt: z.string(),
});
export type Guardianship = z.infer<typeof guardianship>;

export const guardianshipListItem = z.object({
  id: z.uuid(),
  personName: z.string(),
  fileNumber: z.string().nullable(),
  status: z.enum(GUARDIANSHIP_STATUS),
  nextDuty: duty.nullable(),
  /** Worst state of the accounts in the running period; null without the right to the ledger, before the setup is finished or without an account. */
  balanceState: accountCheck.shape.state.nullable(),
});
export type GuardianshipListItem = z.infer<typeof guardianshipListItem>;
export const guardianshipList = z.array(guardianshipListItem);

export const guardianshipOverview = z.object({
  id: z.uuid(),
  personName: z.string(),
  status: z.enum(GUARDIANSHIP_STATUS),
  /** The period to work on: the oldest one that is over and not handed in, else the running one up to today. null before the setup is finished or without the right to the ledger. */
  figures: figures.nullable(),
  /** Inside a running period each account is compared on the last day with a balance of the bank (`day`). */
  checks: z.array(accountCheck).nullable(),
  /** Calculated balance at each month end and on the last day of the period, for accounts with bookings. */
  months: z.array(z.object({ accountId: z.uuid(), day: z.string(), state: accountCheck.shape.state, computedCents: z.number().nullable() })).nullable(),
  /** The cut-off the period ends on; later than `figures.range.to` while it runs. */
  periodEndsOn: z.string().nullable(),
  duties: z.array(duty),
  papers: z.array(z.object({ filingId: z.uuid().nullable(), kind: owedPaper.shape.kind, coversTo: z.string(), status: z.enum(['open', 'draft', 'final', 'submitted']) })).nullable(),
  /** What waits, null without the right to the module. */
  waiting: z.object({ proposedEntries: z.number().nullable(), proposedContacts: z.number().nullable(), withoutReceipt: z.number().nullable(), withoutPurpose: z.number().nullable() }),
});
export type GuardianshipOverview = z.infer<typeof guardianshipOverview>;

export const endInput = z.object({ reason: z.enum(END_REASONS), endOn: day, knownOn: day.nullish() });
export const closeInput = z.object({ certificateReturnedOn: day.nullish(), deleteAfter: day.nullish() });
export const reopenInput = z.object({ reason: z.string().trim().min(3).max(500) });
