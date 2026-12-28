import { sql } from 'kysely';
import type { Db } from '../db.ts';
import type { AllowanceMode, FilingKind, FilingStatus, GuardianshipStatus, PeriodSetBy } from '../../shared/betreuung/common.ts';
import { DUTY_LABEL, type Duty, type RuleKey } from '../../shared/betreuung/duties.ts';
import { claimsAllowance, storedContent } from '../../shared/betreuung/filings.ts';
import { allowanceCents, DUTY_SOURCE } from '../../shared/betreuung/law.ts';
import { isExempt, owedPapers, type OwedFacts } from '../../shared/betreuung/owed.ts';
import { addDays, addMonthsKeepDay, todayIn } from '../../shared/dates.ts';
import { yearEnd } from './cutoffs.ts';

/** Everything a deadline depends on, read once by `dutiesFor`. */
export interface DutyFacts extends OwedFacts {
  status: GuardianshipStatus;
  /** Day it was set up here: allowance years that were over before are not shown. */
  createdOn: string;
  effectiveOn: string | null;
  booksFrom: string | null;
  reviewOn: string | null;
  endKnownOn: string | null;
  deleteAfter: string | null;
  overviewIntervalYears: number;
  allowanceMode: AllowanceMode;
  cutoffs: { endsOn: string; setBy: PeriodSetBy }[];
  /** Every version of every paper, the oldest first. */
  filings: { id: string; kind: FilingKind; coversFrom: string; coversTo: string; status: FilingStatus; submittedOn: string | null; claimsAllowance: boolean; /** Printed after the end was entered, so it names it; always false for a draft. */ namesEnd: boolean }[];
  /** Accounts and assets that began (`on`) after the first day of the books: a supplement each, once the inventory is settled. */
  additions: { id: string; label: string; on: string; enteredOn: string }[];
  /** Last committed import per open account, for the quarterly reminder to export. */
  imports: { accountId: string; on: string }[];
}
export interface DutyMark { id: string; ruleKey: string; occurrence: string; title: string | null; courtDueOn: string | null; courtLetterOn: string | null; note: string | null; doneOn: string | null; notNeededReason: string | null }

/** The papers at the end of the office. */
export const CLOSING_RULES: readonly RuleKey[] = ['end_notice', 'final_overview', 'final_report', 'final_account'];
/** What does not keep a guardianship from being closed: advice, the court's own dates and the person's. Everything else is a paper or a claim that would be lost. */
export const CLOSES_ANYWAY: readonly RuleKey[] = ['bank_export', 'review', 'own', 'deletion_review'];
/** Neither done nor marked as not needed. */
export const isOpen = (d: Pick<Duty, 'doneOn' | 'notNeededReason'>) => d.doneOn === null && d.notNeededReason === null;

const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
export const daysBetween = (from: string, to: string) => dayNumber(to) - dayNumber(from);

/**
 * Months of the running year of the guardianship up to its end; a started month counts as a full one (§ 1878 Abs. 3 BGB).
 * The day the order took effect does not count itself, so a month ends on the same day number (§ 187 Abs. 1, § 188 Abs. 2 BGB).
 */
export function startedMonths(yearStart: string, end: string) {
  let n = 1;
  while (addMonthsKeepDay(yearStart, n) < end) n++;
  return n;
}

/** All deadlines with their source, soonest first (design.md §3.2). Pure. Dates are never moved because of a weekend or a holiday. */
export function dutiesOf(f: DutyFacts, marks: DutyMark[], today: string): Duty[] {
  const out: Duty[] = [];
  const markOf = (ruleKey: string, occurrence: string) => marks.find((m) => m.ruleKey === ruleKey && m.occurrence === occurrence);
  type Computed = { dueOn: string; origin: Duty['origin']; filings?: DutyFacts['filings'] } & Partial<Pick<Duty, 'subject' | 'hint' | 'amountCents' | 'doneOn' | 'filingId'>>;
  const add = (ruleKey: RuleKey, occurrence: string, d: Computed) => {
    const m = markOf(ruleKey, occurrence);
    const dueOn = m?.courtDueOn ?? d.dueOn;
    const duty: Duty = {
      id: m?.id ?? null, ruleKey, occurrence, title: m?.title ?? DUTY_LABEL.de[ruleKey], subject: d.subject ?? null, hint: d.hint ?? null,
      dueOn, origin: m?.courtDueOn ? 'court' : d.origin, source: DUTY_SOURCE[ruleKey], courtLetterOn: m?.courtLetterOn ?? null, note: m?.note ?? null, amountCents: d.amountCents ?? null,
      doneOn: m?.doneOn ?? d.doneOn ?? d.filings?.findLast((p) => p.submittedOn !== null)?.submittedOn ?? null,
      notNeededReason: m?.notNeededReason ?? null, daysLeft: daysBetween(today, dueOn), filingId: d.filingId ?? d.filings?.at(-1)?.id ?? null,
    };
    out.push(duty);
    return duty;
  };
  const papers = (kind: FilingKind, coversTo: (day: string) => boolean = () => true) => f.filings.filter((p) => p.kind === kind && coversTo(p.coversTo));

  if (f.effectiveOn && f.booksFrom) {
    const { effectiveOn, booksFrom, endOn } = f;
    const assets = f.includesAssets === true;
    const owed = new Set(owedPapers(f, today).map((p) => p.key));

    if (assets) {
      const list = papers('inventory', (d) => d === booksFrom);
      const inventory = add('inventory', 'once', { dueOn: addDays(effectiveOn, 28), origin: 'suggestion', filings: list, hint: owed.has('initial_report') ? 'with_initial_report' : null });
      if (inventory.doneOn || list.some((p) => p.status !== 'draft')) {
        // A paper handed in before the item was entered cannot list it.
        for (const a of f.additions) add('supplement', a.id, { dueOn: a.enteredOn, origin: 'law', subject: a.label, filings: papers('inventory', (d) => d === a.on).filter((p) => p.submittedOn === null || p.submittedOn >= a.enteredOn) });
      }
    }
    if (owed.has('initial_report')) {
      const byLaw = f.relationship === 'none' || !f.initialReportRequestedOn;
      add('initial_report', 'once', { dueOn: byLaw ? addMonthsKeepDay(effectiveOn, 3) : addMonthsKeepDay(f.initialReportRequestedOn!, 1), origin: byLaw ? 'law' : 'suggestion', filings: papers('initial_report') });
    }

    // Cut-offs since the last money paper: an overview may be asked for only every n years.
    let passed = 0;
    for (const { endsOn, setBy } of [...f.cutoffs].sort((a, b) => (a.endsOn < b.endsOn ? -1 : 1))) {
      if (setBy === 'end') continue;
      const yearly = { dueOn: addMonthsKeepDay(endsOn, 1), origin: 'suggestion' as const };
      add('annual_report', endsOn, { ...yearly, filings: papers('annual_report', (d) => d === endsOn) });
      if (!assets) continue;
      const kind = isExempt(f, endsOn) ? 'overview' : 'account';
      const own = papers(kind, (d) => d === endsOn);
      passed++;
      if (kind === 'account' || own.some((p) => p.submittedOn) || passed >= f.overviewIntervalYears) {
        add(kind, endsOn, { ...yearly, filings: own });
        passed = 0;
      }
    }

    // Years of the guardianship, counted from the first day so that 29 February stays 29 February.
    const last = endOn ?? today;
    const yearNo = (n: number) => ({ start: addMonthsKeepDay(effectiveOn, 12 * n), end: addMonthsKeepDay(effectiveOn, 12 * (n + 1)) });
    const years = [yearNo(0)];
    while (years.at(-1)!.end <= last) years.push(yearNo(years.length));
    const running = years.at(-1)!;
    const full = years.slice(0, -1);

    if (f.allowanceMode === 'undecided' || f.allowanceMode === 'flat') {
      const claims = full.map((y) => ({ on: y.end, amount: allowanceCents(y.end) }));
      if (endOn) {
        // Ends on an anniversary: that year is complete, and no month of the next one has begun.
        if (!claims.some((c) => c.on === endOn)) claims.push({ on: endOn, amount: Math.round((allowanceCents(endOn) * startedMonths(running.start, endOn)) / 12) });
      }
      // A report carries the claim of the year that ended last, never an older one: when in doubt the deadline stays open.
      const carries = f.filings.filter((p) => p.kind === 'annual_report' && p.claimsAllowance && p.submittedOn).map((p) => ({ ...p, on: claims.findLast((c) => c.on <= p.submittedOn!)?.on }));
      for (const c of claims) {
        const dueOn = `${Number(c.on.slice(0, 4)) + 1}-06-30`;
        if (dueOn < f.createdOn) continue;
        const report = carries.find((p) => p.on === c.on && p.submittedOn! <= dueOn);
        add('allowance', c.on, { dueOn, origin: 'law', amountCents: c.amount, doneOn: report?.submittedOn, filingId: report?.id, hint: report ? null : 'own_application' });
      }
    }
    if (f.allowanceMode === 'itemised') {
      // The running year is listed as well: its first expense already counts down.
      for (const y of endOn && full.at(-1)?.end === endOn ? full : years) {
        const occurrence = y === running && endOn ? endOn : y.end;
        const dueOn = addMonthsKeepDay(y.start, 15);
        if (dueOn >= f.createdOn) add('expenses', occurrence, { dueOn, origin: 'law' });
      }
    }

    if (f.reviewOn && f.status === 'active') add('review', 'once', { dueOn: f.reviewOn, origin: 'court' });

    const oldest = f.imports.map((i) => i.on).sort()[0];
    if (oldest && f.status === 'active') {
      // Marked as done without an import: the next one is due a quarter later.
      for (let n = 3; ; n += 3) {
        const day = addMonthsKeepDay(oldest, n);
        if (isOpen(add('bank_export', day, { dueOn: day, origin: 'suggestion' }))) break;
      }
    }

    if (endOn) {
      const dueOn = addMonthsKeepDay(f.endKnownOn ?? endOn, 1);
      for (const p of owedPapers(f, today)) {
        if (p.when !== 'end') continue;
        // The end may lie inside a year whose overview was handed in before anyone knew of it: that one does not name the
        // end, its correction does.
        const own = papers(p.kind, (d) => p.kind !== 'overview' || d >= endOn);
        const yearly = p.kind === 'overview' ? own.filter((x) => x.submittedOn && !x.namesEnd && x.coversTo > endOn) : [];
        const closing = own.filter((x) => !yearly.includes(x));
        add(p.key, 'once', { dueOn, origin: 'suggestion', filings: closing, filingId: closing.at(-1)?.id ?? yearly.at(-1)?.id, hint: yearly.length && !closing.length ? 'correct_overview' : null });
      }
    }
  }

  for (const m of marks) if (m.ruleKey === 'own' && m.courtDueOn) add('own', m.occurrence, { dueOn: m.courtDueOn, origin: 'court' });
  if (f.status === 'closed' && f.deleteAfter) add('deletion_review', 'once', { dueOn: f.deleteAfter, origin: 'suggestion' });

  return out
    // A closed guardianship is read-only: what was still open then cannot be settled any more.
    .filter((d) => f.status !== 'closed' || !isOpen(d) || d.ruleKey === 'deletion_review')
    .sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : 0));
}

/** Reads facts and marks of one guardianship and returns its deadlines. During the setup the first yearly papers are a preview. */
export async function dutiesFor(tx: Db, guardianshipId: string, today: string): Promise<Duty[]> {
  const g = await tx.selectFrom('guardianship').innerJoin('organization', 'organization.id', 'guardianship.organization_id').selectAll('guardianship').select('organization.time_zone').where('guardianship.id', '=', guardianshipId).executeTakeFirst();
  if (!g) return [];
  const dayOf = (d: Date) => todayIn(g.time_zone, d);
  const periods = await tx.selectFrom('reporting_period').select(['ends_on', 'set_by']).where('guardianship_id', '=', g.id).execute();
  const filings = await tx.selectFrom('filing').select(['id', 'kind', 'covers_from', 'covers_to', 'status', 'submitted_on', 'content', sql<boolean>`coalesce(snapshot ->> 'endOn', '') <> ''`.as('names_end')]).where('guardianship_id', '=', g.id).orderBy('covers_to').orderBy('version').execute();
  const accounts = await tx.selectFrom('money_account').select(['id', 'label', 'kind', 'tracked_from', 'found_on', 'opening_cents', 'self_managed', 'closed_on', 'created_at']).where('guardianship_id', '=', g.id).execute();
  const assets = await tx.selectFrom('asset').select(['id', 'label', 'held_from', 'found_on', 'created_at']).where('guardianship_id', '=', g.id).where('side', '=', 'asset').execute();
  const imports = await tx.selectFrom('import_run').select(['account_id', sql<Date>`max(committed_at)`.as('at')]).where('guardianship_id', '=', g.id).where('status', '=', 'committed').groupBy('account_id').execute();
  const marks = await tx.selectFrom('duty_mark').selectAll().where('guardianship_id', '=', g.id).execute();

  const booksFrom = g.books_from ?? (g.status === 'setup' ? g.effective_on : null);
  const additions = [
    // An empty cash box that starts later holds nothing that was acquired.
    ...accounts.filter((a) => !a.self_managed && !(a.kind === 'cash' && a.opening_cents === 0)).map((a) => ({ ...a, on: a.found_on ?? a.tracked_from })),
    ...assets.map((a) => ({ ...a, on: a.found_on ?? a.held_from })),
  ].filter((a) => booksFrom !== null && a.on > booksFrom).map((a) => ({ id: a.id, label: a.label, on: a.on, enteredOn: dayOf(a.created_at as Date) }));

  return dutiesOf({
    status: g.status, createdOn: dayOf(g.created_at as Date), effectiveOn: g.effective_on, booksFrom, reviewOn: g.review_on,
    includesAssets: g.includes_assets, relationship: g.relationship, courtExemptOn: g.court_exempt_on, exemptionLiftedOn: g.exemption_lifted_on, initialReportRequestedOn: g.initial_report_requested_on,
    endReason: g.end_reason, endOn: g.end_on, endKnownOn: g.end_known_on, deleteAfter: g.delete_after, overviewIntervalYears: g.overview_interval_years, allowanceMode: g.allowance_mode,
    cutoffs: g.status === 'setup' && booksFrom ? [{ endsOn: yearEnd(booksFrom), setBy: 'suggestion' }] : periods.map((p) => ({ endsOn: p.ends_on, setBy: p.set_by })),
    filings: filings.map((p) => ({ id: p.id, kind: p.kind, coversFrom: p.covers_from, coversTo: p.covers_to, status: p.status, submittedOn: p.submitted_on, claimsAllowance: claimsAllowance(storedContent.parse(p.content)), namesEnd: p.names_end })),
    additions,
    imports: imports.filter((i) => accounts.some((a) => a.id === i.account_id && a.closed_on === null)).map((i) => ({ accountId: i.account_id, on: dayOf(new Date(i.at)) })),
  }, marks.map((m) => ({ id: m.id, ruleKey: m.rule_key, occurrence: m.occurrence, title: m.title, courtDueOn: m.court_due_on, courtLetterOn: m.court_letter_on, note: m.note, doneOn: m.done_on, notNeededReason: m.not_needed_reason })), today);
}
