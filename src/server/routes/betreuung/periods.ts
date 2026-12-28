import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { gParams } from '../../../shared/betreuung/common.ts';
import type { RuleKey } from '../../../shared/betreuung/duties.ts';
import { period, periodInput, periodList, periodMoved, periodParams, periodPatch, type Period } from '../../../shared/betreuung/periods.ts';
import { addDays, maxDate, minDate } from '../../../shared/dates.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship, type Guardianship } from '../../betreuung/access.ts';
import { loadBooks, periodFigures } from '../../betreuung/balance.ts';
import { ensureNextCutoff, yearEnd } from '../../betreuung/cutoffs.ts';
import { invalid, isLocked } from '../../betreuung/ledger.ts';
import type { Db } from '../../db.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { requirePerson } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Cut-offs of the accounting year (design.md §2, lane L2). Only last days are stored: moving one regroups bookings and changes none. */
const tags = ['periods'];
const M = 'ledger';
/** Deadlines that hang on a cut-off: their marks are kept under its day. */
const YEARLY_RULES: RuleKey[] = ['annual_report', 'account', 'overview'];

export const periodsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  async function list(tx: Db, g: Guardianship): Promise<Period[]> {
    const rows = await tx.selectFrom('reporting_period_range').selectAll().where('guardianship_id', '=', g.id).orderBy('ends_on').execute();
    const books = await loadBooks(tx, g.id);
    return rows.map((p) => ({
      id: p.id, version: versionOf(p.updated_at), startsOn: p.starts_on, endsOn: p.ends_on, setBy: p.set_by, courtLetterOn: p.court_letter_on,
      locked: isLocked(g, p.ends_on), tooLong: p.set_by !== 'court' && p.ends_on > yearEnd(p.starts_on),
      sums: periodFigures(books, { from: p.starts_on, to: p.ends_on }).totals,
    }));
  }
  const one = async (tx: Db, g: Guardianship, id: string) => (await list(tx, g)).find((p) => p.id === id)!;
  const row = async (tx: Db, g: Guardianship, id: string) => {
    const p = await tx.selectFrom('reporting_period').selectAll().where('id', '=', id).where('guardianship_id', '=', g.id).forUpdate().executeTakeFirst();
    if (!p) throw notFound('Zeitraum');
    return p;
  };
  /** The day must lie in the books and be free. */
  async function requireFreeDay(tx: Db, g: Guardianship, endsOn: string) {
    if (!g.books_from) throw new Problem(409, 'books-not-started', 'Es fehlt noch der Tag, ab dem Du hier Buch führst.', 'Trag ihn zuerst in den Angaben zur Betreuung ein.');
    if (endsOn < g.books_from) throw invalid('endsOn', 'Der Stichtag liegt vor dem ersten Tag, den Du hier führst.');
    if (await tx.selectFrom('reporting_period').select('id').where('guardianship_id', '=', g.id).where('ends_on', '=', endsOn).executeTakeFirst()) throw new Problem(409, 'period-exists', 'Diesen Stichtag gibt es schon.');
  }
  /** Papers name their last day: a draft would keep the old one. The day the office ended moves with the end itself. */
  async function requireMovable(tx: Db, g: Guardianship, p: { ends_on: string; set_by: string }) {
    if (p.set_by === 'end') throw new Problem(409, 'period-is-end', 'An diesem Tag endet Deine Betreuung.', 'Ändere das Ende in den Angaben zur Betreuung.');
    if (!isLocked(g, p.ends_on) && (await paperOn(tx, g, p.ends_on))) throw new Problem(409, 'period-has-paper', 'Zu diesem Stichtag gibt es schon ein Papier.', 'Lösche zuerst den Entwurf.');
  }
  const marked = async (tx: Db, g: Guardianship, day: string) => !!(await tx.selectFrom('duty_mark').select('id').where('guardianship_id', '=', g.id).where('rule_key', 'in', YEARLY_RULES).where('occurrence', '=', day).executeTakeFirst());
  const paperOn = async (tx: Db, g: Guardianship, day: string) => !!(await tx.selectFrom('filing').select('id').where('guardianship_id', '=', g.id).where('kind', '<>', 'inventory').where('covers_to', '=', day).executeTakeFirst());

  app.get('/guardianships/:id/periods', { schema: { tags, summary: 'Zeiträume mit Summen und Sperre', params: gParams, response: { 200: periodList } } }, async (req) => {
    const actor = requireActor(req);
    return list(db, await openGuardianship(db, actor, req.params.id, M, 'read'));
  });

  app.post('/guardianships/:id/periods', { schema: { tags, summary: 'Stichtag anlegen', params: gParams, body: periodInput, response: { 201: period } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const created = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      await requireFreeDay(tx, g, b.endsOn);
      const { id } = await tx.insertInto('reporting_period').values({ organization_id: g.organization_id, guardianship_id: g.id, ends_on: b.endsOn, set_by: b.setBy, court_letter_on: b.courtLetterOn ?? null }).returning('id').executeTakeFirstOrThrow();
      await audit(tx, g.organization_id, actor, { action: 'period.created', entityType: 'reporting_period', entityId: id, guardianshipId: g.id, diff: diffOf<Record<string, unknown>>({}, { endsOn: b.endsOn, setBy: b.setBy }) });
      return one(tx, g, id);
    });
    reply.status(201);
    setETag(reply, created.version);
    return created;
  });

  app.patch('/guardianships/:id/periods/:periodId', { schema: { tags, summary: 'Stichtag verschieben (If-Match); nennt, wie viele Buchungen den Zeitraum wechseln und wie viele Einträge zu Fristen mitgehen', params: periodParams, body: periodPatch, response: { 200: periodMoved } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const moved = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      const p = await row(tx, g, req.params.periodId);
      assertIfMatch(req, versionOf(p.updated_at));
      const set = { ends_on: b.endsOn, set_by: b.setBy, court_letter_on: b.courtLetterOn };
      const diff = diffOf<Record<string, unknown>>({ ...p }, set);
      if (!Object.keys(diff).length) return { ...(await one(tx, g, p.id)), movedEntries: 0, movedMarks: 0 };
      const to = b.endsOn ?? p.ends_on;
      if (to !== p.ends_on || p.set_by === 'end') await requireMovable(tx, g, p);
      if (to !== p.ends_on) await requireFreeDay(tx, g, to);
      await tx.updateTable('reporting_period').set(set).where('id', '=', p.id).execute();
      await audit(tx, g.organization_id, actor, { action: 'period.updated', entityType: 'reporting_period', entityId: p.id, guardianshipId: g.id, diff });
      let movedEntries = 0;
      let movedMarks = 0;
      if (to !== p.ends_on) {
        const { n } = await tx.selectFrom('ledger_entry').select((eb) => eb.fn.countAll<number>().as('n')).where('guardianship_id', '=', g.id).where('status', '<>', 'voided').where('booked_on', '>=', addDays(minDate(p.ends_on, to), 1)).where('booked_on', '<=', maxDate(p.ends_on, to)).executeTakeFirstOrThrow();
        movedEntries = Number(n);
        // What was noted about the deadlines of this cut-off goes with it.
        // Notes already on the new day belong to a cut-off that is gone: the day was free.
        await tx.deleteFrom('duty_mark').where('guardianship_id', '=', g.id).where('rule_key', 'in', YEARLY_RULES).where('occurrence', '=', to).execute();
        const marks = await tx.updateTable('duty_mark').set({ occurrence: to }).where('guardianship_id', '=', g.id).where('rule_key', 'in', YEARLY_RULES).where('occurrence', '=', p.ends_on).returning('rule_key').execute();
        for (const m of marks) await audit(tx, g.organization_id, actor, { action: 'duty.updated', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff: { duty: [`${m.rule_key} ${p.ends_on}`, `${m.rule_key} ${to}`] } });
        movedMarks = marks.length;
        // The app's own proposals follow a year after the last fixed day, so they start over from here.
        const later = await tx.selectFrom('reporting_period').selectAll().where('guardianship_id', '=', g.id).where('id', '<>', p.id).where('ends_on', '>', minDate(p.ends_on, to)).where('set_by', '=', 'suggestion').execute();
        for (const s of later) {
          if ((await paperOn(tx, g, s.ends_on)) || (await marked(tx, g, s.ends_on))) continue;
          await tx.deleteFrom('reporting_period').where('id', '=', s.id).execute();
          await audit(tx, g.organization_id, actor, { action: 'period.deleted', entityType: 'reporting_period', entityId: s.id, guardianshipId: g.id, diff: { endsOn: [s.ends_on, null] } });
        }
        await ensureNextCutoff(tx, g.id, await orgToday(tx, g.organization_id));
      }
      return { ...(await one(tx, g, p.id)), movedEntries, movedMarks };
    });
    setETag(reply, moved.version);
    return moved;
  });

  app.delete('/guardianships/:id/periods/:periodId', { schema: { tags, summary: 'Offenen Stichtag löschen', params: periodParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      const p = await row(tx, g, req.params.periodId);
      await requireMovable(tx, g, p);
      await tx.deleteFrom('reporting_period').where('id', '=', p.id).execute();
      await audit(tx, g.organization_id, actor, { action: 'period.deleted', entityType: 'reporting_period', entityId: p.id, guardianshipId: g.id, diff: { endsOn: [p.ends_on, null] } });
      // A running guardianship always has a next cut-off.
      await ensureNextCutoff(tx, g.id, await orgToday(tx, g.organization_id));
    });
    reply.status(204);
    return null;
  });
};
