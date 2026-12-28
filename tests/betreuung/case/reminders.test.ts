import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import type { SendMailOptions } from 'nodemailer';
import { reminderStep, sendReminders } from '../../../src/server/betreuung/reminders.ts';
import { setMailer } from '../../../src/server/mail/transport.ts';
import { addDays, addMonthsKeepDay, todayIn } from '../../../src/shared/dates.ts';
import { reset, testApp } from '../../helpers.ts';
import { addGuardianship, betreuungOrg } from '../fixtures.ts';

let ctx: Awaited<ReturnType<typeof testApp>>;
let o: Awaited<ReturnType<typeof betreuungOrg>>;
let sent: SendMailOptions[];
let down = false;
const today = todayIn('Europe/Berlin');
beforeAll(async () => { ctx = await testApp(); });
beforeEach(async () => {
  await reset(ctx.db);
  o = await betreuungOrg(ctx);
  sent = [];
  down = false;
  setMailer({ sendMail: async (m: SendMailOptions) => { if (down) throw new Error('mail server away'); sent.push(m); return {}; } } as unknown as Parameters<typeof setMailer>[0]);
});
afterEach(() => setMailer(null));
afterAll(() => ctx.close());

/** One own deadline; the case is set up so that no computed one is near. */
async function deadlineIn(days: number) {
  const g = await addGuardianship(ctx.db, o.organizationId, { effective_on: today, books_from: today, includes_assets: false, allowance_mode: 'waived' });
  const occurrence = '2026-10-31';
  await ctx.db.insertInto('reporting_period').values({ organization_id: o.organizationId, guardianship_id: g.id, ends_on: addDays(today, 300) }).execute();
  await ctx.db.insertInto('duty_mark').values({ organization_id: o.organizationId, guardianship_id: g.id, rule_key: 'own', occurrence, title: 'Brief an Helga Brinkmann', court_due_on: addDays(today, days) }).execute();
  return { g, move: (to: number) => ctx.db.updateTable('duty_mark').set({ court_due_on: addDays(today, to) }).where('occurrence', '=', occurrence).execute() };
}
const to = () => sent.map((m) => m.to as string).sort();

it('picks the nearest step, also after a pause, and leaves old ones alone', () => {
  const d = (daysLeft: number, over = {}) => ({ ruleKey: 'account' as const, occurrence: '2026-10-31', dueOn: '2026-11-30', daysLeft, ...over });
  const days = [28, 7, 0];
  expect([40, 28, 20, 7, 3, 0, -1, -7, -8].map((n) => reminderStep(d(n), days))).toEqual([null, 28, 28, 7, 7, 0, 0, 0, null]);
  const claim = { ruleKey: 'allowance' as const, occurrence: '2026-12-01', dueOn: '2027-06-30' };
  expect(reminderStep({ ...claim, daysLeft: 211 }, [])).toBe(211);
  expect(reminderStep({ ...claim, daysLeft: 28 }, [])).toBe(28);
});

it('one mail per step and person with write access, however often the run comes round', async () => {
  const { move, g } = await deadlineIn(7);
  expect(await sendReminders(ctx.db)).toBe(2);
  expect(await sendReminders(ctx.db)).toBe(0);
  expect(new Set(to()).size).toBe(2);
  expect(sent[0]!.subject).toBe('Erinnerung: Eigene Frist in 7 Tagen fällig');
  expect(sent[0]!.text).toContain(`/b/${g.id}/fristen`);
  await move(0);
  expect(await sendReminders(ctx.db)).toBe(2);
  expect(sent.at(-1)!.subject).toBe('Erinnerung: Eigene Frist heute fällig');
});

it('after a pause one mail, not one per missed step', async () => {
  await deadlineIn(3);
  expect(await sendReminders(ctx.db)).toBe(2);
  expect(await sendReminders(ctx.db)).toBe(0);
});

it('names neither person, court, file number, own title nor the organisation', async () => {
  await deadlineIn(7);
  await sendReminders(ctx.db);
  const { name } = await ctx.db.selectFrom('organization').select('name').executeTakeFirstOrThrow();
  for (const m of sent) for (const secret of ['Brinkmann', 'Helga', 'Musterstadt', '345/25', 'Brief an', name]) expect(JSON.stringify(m)).not.toContain(secret);
});

it('says that each expense has its own 15 months, not one last day for all (§ 1877 (4) BGB)', async () => {
  const start = addMonthsKeepDay(addDays(today, 7), -15);
  await addGuardianship(ctx.db, o.organizationId, { effective_on: start, books_from: start, includes_assets: false, allowance_mode: 'itemised' });
  await sendReminders(ctx.db);
  const mail = sent.find((m) => String(m.subject).includes('Antrag auf Auslagenersatz'))!;
  expect(mail.text).toContain('Jede Auslage erlischt 15 Monate, nachdem sie entstanden ist.');
  expect(mail.text).not.toContain('danach erlischt der Anspruch');
});

it('writes in the language of the person', async () => {
  await ctx.db.updateTable('app_user').set({ ui_language: 'en' }).where('organization_id', '=', o.organizationId).execute();
  await deadlineIn(1);
  await sendReminders(ctx.db);
  expect(sent[0]!.subject).toBe('Reminder: Own deadline due tomorrow');
});

it('a refused mail is tried again; switched off means none; not needed means none', async () => {
  const { g } = await deadlineIn(7);
  down = true;
  await expect(sendReminders(ctx.db)).rejects.toThrow('mail server away');
  down = false;
  await o.as('owner').patch('/betreuung-settings', { reminderMail: false });
  expect(await sendReminders(ctx.db)).toBe(0);
  await o.as('owner').patch('/betreuung-settings', { reminderMail: true });
  expect(await sendReminders(ctx.db)).toBe(2);
  await ctx.db.deleteFrom('duty_reminder').execute();
  await ctx.db.updateTable('duty_mark').set({ not_needed_reason: 'laut Schreiben nicht nötig' }).where('guardianship_id', '=', g.id).execute();
  expect(await sendReminders(ctx.db)).toBe(0);
});
