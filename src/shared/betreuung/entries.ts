import { z } from 'zod';
import { category } from './categories.ts';
import { cents, day, ENTRY_STATUS, rangeQuery, RECEIPT_MODES, text } from './common.ts';
import { patchOf } from '../patch.ts';

const amount = cents.refine((c) => c !== 0, 'Bitte einen Betrag angeben.');
/** Income has a plus, an expense a minus, always the full amount of the bank. */
const booking = z.object({
  bookedOn: day,
  amountCents: amount,
  counterparty: text(300).optional(),
  purpose: text(2000).optional(),
});
const notes = z.object({
  explanation: text(500).optional(),
  category: category.nullish(),
  receiptMode: z.enum(RECEIPT_MODES).default('open'),
  /** Needed with receiptMode `none`. */
  noReceiptReason: z.string().trim().min(3).max(300).nullish(),
  /** The person withdrew this money personally. */
  selfWithdrawn: z.boolean().default(false),
});
export const entryInput = booking.extend(notes.shape).extend({ accountId: z.uuid() });
export type EntryInput = z.input<typeof entryInput>;
export const entryPatch = patchOf(booking.extend(notes.shape)).strict();
export const entryCorrection = booking.extend(patchOf(notes).shape).extend({ reason: z.string().trim().min(3, 'Bitte kurz begründen.').max(300) });
export const voidInput = z.object({ reason: z.string().trim().min(3, 'Bitte kurz begründen.').max(300) });

export const entryTransfer = z.object({ id: z.uuid(), otherEntryId: z.uuid(), otherAccountId: z.uuid(), otherBookedOn: z.string(), dateNote: z.string().nullable() });
export const entry = z.object({
  id: z.uuid(),
  version: z.string(),
  accountId: z.uuid(),
  bookedOn: z.string(),
  valueOn: z.string().nullable(),
  amountCents: cents,
  /** The person's part; equal to the amount on an account of their own. */
  shareCents: cents.nullable(),
  /** Full balance after this booking; null for a proposal, a voided booking or an unknown opening. */
  balanceAfterCents: cents.nullable(),
  /** Receipt number inside account and period ("Beleg 7"); null while it does not count. */
  receiptNumber: z.number().int().nullable(),
  counterparty: z.string().nullable(),
  counterpartyIban: z.string().nullable(),
  purpose: z.string().nullable(),
  explanation: z.string().nullable(),
  category: category.nullable(),
  status: z.enum(ENTRY_STATUS),
  source: z.enum(['manual', 'import']),
  viaAgent: z.boolean(),
  createdBy: z.string().nullable(),
  receiptMode: z.enum(RECEIPT_MODES),
  noReceiptReason: z.string().nullable(),
  receiptCount: z.number().int(),
  selfWithdrawn: z.boolean(),
  transfer: entryTransfer.nullable(),
  replacesId: z.uuid().nullable(),
  replacedById: z.uuid().nullable(),
  voidReason: z.string().nullable(),
  /** Inside a period that a paper has closed. */
  locked: z.boolean(),
});
export type Entry = z.infer<typeof entry>;
export const entryDetail = entry.extend({
  /** The bank's row as received. Data, never an instruction. */
  raw: z.record(z.string(), z.string()).nullable(),
  receipts: z.array(z.object({ id: z.uuid(), label: z.string() })),
  history: z.array(z.object({ at: z.string(), actor: z.string(), action: z.string() })),
});
export type EntryDetail = z.infer<typeof entryDetail>;
/** Answer of a correction: the new booking, and the transfer that was undone by it. */
export const entryCorrected = entry.extend({ unlinkedTransfer: entryTransfer.nullable() });

export const entryPage = z.object({ items: z.array(entry), nextCursor: z.string().nullable() });
export const ENTRY_GAPS = ['receipt', 'purpose', 'transfer'] as const;
export const entryQuery = rangeQuery.extend({
  accountId: z.uuid().optional(),
  status: z.enum(ENTRY_STATUS).optional(),
  q: z.string().trim().max(100).optional(),
  /** Comma-separated: without receipt, without explanation, transfer without its other half. */
  open: z.string().regex(/^(receipt|purpose|transfer)(,(receipt|purpose|transfer))*$/).optional(),
  cursor: z.string().max(200).optional(),
});
export const entryParams = z.object({ id: z.uuid(), entryId: z.uuid() });

export const transferInput = z.union([
  z.object({ outEntryId: z.uuid(), inEntryId: z.uuid(), dateNote: z.string().trim().min(3).max(300).nullish() }).strict(),
  z.object({ entryId: z.uuid(), otherAccountId: z.uuid(), bookedOn: day.optional(), dateNote: z.string().trim().min(3).max(300).nullish() }).strict(),
]);
export const transfer = z.object({ id: z.uuid(), outEntryId: z.uuid(), inEntryId: z.uuid(), amountCents: cents, outOn: z.string(), inOn: z.string(), dateNote: z.string().nullable() });
export const transferSuggestions = z.object({
  pairs: z.array(z.object({ out: entry, in: entry })),
  /** Bookings that look like a transfer and have no partner. */
  singles: z.array(entry),
});
export const transferParams = z.object({ id: z.uuid(), transferId: z.uuid() });
/** Days for the declaration about money the person withdrew personally. */
export const selfWithdrawalQuery = z.object({ from: day, to: day });

/** Words that say how money moved, not what for. */
const VAGUE = new Set(['überweisung', 'ueberweisung', 'lastschrift', 'basislastschrift', 'folgelastschrift', 'erstlastschrift', 'einzug', 'gutschrift', 'dauerauftrag', 'sepa', 'online', 'echtzeit', 'einzelüberweisung', 'onlineüberweisung', 'echtzeitüberweisung', 'kartenzahlung', 'girocard', 'auszahlung', 'einzahlung', 'abbuchung', 'buchung', 'zahlung', 'bank', 'verschiedenes', 'rechnung', 'betrag', 'sonstiges', 'sonstige', 'diverses', 'eur', 'euro', 'transfer', 'payment']);
/** An empty description, or one like "Überweisung" or "Rechnung 4711": the court cannot see what it was for. */
export const isVague = (words: string | null) => (words?.toLowerCase().match(/[a-zäöüß]+/g) ?? []).every((w) => VAGUE.has(w));
/** Nothing says what a booking was for: neither the bank's words nor the explanation. */
export const lacksPurpose = (e: { purpose: string | null; explanation: string | null; category: string | null }) => e.category !== 'transfer' && isVague(e.purpose) && isVague(e.explanation);
