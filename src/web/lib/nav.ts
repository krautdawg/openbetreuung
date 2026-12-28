import { CalendarDays, FileText, House, Landmark, List, type LucideIcon, ReceiptEuro, Settings, ShieldCheck, UsersRound } from 'lucide-react';
import type { OverviewCounts } from '../../shared/auth.ts';
import type { TextKey } from '../lang/index.ts';
import { webExtension } from '../extensions.ts';

export interface NavItem {
  /** Catalog key of the label (shown in the interface language). */
  label: TextKey;
  /** With `when: 'case'` below /b/:id, else from the root of the app. */
  path: string;
  icon: LucideIcon;
  /** Extra search words for the command palette, German and English (never shown). */
  keywords?: string;
  /** Module the user needs at least read access to; undefined = everyone. */
  module?: string;
  /** Only inside a guardianship, only without one, or only until the second factor is set up; undefined = always. */
  when?: 'case' | 'list' | 'locked';
  /** The number at its right edge: work that waits there. */
  count?: keyof Pick<OverviewCounts, 'dueSoon' | 'openEntries' | 'proposals' | 'openPapers'>;
  /** Rail section: top (no label), the labelled group (a fork's entries), or the rail foot. */
  group: 'top' | 'main' | 'foot';
  /** Own tab in the phone tab bar; everything else sits behind "Mehr". */
  tab?: boolean;
}

/** Label of the labelled rail group. */
export const NAV_GROUPS: Record<'main', TextKey> = { main: 'nav.group.main' };

/** Main navigation: the parts of one guardianship. The command palette reads the same list. */
export const nav: NavItem[] = [
  { label: 'nav.setup', path: '/', icon: ShieldCheck, keywords: 'einrichtung setup zweiter faktor second factor', when: 'locked', group: 'top', tab: true },
  { label: 'nav.guardianships', path: '/betreuungen', icon: UsersRound, keywords: 'betreuungen guardianships personen liste list', module: 'guardianships', when: 'list', group: 'top', tab: true },
  // Proposals wait for the person's confirmation; the overview says where.
  { label: 'nav.overview', path: '', icon: House, keywords: 'start home jetzt dran übersicht overview', module: 'guardianships', when: 'case', count: 'proposals', group: 'top', tab: true },
  { label: 'nav.entries', path: '/buchungen', icon: List, keywords: 'konto konten buchungen kasse bargeld umbuchung accounts bookings ledger cash transfer', module: 'ledger', when: 'case', count: 'openEntries', group: 'top', tab: true },
  { label: 'nav.receipts', path: '/belege', icon: ReceiptEuro, keywords: 'belege quittung rechnung kontoauszug receipts invoice statement', module: 'ledger', when: 'case', group: 'top', tab: true },
  { label: 'nav.assets', path: '/vermoegen', icon: Landmark, keywords: 'vermögen schulden einnahmen assets debts income', module: 'guardianships', when: 'case', group: 'top' },
  { label: 'nav.duties', path: '/fristen', icon: CalendarDays, keywords: 'fristen termine kalender gericht deadlines dates court', module: 'guardianships', when: 'case', count: 'dueSoon', group: 'top' },
  { label: 'nav.contacts', path: '/kontakte', icon: UsersRound, keywords: 'kontakte besuch telefonat gespräch contacts visit call', module: 'guardianships', when: 'case', group: 'top' },
  { label: 'nav.papers', path: '/papiere', icon: FileText, keywords: 'papiere rechnungslegung jahresbericht vermögensverzeichnis übersicht gericht papers report account', module: 'filings', when: 'case', count: 'openPapers', group: 'top', tab: true },
  { label: 'nav.settings', path: '/einstellungen', icon: Settings, keywords: 'settings organisation accounts roles api audit stammdaten zugänge rollen protokoll einstellungen', group: 'foot' },
  // A fork's entries (extensions.ts); none upstream.
  ...webExtension.nav,
];

/** The entries a user sees now, with their full path. `locked`: the modules wait for the second factor. */
export function navFor(permissions: Record<string, string>, at: { caseId?: string; locked?: boolean }): NavItem[] {
  const now = at.locked ? 'locked' : at.caseId ? 'case' : 'list';
  return nav
    .filter((n) => (n.when === undefined || n.when === now) && (!n.module || (permissions[n.module] ?? 'none') !== 'none'))
    .map((n) => (n.when === 'case' ? { ...n, path: `/b/${at.caseId}${n.path}` } : n));
}

/** Waiting work of an entry (0 or unknown shows nothing). */
export const navCount = (n: NavItem, c: OverviewCounts | undefined) => (n.count && c?.[n.count]) || 0;
