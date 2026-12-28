import type { RuleKey } from './duties.ts';

/** Rules, sources and amounts with the day they were checked (design.md §3.2). A change of the law is a change of this file only. */
export interface LawSource { law: string; url: string; asOf: string }

const AS_OF = '2026-12-28';
const bgb = (section: number, law: string): LawSource => ({ law, url: `https://www.gesetze-im-internet.de/bgb/__${section}.html`, asOf: AS_OF });
const famfg = (section: number, law: string): LawSource => ({ law, url: `https://www.gesetze-im-internet.de/famfg/__${section}.html`, asOf: AS_OF });

/** Paragraph behind each deadline; null = our own advice, no statutory period. */
export const DUTY_SOURCE: Record<RuleKey, LawSource | null> = {
  inventory: bgb(1835, '§ 1835 Abs. 1 BGB'),
  supplement: bgb(1835, '§ 1835 Abs. 1 Satz 3, §§ 1846, 1864 Abs. 2 BGB'),
  initial_report: bgb(1863, '§ 1863 Abs. 1, § 1864 Abs. 1 BGB'),
  annual_report: bgb(1863, '§ 1863 Abs. 3 BGB'),
  account: bgb(1865, '§ 1865 Abs. 1 und 2 BGB'),
  overview: bgb(1859, '§ 1859 Abs. 1 BGB'),
  allowance: bgb(1878, '§ 1878 Abs. 3 und 4 BGB'),
  expenses: bgb(1877, '§ 1877 Abs. 4 BGB'),
  review: famfg(286, '§ 286 Abs. 3 FamFG'),
  bank_export: null,
  end_notice: bgb(1873, '§ 1873 Abs. 1 BGB'),
  final_overview: bgb(1872, '§ 1872 Abs. 2 und 4 BGB'),
  final_report: bgb(1863, '§ 1863 Abs. 4 BGB'),
  final_account: bgb(1872, '§ 1872 Abs. 3 BGB'),
  deletion_review: null,
  own: null,
};

/** Aufwandspauschale for one year: a multiple of the highest hourly compensation of a witness (§ 22 JVEG). The newest first. */
export const ALLOWANCE = [
  { from: '2026-01-01', factor: 18, hourCents: 2_500 },
  { from: '0001-01-01', factor: 17, hourCents: 2_500 },
] as const;

/** Amount for a full year whose claim falls due on `dueOn`. */
export function allowanceCents(dueOn: string) {
  const a = ALLOWANCE.find((x) => x.from <= dueOn)!;
  return a.factor * a.hourCents;
}

/** What the court hears about at once, and what needs its approval first: a fixed list, no verdict on the single case. The web catalog writes the sentences (`case.now.<key>`). */
export const TELL_AT_ONCE = [
  { key: 'situation', ...bgb(1864, '§ 1864 Abs. 2 BGB') },
  { key: 'accounts', ...bgb(1846, '§ 1846 BGB') },
  // § 1835 (1) S. 3 names no period; the "at once" comes from § 1864 (2).
  { key: 'acquired', ...bgb(1835, '§ 1835 Abs. 1 Satz 3, § 1864 Abs. 2 BGB') },
  { key: 'home', ...bgb(1833, '§ 1833 Abs. 2 BGB') },
  { key: 'wishes', ...bgb(1838, '§ 1838 Abs. 2 BGB') },
] as const;
export const ASK_FIRST = [
  { key: 'tenancy', ...bgb(1833, '§ 1833 Abs. 3 BGB') },
  { key: 'savings', ...bgb(1849, '§ 1849 BGB') },
  { key: 'investment', ...bgb(1848, '§ 1848 BGB') },
  { key: 'land', ...bgb(1850, '§ 1850 BGB') },
  { key: 'inheritance', ...bgb(1851, '§ 1851 BGB') },
  { key: 'contracts', ...bgb(1853, '§ 1853 BGB') },
  { key: 'gifts', ...bgb(1854, '§ 1854 BGB') },
] as const;
