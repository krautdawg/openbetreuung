import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { confirmed, gParams, idList } from '../../../shared/betreuung/common.ts';
import { contact, contactInput, contactList, contactParams, contactPatch, contactQuery, type Contact } from '../../../shared/betreuung/contacts.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship } from '../../betreuung/access.ts';
import { isAgent } from '../../betreuung/agentGate.ts';
import type { Db } from '../../db.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { requirePerson } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Contact notes for the yearly report (design.md §2, L1). An agent writes proposals only; they count once a person confirms them. */
const tags = ['contacts'];
const M = 'guardianships';
/** A note may hold what the person said or how they are: the log says that it changed, not what it says. */
const MASKED = new Set(['note']);

const contacts = (tx: Db, guardianshipId: string) =>
  tx.selectFrom('contact_note as c').leftJoin('app_user as u', 'u.id', 'c.created_by').selectAll('c').select('u.name as author').where('c.guardianship_id', '=', guardianshipId);
type Row = Awaited<ReturnType<ReturnType<typeof contacts>['executeTakeFirstOrThrow']>>;
const toDto = (c: Row): Contact => ({
  id: c.id, version: versionOf(c.updated_at as Date), happenedOn: c.happened_on, kind: c.kind, place: c.place, minutes: c.minutes, note: c.note,
  status: c.status, viaAgent: c.via_agent, createdBy: c.author, createdAt: (c.created_at as Date).toISOString(),
});

async function notFuture(tx: Db, organizationId: string, day: string | undefined) {
  if (day && day > (await orgToday(tx, organizationId))) throw new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field: 'happenedOn', message: 'Ein Kontakt kann nicht in der Zukunft liegen.' }] });
}
const columnsOf = (b: z.output<typeof contactPatch>) => ({ happened_on: b.happenedOn, kind: b.kind, place: b.place, minutes: b.minutes, note: b.note });

export const contactsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/guardianships/:id/contacts', { schema: { tags, summary: 'Kontakte mit der betreuten Person', params: gParams, querystring: contactQuery, response: { 200: contactList } } }, async (req) => {
    const g = await openGuardianship(db, requireActor(req), req.params.id, M, 'read');
    const { from, to, status } = req.query;
    const rows = await contacts(db, g.id)
      .$if(!!from, (q) => q.where('c.happened_on', '>=', from!))
      .$if(!!to, (q) => q.where('c.happened_on', '<=', to!))
      .$if(!!status, (q) => q.where('c.status', '=', status!))
      .orderBy('c.happened_on', 'desc').orderBy('c.created_at', 'desc').execute();
    return rows.map(toDto);
  });

  app.post('/guardianships/:id/contacts', { schema: { tags, summary: 'Kontakt eintragen; von einem Agenten als Vorschlag', params: gParams, body: contactInput, response: { 201: contact } } }, async (req, reply) => {
    const actor = requireActor(req);
    const agent = isAgent(actor);
    const dto = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      await notFuture(tx, actor.organizationId, req.body.happenedOn);
      const { happenedOn, kind, place, minutes, note } = req.body;
      const values = { happened_on: happenedOn, kind, place, minutes, note };
      const { id } = await tx.insertInto('contact_note').values({ ...values, organization_id: g.organization_id, guardianship_id: g.id, status: agent ? 'proposed' : 'confirmed', via_agent: agent, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: agent ? 'contact.proposed' : 'contact.created', entityType: 'contact_note', entityId: id, guardianshipId: req.params.id, diff: diffOf({} as Record<string, unknown>, values, MASKED) });
      return toDto(await contacts(tx, g.id).where('c.id', '=', id).executeTakeFirstOrThrow());
    });
    setETag(reply, dto.version);
    reply.status(201);
    return dto;
  });

  app.patch('/guardianships/:id/contacts/:contactId', { schema: { tags, summary: 'Kontakt ändern (If-Match); ein Agent nur seinen offenen Vorschlag', params: contactParams, body: contactPatch, response: { 200: contact } } }, async (req, reply) => {
    const actor = requireActor(req);
    const dto = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const c = await tx.selectFrom('contact_note').selectAll().where('id', '=', req.params.contactId).where('guardianship_id', '=', g.id).forUpdate().executeTakeFirst();
      if (!c) throw notFound('Kontakt');
      if (!(c.status === 'proposed' && c.via_agent)) requirePerson(actor);
      assertIfMatch(req, versionOf(c.updated_at as Date));
      await notFuture(tx, actor.organizationId, req.body.happenedOn);
      const values = columnsOf(req.body);
      const diff = diffOf(c as Record<string, unknown>, values, MASKED);
      if (Object.keys(diff).length) {
        await tx.updateTable('contact_note').set(values).where('id', '=', c.id).execute();
        await audit(tx, actor.organizationId, actor, { action: 'contact.updated', entityType: 'contact_note', entityId: c.id, guardianshipId: req.params.id, diff });
      }
      return toDto(await contacts(tx, g.id).where('c.id', '=', c.id).executeTakeFirstOrThrow());
    });
    setETag(reply, dto.version);
    return dto;
  });

  app.delete('/guardianships/:id/contacts/:contactId', { schema: { tags, summary: 'Kontakt löschen', params: contactParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const gone = await tx.deleteFrom('contact_note').where('id', '=', req.params.contactId).where('guardianship_id', '=', g.id).returning(['id', 'happened_on', 'kind']).executeTakeFirst();
      if (!gone) throw notFound('Kontakt');
      await audit(tx, actor.organizationId, actor, { action: 'contact.deleted', entityType: 'contact_note', entityId: gone.id, guardianshipId: req.params.id, diff: { happened_on: [gone.happened_on, null], kind: [gone.kind, null] } });
    });
    reply.status(204);
    return null;
  });

  app.post('/guardianships/:id/contacts/confirm', { schema: { tags, summary: 'Vorgeschlagene Kontakte bestätigen', params: gParams, body: idList, response: { 200: confirmed } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const rows = await tx.updateTable('contact_note').set({ status: 'confirmed' }).where('guardianship_id', '=', g.id).where('id', 'in', req.body.ids).where('status', '=', 'proposed').returning('id').execute();
      for (const { id } of rows) await audit(tx, actor.organizationId, actor, { action: 'contact.confirmed', entityType: 'contact_note', entityId: id, guardianshipId: req.params.id });
      return { confirmed: rows.length };
    });
  });
};
