import type { OverviewCounts } from '../../shared/auth.ts';
import type { GuardianshipOverview } from '../../shared/betreuung/guardianships.ts';
import type { UiLang } from '../../shared/lang.ts';
import { text, type TextKey } from '../lang/index.ts';
import { day, money } from './format.ts';

export interface WaitingRow {
  key: string;
  what: string;
  why: string;
  to: string;
  action: string;
  /** The person may put it off (RemindLater). */
  later?: boolean;
}

/**
 * "Jetzt dran": one row per kind of waiting work, what does not add up first. Inside a guardianship from its overview,
 * and always the recommended second factor and the open steps of the setup. Texts in `lang` (default German).
 */
export function waitingRows(c: OverviewCounts | undefined, lang: UiLang = 'de', o?: GuardianshipOverview): WaitingRow[] {
  const t = (key: TextKey, vars?: Record<string, string | number>) => text(lang, key, vars);
  const rows: WaitingRow[] = [];
  if (o) {
    const base = `/b/${o.id}`;
    const some = (key: 'proposedEntries' | 'proposedContacts' | 'withoutReceipt' | 'withoutPurpose' | 'duties', n: number | null, why: string, to: string, action: string) => {
      if (n) rows.push({ key, what: t(`overview.waiting.${key}.${n === 1 ? 'one' : 'many'}`, { count: n }), why, to: base + to, action });
    };
    for (const a of o.checks ?? []) {
      if (a.state !== 'differs') continue;
      const account = o.figures?.accounts.find((f) => f.id === a.accountId)?.label ?? '';
      rows.push({ key: `differs-${a.accountId}`, what: t('overview.waiting.differs', { account, amount: money(Math.abs(a.differenceCents ?? 0), lang) }), why: t('overview.waiting.differs.why', { day: day(a.day, lang) }), to: `${base}/buchungen/${a.accountId}`, action: t('overview.waiting.settle') });
    }
    some('proposedEntries', o.waiting.proposedEntries, t('overview.waiting.proposed.why'), '/buchungen?status=proposed', t('overview.waiting.confirm'));
    some('proposedContacts', o.waiting.proposedContacts, t('overview.waiting.proposed.why'), '/kontakte?status=proposed', t('overview.waiting.confirm'));
    some('withoutReceipt', o.waiting.withoutReceipt, t('overview.waiting.withoutReceipt.why'), '/buchungen?open=receipt', t('overview.waiting.look'));
    some('withoutPurpose', o.waiting.withoutPurpose, t('overview.waiting.withoutPurpose.why'), '/buchungen?open=purpose', t('overview.waiting.look'));
    const soon = o.duties.filter((d) => d.doneOn === null && d.notNeededReason === null && d.daysLeft <= 28);
    some('duties', soon.length, soon[0] ? t('overview.waiting.duties.why', { title: soon[0].title, day: day(soon[0].dueOn, lang) }) : '', '/fristen', t('overview.waiting.look'));
  }
  if (!c) return rows;
  if (c.setup.mfa === false) rows.push({ key: 'mfa', what: t('overview.waiting.mfa'), why: t('shell.factor.why'), to: '/einstellungen/sicherheit', action: t('shell.factor.passkey'), later: true });
  const steps = [
    // A guardianship always brings its person along.
    { label: t('overview.setup.guardianship'), done: c.setup.persons, to: '/betreuungen/neu' },
    { label: t('overview.setup.orgDetails'), done: c.setup.orgDetails, to: '/einstellungen' },
  ].filter((s) => s.done !== null);
  const open = steps.filter((s) => !s.done);
  if (open.length) rows.push({ key: 'setup', what: t('overview.setup.what', { open: open.length, total: steps.length }), why: t('overview.setup.next', { step: open[0]!.label }), to: open[0]!.to, action: t('overview.setup.continue') });
  return rows;
}
