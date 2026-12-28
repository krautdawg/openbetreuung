import { z } from 'zod';

/** Values and small schemas every part of the guardianship uses. The lists mirror the checks in migrations 1000 to 1003. */
export const GUARDIANSHIP_STATUS = ['setup', 'active', 'ended', 'closed'] as const;
export const LANDS = ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'] as const;
export const RELATIONSHIPS = ['parent', 'child', 'grandparent', 'grandchild', 'sibling', 'spouse', 'registered_partner', 'other_family', 'personal_bond', 'none'] as const;
export const BALANCE_SCOPES = ['all_assets', 'money_only'] as const;
export const ALLOWANCE_MODES = ['undecided', 'flat', 'itemised', 'waived'] as const;
export const ALLOWANCE_PAYERS = ['unknown', 'person', 'state'] as const;
export const END_REASONS = ['death', 'lifted', 'guardian_change'] as const;
export const ASSET_KINDS = ['securities', 'life_insurance', 'coop_share', 'deposit', 'funeral_provision', 'claim', 'real_estate', 'business', 'household', 'valuables', 'vehicle', 'equipment', 'estate_share', 'inheritance_claim', 'foreign', 'other', 'secured_debt', 'other_debt'] as const;
export const DEBT_KINDS = ['secured_debt', 'other_debt'] as const satisfies readonly AssetKind[];
export const CONTACT_KINDS = ['visit', 'outing', 'phone', 'video', 'letter', 'other'] as const;
export const ACCOUNT_KINDS = ['current', 'savings', 'fixed_deposit', 'cash', 'care_home', 'other'] as const;
export const STATEMENT_SOURCES = ['statement', 'import', 'typed', 'count'] as const;
export const ENTRY_STATUS = ['proposed', 'confirmed', 'voided'] as const;
export const RECEIPT_MODES = ['open', 'statement', 'none'] as const;
export const PERIOD_SET_BY = ['court', 'suggestion', 'end'] as const;
export const FILING_KINDS = ['inventory', 'initial_report', 'annual_report', 'account', 'overview', 'final_report', 'final_account', 'end_notice'] as const;
/** The papers that close a period; the triggers of migration 1003 derive the lock from them. */
export const MONEY_FILINGS = ['account', 'overview', 'final_account'] as const satisfies readonly FilingKind[];
export const FILING_STATUS = ['draft', 'final', 'submitted'] as const;
export const SUBMITTED_VIA = ['post', 'in_person', 'fax', 'portal', 'other'] as const;

export type GuardianshipStatus = (typeof GUARDIANSHIP_STATUS)[number];
export type Land = (typeof LANDS)[number];
export type Relationship = (typeof RELATIONSHIPS)[number];
export type BalanceScope = (typeof BALANCE_SCOPES)[number];
export type AllowanceMode = (typeof ALLOWANCE_MODES)[number];
export type AllowancePayer = (typeof ALLOWANCE_PAYERS)[number];
export type EndReason = (typeof END_REASONS)[number];
export type AssetKind = (typeof ASSET_KINDS)[number];
export type ContactKind = (typeof CONTACT_KINDS)[number];
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
export type StatementSource = (typeof STATEMENT_SOURCES)[number];
export type EntryStatus = (typeof ENTRY_STATUS)[number];
export type ReceiptMode = (typeof RECEIPT_MODES)[number];
export type PeriodSetBy = (typeof PERIOD_SET_BY)[number];
export type FilingKind = (typeof FILING_KINDS)[number];
export type FilingStatus = (typeof FILING_STATUS)[number];
export type SubmittedVia = (typeof SUBMITTED_VIA)[number];

/** A legally relevant calendar day, "2026-10-31". */
export const day = z.iso.date('Bitte ein Datum im Format JJJJ-MM-TT angeben.');
/** Money in whole cents. ±10 billion euros keeps every sum inside a safe integer. */
export const cents = z.number().int('Bitte einen Betrag in ganzen Cent angeben.').min(-1_000_000_000_000).max(1_000_000_000_000);
/** Optional text: trimmed, and an empty field is "nothing entered". A codec, not a transform: answers use the same fields. */
export const text = (max: number) => z.codec(z.string().trim().max(max).nullable(), z.string().nullable(), { decode: (v) => v || null, encode: (v) => v });
/** The person's share in a joint account or asset. Not enforced across both numbers here; the database refuses more than the whole. */
export const share = { shareNum: z.number().int().min(1).max(32_767), shareDen: z.number().int().min(1).max(32_767) };
export const idList = z.object({ ids: z.array(z.uuid()).min(1).max(500) });
export const confirmed = z.object({ confirmed: z.number().int() });

export const gParams = z.object({ id: z.uuid() });

/**
 * The person's share of an amount, rounded half up in whole cents: floor((2·c·num + den) / (2·den)). BigInt cuts toward
 * zero, so a negative remainder takes one off.
 */
export function shareOf(c: number, num: number, den: number): number {
  if (num === den) return c;
  const n = 2n * BigInt(c) * BigInt(num) + BigInt(den);
  const d = 2n * BigInt(den);
  const q = n / d;
  return Number(n % d < 0n ? q - 1n : q);
}

/** The sums a paper prints, in the scope the account uses. Every snapshot of an inventory and of a money paper holds them as `totals`; the chain of papers compares them. */
export const paperTotals = z.object({
  /** null: the paper prints no opening (inventory, overview). */
  openingCents: cents.nullable(),
  closingCents: cents,
});
export type PaperTotals = z.infer<typeof paperTotals>;

/** Query of a list between two days. */
export const rangeQuery = z.object({ from: day.optional(), to: day.optional() });
/** "true" in a query string; anything else is refused. */
export const flag = z.enum(['true', 'false']).transform((v) => v === 'true').optional();
