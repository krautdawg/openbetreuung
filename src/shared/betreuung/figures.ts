import { z } from 'zod';
import { ACCOUNT_KINDS, ASSET_KINDS, cents, STATEMENT_SOURCES } from './common.ts';

/** What src/server/betreuung/balance.ts computes, as the API sends it. closing = opening + income − expenses + added + revalued + removed. */
export const range = z.object({ from: z.string(), to: z.string() });
export type Range = z.infer<typeof range>;

export const sums = z.object({
  openingCents: cents.nullable(),
  /** Neu hinzugekommen: first held or found inside the range. */
  addedCents: cents.nullable(),
  incomeCents: cents.nullable(),
  /** Positive. */
  expensesCents: cents.nullable(),
  /** Wertänderung ohne Buchung. */
  revaluedCents: cents.nullable(),
  /** Weggefallen: what was there when it went, with a minus. */
  removedCents: cents.nullable(),
  closingCents: cents.nullable(),
});
export type Sums = z.infer<typeof sums>;

export const itemFigures = z.object({
  id: z.uuid(),
  label: z.string(),
  kind: z.enum([...ACCOUNT_KINDS, ...ASSET_KINDS]),
  shareNum: z.number(),
  shareDen: z.number(),
  /** false: listed, but outside every sum (managed by the person alone, or assets when the court counts money only). */
  counted: z.boolean(),
  /** Full amounts. A debt is negative. */
  full: sums,
  /** The person's part; the sums use these. */
  share: sums,
});
export type ItemFigures = z.infer<typeof itemFigures>;

export const figures = z.object({
  range,
  accounts: z.array(itemFigures),
  assets: z.array(itemFigures),
  totals: sums,
  /** Contained in income and expenses: transfers between own accounts, the person's part. */
  ownTransfers: z.object({ incomeCents: cents.nullable(), expensesCents: cents.nullable() }),
  /** What transfers between accounts with different shares changed in the person's part (contained in the totals, shown on its own line). */
  transferShareDifferenceCents: cents.nullable(),
  /** Transfers with one half in this range and the other outside. */
  inTransit: z.array(z.object({ transferId: z.uuid(), amountCents: cents, outOn: z.string(), inOn: z.string() })),
});
export type Figures = z.infer<typeof figures>;

/** match = computed and declared agree; declared = no ledger, but the balance is there (one stroke, never two). */
export const CHECK_STATES = ['match', 'differs', 'missing', 'declared'] as const;
export type CheckState = (typeof CHECK_STATES)[number];

export const declaredBalance = z.object({ cents, source: z.enum(STATEMENT_SOURCES), statementId: z.uuid() });
export type Declared = z.infer<typeof declaredBalance>;

export const accountCheck = z.object({
  accountId: z.uuid(),
  /** The day compared: the end of the range, or the day the account was closed. */
  day: z.string(),
  state: z.enum(CHECK_STATES),
  computedCents: cents.nullable(),
  declaredCents: cents.nullable(),
  /** declared − computed: positive when the bank has more than the bookings say. */
  differenceCents: cents.nullable(),
  /** Every balance declared for this day, the one that counts first; more than one amount makes the state `differs`. */
  declared: z.array(declaredBalance),
  /** Nearest other day with a declared balance, when this day has none. */
  otherDay: z.string().nullable(),
  /** The ledger starts after the first day of the account and the balance of the day before is missing. */
  openingMissing: z.boolean(),
  /** State at each month end inside the range, for accounts with a ledger. */
  months: z.array(z.object({ day: z.string(), state: z.enum(CHECK_STATES) })),
});
export type AccountCheck = z.infer<typeof accountCheck>;

export const CAUSE_KEYS = ['duplicate', 'pending_skipped', 'wrong_sign', 'transfer_half', 'import_gap', 'proposals', 'swapped_digits', 'opening_gap'] as const;
/** A likely reason for a difference and where to settle it. The web app writes the sentence from the key. */
export const cause = z.object({
  key: z.enum(CAUSE_KEYS),
  amountCents: cents.nullable(),
  /** Bookings it is about: shown and linked. */
  entryIds: z.array(z.uuid()),
  importId: z.uuid().nullable(),
  /** The days it is about, for example the gap between two imports. */
  from: z.string().nullable(),
  to: z.string().nullable(),
});
export type Cause = z.infer<typeof cause>;

export const balanceCheck = z.object({ range, accounts: z.array(accountCheck.extend({ causes: z.array(cause) })) });
export type BalanceCheck = z.infer<typeof balanceCheck>;

/** Days of a period no bank statement covers, per account. */
export const accountCoverage = z.object({ accountId: z.uuid(), complete: z.boolean(), missing: z.array(range) });
export type AccountCoverage = z.infer<typeof accountCoverage>;
