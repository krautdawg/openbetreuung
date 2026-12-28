import { z } from 'zod';
import { ACCOUNT_KINDS, ASSET_KINDS, cents, day, FILING_KINDS, FILING_STATUS, SUBMITTED_VIA, type FilingKind } from './common.ts';
import { CHECK_STATES, figures } from './figures.ts';
import { ASSET_KIND_LABEL } from './labels.ts';

export const CHECK_KEYS = [
  // blockers
  'balance-differs', 'balance-missing', 'ledger-missing', 'proposed-entries', 'previous-open', 'opening-differs', 'inventory-open', 'period-running', 'answers-missing', 'not-discussed', 'group-unanswered', 'value-missing', 'self-managed-proof',
  // warnings
  'coverage-gap', 'vague-purpose', 'no-receipt', 'transfer-dates', 'transfer-unlinked', 'self-withdrawal', 'pocket-money', 'no-contacts', 'duplicates', 'in-transit', 'closed-with-money', 'period-too-long', 'regular-missing', 'agent-text',
] as const;
export const paperCheck = z.object({
  key: z.enum(CHECK_KEYS),
  severity: z.enum(['blocker', 'warning']),
  accountId: z.uuid().optional(),
  entryIds: z.array(z.uuid()).optional(),
  amountCents: cents.optional(),
  day: z.string().optional(),
  /** What is missing: section keys of a report, group keys of the inventory, labels of assets, missing days; for `opening-differs` the two balances in cents, for `agent-text` the fields. */
  items: z.array(z.string()).optional(),
  /** German, for agents and problem documents; the app writes its own sentence from the key. */
  text: z.string(),
});
export type PaperCheck = z.infer<typeof paperCheck>;

// ---- What the person writes ------------------------------------------------------------------------------------------

/** Groups of the Vermögensverzeichnis and the Vermögensübersicht: accounts, cash, every kind of asset and debt, regular items. */
export const GROUPS = ['bank', 'cash', ...ASSET_KINDS, 'income', 'expenses'] as const;
export type GroupKey = (typeof GROUPS)[number];
export const GROUP_LABEL: { de: Record<GroupKey, string>; en: Record<GroupKey, string> } = {
  de: { bank: 'Konten und Sparguthaben', cash: 'Bargeld', ...ASSET_KIND_LABEL.de, income: 'Regelmäßige Einnahmen', expenses: 'Regelmäßige Ausgaben' },
  en: { bank: 'Accounts and savings', cash: 'Cash', ...ASSET_KIND_LABEL.en, income: 'Regular income', expenses: 'Regular expenses' },
};

/** Fixed headings of the reports (§§ 1863, 1873 BGB) and the points courts often ask for beyond them. */
export const SECTION_LABEL = {
  de: {
    situation: 'Persönliche Situation', goals: 'Ziele der Betreuung und Maßnahmen, schon getan und geplant', wishes: 'Wünsche der betreuten Person',
    contacts: 'Persönliche Kontakte: Art, Umfang und Anlass', impression: 'Persönlicher Eindruck', againstWill: 'Maßnahmen gegen den Willen der betreuten Person',
    need: 'Warum die Betreuung weiter nötig ist oder nicht', consentNeed: 'Warum der Einwilligungsvorbehalt weiter nötig ist oder nicht', view: 'Sicht der betreuten Person',
    changes: 'Änderungen seit dem letzten Jahresbericht', handover: 'Herausgabe von Vermögen und Unterlagen',
    firstContact: 'Erster persönlicher Kontakt', relatives: 'Angehörige und nahestehende Menschen', ownResources: 'Eigene Fähigkeiten und Hilfe im Umfeld',
    care: 'Wohnen und Versorgung', health: 'Ärztliche Behandlung, Gesundheit und Veränderungen', communication: 'Verständigung und Orientierung', restraint: 'Freiheitsentziehende Maßnahmen',
    lastContact: 'Rhythmus der Kontakte und letzter Kontakt', supervision: 'Aufsicht und Taschengeld', approvals: 'Geschäfte mit Genehmigung des Gerichts', finances: 'Einnahmen, Ausgaben und Bestand in Kürze', acquired: 'Neu erworbenes oder geerbtes Vermögen',
    business: 'Dringende Geschäfte nach dem Ende', heirs: 'Mögliche Erben', certificate: 'Rückgabe des Betreuerausweises',
  },
  en: {
    situation: 'Personal situation', goals: 'Aims of the guardianship and measures, done and planned', wishes: "The person's wishes",
    contacts: 'Personal contacts: kind, extent and occasion', impression: 'Personal impression', againstWill: "Measures against the person's will",
    need: 'Why the guardianship is still needed or not', consentNeed: 'Why the reservation of consent is still needed or not', view: "The person's own view",
    changes: 'Changes since the last yearly report', handover: 'Handing over assets and documents',
    firstContact: 'First personal contact', relatives: 'Relatives and people close to them', ownResources: 'Own abilities and help around them',
    care: 'Housing and care', health: 'Medical treatment, health and changes', communication: 'Communication and orientation', restraint: 'Measures that restrict freedom',
    lastContact: 'Rhythm of contacts and the last one', supervision: 'Supervision and pocket money', approvals: "Acts with the court's approval", finances: 'Income, expenses and balance in short', acquired: 'Assets newly acquired or inherited',
    business: 'Urgent matters after the end', heirs: 'Possible heirs', certificate: 'Return of the guardian certificate',
  },
} as const;
export type SectionKey = keyof (typeof SECTION_LABEL)['de'];
/** `handover` is answered by three fields of its own. */
type TextSection = Exclude<SectionKey, 'handover'>;

const COMMON: SectionKey[] = ['care', 'health', 'communication', 'restraint', 'lastContact', 'supervision', 'approvals'];
const REPORTS = {
  initial_report: { required: ['situation', 'goals', 'wishes'], offered: ['firstContact', 'relatives', 'ownResources', ...COMMON] },
  annual_report: { required: ['contacts', 'impression', 'goals', 'againstWill', 'need', 'consentNeed', 'view'], offered: COMMON },
  final_report: { required: ['contacts', 'impression', 'goals', 'againstWill', 'view', 'changes', 'handover'], offered: COMMON },
  end_notice: { required: ['handover'], offered: ['business', 'heirs', 'certificate'] },
} satisfies Partial<Record<FilingKind, { required: SectionKey[]; offered: SectionKey[] }>>;
export type ReportKind = keyof typeof REPORTS;
export const isReport = (kind: FilingKind): kind is ReportKind => kind in REPORTS;

/** Headings of a report for this guardianship: the consent reservation only where there is one, money only with asset administration. */
export function sectionsOf(kind: ReportKind, facts: { consentReservation: boolean; includesAssets: boolean }): { required: SectionKey[]; offered: SectionKey[] } {
  const { required, offered } = REPORTS[kind] as { required: SectionKey[]; offered: SectionKey[] };
  return {
    required: required.filter((k) => k !== 'consentNeed' || facts.consentReservation),
    offered: kind !== 'end_notice' && facts.includesAssets ? [...offered, 'finances', 'acquired'] : offered,
  };
}

export const OUTLOOKS = ['continue', 'lift', 'restrict', 'extend'] as const;
/** The two reasons of § 1863 (3) S. 2 BGB. */
export const NOT_DISCUSSED = ['harm', 'unable'] as const;
export const RESIDENCES = ['own_home', 'open_ward', 'closed_ward'] as const;
export const ORIGINS = ['acquired', 'inherited', 'found'] as const;
/** claim: apply for it; keep: take it from the assets; state: the state pays; waive: do without. */
export const ALLOWANCE_CHOICES = ['claim', 'keep', 'state', 'waive'] as const;

const long = z.string().trim().max(20_000);
const sections = Object.fromEntries((Object.keys(SECTION_LABEL.de) as SectionKey[]).filter((k) => k !== 'handover').map((k) => [k, long])) as Record<TextSection, typeof long>;
const shape = {
  ...sections,
  outlook: z.enum(OUTLOOKS),
  discussedOn: day,
  notDiscussed: z.enum(NOT_DISCUSSED),
  residence: z.enum(RESIDENCES),
  /** To whom, with address. */
  handoverTo: long,
  handoverOn: day,
  /** Why not yet. */
  handoverOpen: long,
  allowance: z.enum(ALLOWANCE_CHOICES),
  /** Account for the allowance, for this paper only. */
  allowanceAccount: z.string().trim().max(200),
  /** Groups of the inventory with nothing in them: "nicht vorhanden". */
  none: z.array(z.enum(GROUPS)).max(GROUPS.length),
  origin: z.enum(ORIGINS),
  /** Per account the person manages alone: their declaration, or the guardian's own assurance (§ 1865 (3) S. 4 and 5 BGB), with its day. */
  selfManaged: z.record(z.uuid(), z.strictObject({ proof: z.enum(['person', 'guardian']), on: day })),
  /** The person has signed for money they withdrew themselves. */
  withdrawalsDeclared: z.boolean(),
  remarks: long,
};
/** The person's answers and texts, all kinds in one. A person's PATCH replaces them as a whole, an agent's only the fields it sends; `contentFor` says which belong to a paper. */
export const filingContent = z.strictObject(shape).partial();
export type FilingContent = z.infer<typeof filingContent>;
/** Stored content on the way out: what is not known any more is left out. */
export const storedContent = z.object(shape).partial();

/** The schema of one kind of paper. */
export function contentFor(kind: FilingKind) {
  const facts = { consentReservation: true, includesAssets: true };
  const keys: (keyof FilingContent)[] = kind === 'inventory' ? ['none', 'origin', 'remarks']
    : kind === 'overview' ? ['remarks']
    : !isReport(kind) ? ['selfManaged', 'withdrawalsDeclared', 'remarks']
    : [...Object.values(sectionsOf(kind, facts)).flat().flatMap((k): (keyof FilingContent)[] => (k === 'handover' ? ['handoverTo', 'handoverOn', 'handoverOpen'] : [k])),
      'allowance', 'allowanceAccount', ...(kind === 'annual_report' ? ['outlook', 'discussedOn', 'notDiscussed'] as const : []), ...(kind === 'end_notice' ? [] : ['residence'] as const)];
  return z.strictObject(Object.fromEntries(keys.map((k) => [k, shape[k]]))).partial();
}

/** Required headings nobody has answered yet. */
export function missingSections(kind: ReportKind, c: FilingContent, facts: { consentReservation: boolean; includesAssets: boolean }): SectionKey[] {
  return sectionsOf(kind, facts).required.filter((k) => (k === 'handover' ? !c.handoverOpen && !(c.handoverTo && c.handoverOn) : !c[k] || (k === 'need' && !c.outlook)));
}

/** Whether a handed-in report claims the allowance (§ 1878 (4) BGB): L1 reads it for the deadline. */
export const claimsAllowance = (c: FilingContent) => c.allowance !== undefined && c.allowance !== 'waive';

export const filing = z.object({
  id: z.uuid(),
  version: z.string(),
  kind: z.enum(FILING_KINDS),
  coversFrom: z.string(),
  coversTo: z.string(),
  /** Fassung */
  edition: z.number().int(),
  correctionReason: z.string().nullable(),
  status: z.enum(FILING_STATUS),
  outdated: z.boolean(),
  finalisedAt: z.string().nullable(),
  submittedOn: z.string().nullable(),
  submittedVia: z.enum(SUBMITTED_VIA).nullable(),
  hasProof: z.boolean(),
  pdfSha256: z.string().nullable(),
});
export type Filing = z.infer<typeof filing>;
/** Newest version per paper, the older ones folded into it. */
export const filingList = z.array(filing.extend({ older: z.array(filing) }));
export const filingDetail = filing.extend({
  content: filingContent,
  /** Live for a draft, as printed for a finished paper; null for a report without figures. */
  figures: figures.nullable(),
  checks: z.array(paperCheck),
  /** What the editor has to know about the guardianship. */
  facts: z.object({
    consentReservation: z.boolean(),
    includesAssets: z.boolean(),
    /** An inventory of something acquired later. */
    supplement: z.boolean(),
    /** Confirmed contacts of the period as a German sentence, to put into the report. */
    contactSummary: z.string().nullable(),
    /** Groups of an inventory or overview that have an entry. */
    filledGroups: z.array(z.enum(GROUPS)),
    /** Accounts of the paper with what the bank says on its last day. */
    accounts: z.array(z.object({ id: z.uuid(), label: z.string(), kind: z.enum(ACCOUNT_KINDS), selfManaged: z.boolean(), state: z.enum(CHECK_STATES), differenceCents: cents.nullable(), /** Matches, and no day without a bank statement: two strokes. */ proven: z.boolean() })),
    /** Bookings with a receipt in the folder. */
    receipts: z.number().int(),
    packCreatedAt: z.string().nullable(),
  }),
});
export type FilingDetail = z.infer<typeof filingDetail>;

export const filingCreate = z.object({
  kind: z.enum(FILING_KINDS),
  /** The period of a yearly paper; left out for inventory, first report and closing papers. */
  periodId: z.uuid().optional(),
  /** A supplement of the inventory: the day of the acquisition. */
  on: day.optional(),
  /** Although it is not owed by the answers of the setup. */
  anyway: z.boolean().default(false),
});
export const filingPatch = z.object({ content: filingContent }).partial().strict();
export const finaliseInput = z.object({ confirmedChecks: z.array(z.enum(CHECK_KEYS)).max(CHECK_KEYS.length).default([]) });
export const submitInput = z.object({ submittedOn: day, via: z.enum(SUBMITTED_VIA) });
export const correctInput = z.object({ reason: z.string().trim().min(3, 'Bitte kurz begründen.').max(500) });
export const filingParams = z.object({ id: z.uuid(), filingId: z.uuid() });
