import { sql } from 'kysely';
import { BRAND } from '../../shared/brand.ts';
import type { UiLang } from '../../shared/lang.ts';
import { DUTY_LABEL, type Duty } from '../../shared/betreuung/duties.ts';
import { formatDate } from '../../shared/dates.ts';
import type { Db } from '../db.ts';
import { msg } from '../lang/index.ts';
import { mailHtml } from '../mail/html.ts';
import { mailer, senderOf } from '../mail/transport.ts';
import { appUrlOf, orgToday } from '../tenant.ts';
import { originText } from './calendar.ts';
import { daysBetween, dutiesFor, isOpen } from './duties.ts';

/** The settings of an organisation that never opened them: the defaults of migration 1000. */
export const REMINDER_DEFAULTS = { reminder_mail: true, reminder_days: [28, 7, 0] };
/** A deadline that passed while the server was off still gets its last mail; older ones are on the list only. */
const LATE_DAYS = 7;

/** The step a deadline has reached: the nearest one not below the days left, so a pause never sends two at once. */
export function reminderStep(d: Pick<Duty, 'ruleKey' | 'occurrence' | 'dueOn' | 'daysLeft'>, days: readonly number[]): number | null {
  if (d.daysLeft < -LATE_DAYS) return null;
  // A lost claim cannot be revived: one mail when it opens, and one before the last day whatever the settings say.
  const steps = d.ruleKey === 'allowance' || d.ruleKey === 'expenses' ? [...days, 28, daysBetween(d.occurrence, d.dueOn)] : days;
  return steps.filter((s) => s >= d.daysLeft).sort((a, b) => a - b)[0] ?? null;
}

function whenText(daysLeft: number, lang: UiLang) {
  if (daysLeft === 0) return msg(lang, 'case.mail.today');
  if (daysLeft === 1) return msg(lang, 'case.mail.tomorrow');
  if (daysLeft === -1) return msg(lang, 'case.mail.yesterday');
  return daysLeft > 0 ? msg(lang, 'case.mail.in', { days: daysLeft }) : msg(lang, 'case.mail.late', { days: -daysLeft });
}

/**
 * Hourly housekeeping: one mail per deadline, step and person with write access. The row in duty_reminder and the mail
 * share a transaction: a second run finds the row, a refused mail leaves none and is tried again an hour later.
 */
export async function sendReminders(db: Db): Promise<number> {
  const cases = await db.selectFrom('guardianship as g').innerJoin('organization as o', 'o.id', 'g.organization_id').leftJoin('betreuung_settings as s', 's.organization_id', 'g.organization_id')
    .select(['g.id', 'g.organization_id', 'o.name', 'o.hostname', 'o.mail_from_name', 'o.mail_from_address', 'o.mail_reply_to', 's.reminder_mail', 's.reminder_days'])
    .where('g.status', '<>', 'setup').where('o.is_demo', '=', false).orderBy('g.created_at').execute();
  let sent = 0;
  let refused: unknown;
  for (const g of cases) {
    if (!(g.reminder_mail ?? REMINDER_DEFAULTS.reminder_mail)) continue;
    const days = g.reminder_days ?? REMINDER_DEFAULTS.reminder_days;
    const today = await orgToday(db, g.organization_id);
    const due = (await dutiesFor(db, g.id, today)).filter(isOpen).flatMap((d) => {
      const step = reminderStep(d, days);
      return step === null ? [] : [{ d, step }];
    });
    if (!due.length) continue;
    const users = await db.selectFrom('app_user as u').select(['u.id', 'u.email', 'u.ui_language']).where('u.organization_id', '=', g.organization_id).where('u.status', '=', 'active').where('u.invite_token_hash', 'is', null)
      .where((eb) => eb.exists(eb.selectFrom('role_grant as rg').innerJoin('role as r', 'r.id', 'rg.role_id').select('r.id').whereRef('rg.user_id', '=', 'u.id').where(sql`r.permissions ->> 'guardianships'`, '=', 'write'))).execute();
    // The name of the organisation is often the family's name: the mail comes from the app instead.
    const { address, replyTo } = senderOf(g);
    for (const u of users) {
      const lang: UiLang = u.ui_language ?? 'de';
      // One dead mailbox must not keep the others from their mail; the error still reaches the log.
      try {
        for (const { d, step } of due) await db.transaction().execute(async (tx) => {
          const row = await tx.insertInto('duty_reminder').values({ organization_id: g.organization_id, guardianship_id: g.id, user_id: u.id, rule_key: d.ruleKey, occurrence: d.occurrence, due_on: d.dueOn, days_before: step }).onConflict((oc) => oc.doNothing()).returning('id').executeTakeFirst();
          if (!row) return;
          const vars = { duty: DUTY_LABEL[lang][d.ruleKey], when: whenText(d.daysLeft, lang), day: formatDate(d.dueOn), origin: originText(d, lang), url: `${appUrlOf(g)}/b/${g.id}/fristen` };
          // § 1877 (4) BGB counts from each expense, § 1878 (4) from the year: the day of an expenses line is only the first one to lapse.
          const text = msg(lang, d.ruleKey === 'expenses' ? 'case.mail.expensesBody' : d.ruleKey === 'allowance' ? 'case.mail.claimBody' : 'case.mail.body', vars);
          const subject = msg(lang, 'case.mail.subject', vars);
          await mailer().sendMail({ from: { name: BRAND.name, address }, replyTo: replyTo ?? undefined, to: u.email, subject, text, html: mailHtml({ lang, subject, text, base: appUrlOf(g) }) });
          sent++;
        });
      } catch (err) {
        refused ??= err;
      }
    }
  }
  if (refused) throw refused;
  return sent;
}
