import { z } from 'zod';
import { FILING_KINDS, type EndReason, type FilingKind, type Relationship } from './common.ts';

/** Which papers a guardian owes, from the answers of the setup (design.md §3.1). Pure: the wizard and the server use the same function. */
export interface OwedFacts {
  /** null = not answered yet */
  includesAssets: boolean | null;
  relationship: Relationship | null;
  courtExemptOn: string | null;
  exemptionLiftedOn: string | null;
  initialReportRequestedOn: string | null;
  endReason: EndReason | null;
  endOn: string | null;
}

export const OWED_KEYS = ['inventory', 'initial_report', 'annual_report', 'account', 'overview', 'end_notice', 'final_overview', 'final_report', 'final_account'] as const;
export type OwedKey = (typeof OWED_KEYS)[number];

const bgb = (section: string) => `https://www.gesetze-im-internet.de/bgb/__${section}.html`;
/** Paragraph, link and the paper behind each key. `final_overview` is a Vermögensübersicht at the end of the office. */
const PAPERS: Record<OwedKey, { kind: FilingKind; when: 'once' | 'yearly' | 'end'; law: string; url: string }> = {
  inventory: { kind: 'inventory', when: 'once', law: '§ 1835 BGB', url: bgb('1835') },
  initial_report: { kind: 'initial_report', when: 'once', law: '§ 1863 Abs. 1 und 2, § 1864 Abs. 1 BGB', url: bgb('1863') },
  annual_report: { kind: 'annual_report', when: 'yearly', law: '§ 1863 Abs. 3 BGB', url: bgb('1863') },
  account: { kind: 'account', when: 'yearly', law: '§ 1865 BGB', url: bgb('1865') },
  overview: { kind: 'overview', when: 'yearly', law: '§ 1859 Abs. 1 BGB', url: bgb('1859') },
  end_notice: { kind: 'end_notice', when: 'end', law: '§ 1873 Abs. 1 BGB', url: bgb('1873') },
  final_overview: { kind: 'overview', when: 'end', law: '§ 1872 Abs. 2 und 4 BGB', url: bgb('1872') },
  final_report: { kind: 'final_report', when: 'end', law: '§ 1863 Abs. 4 BGB', url: bgb('1863') },
  final_account: { kind: 'final_account', when: 'end', law: '§ 1872 Abs. 3 BGB', url: bgb('1872') },
};

export const owedPaper = z.object({ key: z.enum(OWED_KEYS), kind: z.enum(FILING_KINDS), when: z.enum(['once', 'yearly', 'end']), law: z.string(), url: z.string() });
export type OwedPaper = z.infer<typeof owedPaper>;

const EXEMPT: readonly Relationship[] = ['parent', 'child', 'grandparent', 'grandchild', 'sibling', 'spouse', 'registered_partner'];

/** Exempt from the yearly account on that day (§ 1859 BGB): by law, or by the court, and not lifted. */
export function isExempt(f: Pick<OwedFacts, 'relationship' | 'courtExemptOn' | 'exemptionLiftedOn'>, on: string) {
  if (f.exemptionLiftedOn !== null && f.exemptionLiftedOn <= on) return false;
  return (f.relationship !== null && EXEMPT.includes(f.relationship)) || (f.courtExemptOn !== null && f.courtExemptOn <= on);
}

/** The papers owed on a day, in the order they come up. The closing papers follow the exemption on the last day of the office. */
export function owedPapers(f: OwedFacts, on: string): OwedPaper[] {
  const assets = f.includesAssets === true;
  const keys: OwedKey[] = [];
  if (assets) keys.push('inventory');
  if (f.relationship === 'none' || f.initialReportRequestedOn !== null) keys.push('initial_report');
  keys.push('annual_report');
  if (assets) keys.push(isExempt(f, on) ? 'overview' : 'account');
  if (f.endReason === 'guardian_change') {
    keys.push('final_report');
    if (assets) keys.push(isExempt(f, f.endOn ?? on) ? 'final_overview' : 'final_account');
  } else if (f.endReason) {
    keys.push('end_notice');
    if (assets) keys.push('final_overview');
  }
  return keys.map((key) => ({ key, ...PAPERS[key] }));
}
