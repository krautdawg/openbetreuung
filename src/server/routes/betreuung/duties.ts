import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { gParams, rangeQuery } from '../../../shared/betreuung/common.ts';
import { betreuungSettings, betreuungSettingsPatch, duty, dutyList, dutyMarkInput, dutyParams, ownDutyInput } from '../../../shared/betreuung/duties.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship } from '../../betreuung/access.ts';
import { calendarOf } from '../../betreuung/calendar.ts';
import { dutiesFor } from '../../betreuung/duties.ts';
import { REMINDER_DEFAULTS } from '../../betreuung/reminders.ts';
import type { Db } from '../../db.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { requirePermission, requirePerson, requireStepUp } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Deadlines, own duties, calendar file, settings of reminders and agent access (design.md §2 and §3.2, L1). */
const tags = ['duties'];
const M = 'guardianships';
const invalid = (field: string, message: string) => new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field, message }] });

async function readSettings(tx: Db, organizationId: string, lock = false) {
  const s = await tx.selectFrom('betreuung_settings').selectAll().where('organization_id', '=', organizationId).$if(lock, (q) => q.forUpdate()).executeTakeFirst();
  return {
    version: s ? versionOf(s.updated_at as Date) : '0',
    agentsEnabled: !!s?.agents_enabled_at,
    agentsEnabledAt: s?.agents_enabled_at ? new Date(s.agents_enabled_at).toISOString() : null,
    reminderMail: s?.reminder_mail ?? REMINDER_DEFAULTS.reminder_mail,
    reminderDays: s?.reminder_days ?? REMINDER_DEFAULTS.reminder_days,
  };
}

export const dutiesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/guardianships/:id/duties', { schema: { tags, summary: 'Fristen mit Quelle und Herkunft', params: gParams, querystring: rangeQuery, response: { 200: dutyList } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const { from, to } = req.query;
    return (await dutiesFor(db, g.id, await orgToday(db, actor.organizationId))).filter((d) => (!from || d.dueOn >= from) && (!to || d.dueOn <= to));
  });

  app.put('/guardianships/:id/duties/:ruleKey/:occurrence', { schema: { tags, summary: 'Zu einer Frist festhalten: Datum des Gerichts, Notiz, erledigt oder nicht nötig', params: dutyParams, body: dutyMarkInput, response: { 200: duty } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { ruleKey, occurrence } = req.params;
    const b = req.body;
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      const today = await orgToday(tx, actor.organizationId);
      const find = async () => (await dutiesFor(tx, g.id, today)).find((d) => d.ruleKey === ruleKey && d.occurrence === occurrence);
      const before = await find();
      if (!before) throw notFound('Frist');
      if (ruleKey === 'own' && !b.courtDueOn) throw invalid('courtDueOn', 'Eine eigene Frist braucht ein Datum.');
      if (b.doneOn && b.doneOn > today) throw invalid('doneOn', 'Erledigt sein kann eine Frist nicht erst in der Zukunft.');
      const values = { court_due_on: b.courtDueOn, court_letter_on: b.courtLetterOn, note: b.note || null, done_on: b.doneOn, not_needed_reason: b.notNeededReason };
      const row = () => tx.selectFrom('duty_mark').selectAll().where('guardianship_id', '=', g.id).where('rule_key', '=', ruleKey).where('occurrence', '=', occurrence);
      const old = await row().executeTakeFirst();
      const empty = { court_due_on: null, court_letter_on: null, note: null, done_on: null, not_needed_reason: null };
      const diff = diffOf((old ?? empty) as Record<string, unknown>, values);
      if (Object.keys(diff).length) {
        if (Object.values(values).every((v) => v === null)) await tx.deleteFrom('duty_mark').where('id', '=', old!.id).execute();
        else if (old) await tx.updateTable('duty_mark').set(values).where('id', '=', old.id).execute();
        else await tx.insertInto('duty_mark').values({ organization_id: g.organization_id, guardianship_id: g.id, rule_key: ruleKey, occurrence, ...values }).execute();
        await audit(tx, actor.organizationId, actor, { action: 'duty.updated', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff: { duty: [null, `${ruleKey} ${occurrence}`], ...diff } });
      }
      return (await find())!;
    });
  });

  app.post('/guardianships/:id/duties', { schema: { tags, summary: 'Eigene Frist anlegen', params: gParams, body: ownDutyInput, response: { 201: duty } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { title, dueOn, note } = req.body;
    const created = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const id = randomUUID();
      await tx.insertInto('duty_mark').values({ id, organization_id: g.organization_id, guardianship_id: g.id, rule_key: 'own', occurrence: id, title, court_due_on: dueOn, note: note || null }).execute();
      await audit(tx, actor.organizationId, actor, { action: 'duty.created', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff: { title: [null, title], dueOn: [null, dueOn] } });
      return (await dutiesFor(tx, g.id, await orgToday(tx, actor.organizationId))).find((d) => d.id === id)!;
    });
    reply.status(201);
    return created;
  });

  app.delete('/guardianships/:id/duties/:dutyId', { schema: { tags, summary: 'Eigene Frist löschen', params: gParams.extend({ dutyId: z.uuid() }), response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const gone = await tx.deleteFrom('duty_mark').where('id', '=', req.params.dutyId).where('guardianship_id', '=', g.id).where('rule_key', '=', 'own').returning(['title', 'court_due_on']).executeTakeFirst();
      if (!gone) throw notFound('Frist');
      await audit(tx, actor.organizationId, actor, { action: 'duty.deleted', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff: { title: [gone.title, null], dueOn: [gone.court_due_on, null] } });
    });
    reply.status(204);
    return null;
  });

  app.get('/guardianships/:id/calendar.ics', { schema: { tags, summary: 'Offene Fristen als Kalenderdatei mit neutralen Titeln', params: gParams } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const file = calendarOf(g.id, await dutiesFor(db, g.id, await orgToday(db, actor.organizationId)), req.uiLang);
    return reply.header('content-type', 'text/calendar; charset=utf-8').header('content-disposition', 'attachment; filename="Fristen.ics"').header('cache-control', 'private, no-store').send(file);
  });

  app.get('/betreuung-settings', { schema: { tags, summary: 'Einstellungen: Zugriff für Agenten, Erinnerungen', response: { 200: betreuungSettings } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePermission(actor, M, 'read');
    const s = await readSettings(db, actor.organizationId);
    setETag(reply, s.version);
    return s;
  });

  app.patch('/betreuung-settings', { schema: { tags, summary: 'Zugriff für Agenten oder Erinnerungen ändern (If-Match)', body: betreuungSettingsPatch, response: { 200: betreuungSettings } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, 'settings', 'write');
    requireStepUp(actor);
    const { agentsEnabled, reminderMail, reminderDays } = req.body;
    const s = await db.transaction().execute(async (tx) => {
      const before = await readSettings(tx, actor.organizationId, true);
      assertIfMatch(req, before.version);
      const values = {
        ...(agentsEnabled === undefined || agentsEnabled === before.agentsEnabled ? {} : { agents_enabled_at: agentsEnabled ? new Date() : null, agents_enabled_by: agentsEnabled ? actor.userId : null }),
        ...(reminderMail === undefined ? {} : { reminder_mail: reminderMail }),
        ...(reminderDays === undefined ? {} : { reminder_days: [...new Set(reminderDays)].sort((a, b) => b - a) }),
      };
      if (Object.keys(values).length) await tx.insertInto('betreuung_settings').values({ organization_id: actor.organizationId, ...values }).onConflict((oc) => oc.column('organization_id').doUpdateSet(values)).execute();
      const after = await readSettings(tx, actor.organizationId);
      const flat = (x: typeof after) => ({ agentsEnabled: x.agentsEnabled, reminderMail: x.reminderMail, reminderDays: x.reminderDays.join(', ') });
      const diff = diffOf(flat(before), flat(after));
      if (Object.keys(diff).length) await audit(tx, actor.organizationId, actor, { action: 'betreuung_settings.updated', entityType: 'betreuung_settings', entityId: actor.organizationId, diff });
      return after;
    });
    setETag(reply, s.version);
    return s;
  });
};
