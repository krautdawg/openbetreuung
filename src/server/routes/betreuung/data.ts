import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import { gParams } from '../../../shared/betreuung/common.ts';
import { deleteInput, deletionCheck, exportParams, exportQuery } from '../../../shared/betreuung/data.ts';
import type { UiLang } from '../../../shared/lang.ts';
import { audit } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship } from '../../betreuung/access.ts';
import { deletionCheckOf, liveExports } from '../../betreuung/deletion.ts';
import type { GuardianshipExportParams } from '../../betreuung/exportJob.ts';
import { getBlob } from '../../files/store.ts';
import { anonymise, recordErasureFile } from '../../gdpr/service.ts';
import { conflict, forbidden, notFound, Problem, problemText } from '../../http/problem.ts';
import { sendFile } from '../../http/upload.ts';
import { isAdmin, requirePerson, requireStepUp } from '../../policy.ts';
import { jobDto, jobSchema } from '../jobs.ts';

/** Export and deletion of one guardianship (design.md §2 and §3.9, L3). They work on a closed one too. */
const tags = ['data'];
const M = 'exports';

export const dataRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  /** The reasons in the language of the page: they are shown one by one. */
  const translated = (lang: UiLang | undefined, blockers: string[]) => blockers.map((b) => problemText(lang ?? 'de', b));

  app.post('/guardianships/:id/export', { schema: { tags, summary: 'Export einer Betreuung starten (ZIP mit Papieren, Dateien und Daten; 7 Tage abrufbar)', params: gParams, body: z.object({}).optional(), response: { 202: jobSchema } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openGuardianship(db, actor, req.params.id, M, 'write', { closedOk: true });
    requireStepUp(actor);
    const running = await db.selectFrom('job').select('id').where('organization_id', '=', actor.organizationId).where('kind', '=', 'guardianship_export').where('status', 'in', ['queued', 'running']).where(sql`params ->> 'guardianshipId'`, '=', req.params.id).executeTakeFirst();
    if (running) throw conflict('Diese Aufgabe läuft schon. Warte, bis sie fertig ist.');
    const params: GuardianshipExportParams = { guardianshipId: req.params.id };
    const job = await db.insertInto('job').values({ organization_id: actor.organizationId, kind: 'guardianship_export', params: JSON.stringify(params), created_by: actor.userId }).returningAll().executeTakeFirstOrThrow();
    reply.status(202);
    return jobDto(job);
  });

  app.get('/guardianships/:id/export/:fileId', { schema: { tags, summary: 'Fertigen Export herunterladen (jeder Abruf wird protokolliert)', params: exportParams, querystring: exportQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openGuardianship(db, actor, req.params.id, M, 'write', { closedOk: true });
    requireStepUp(actor);
    const f = await liveExports(db, req.params.id).where('id', '=', req.params.fileId).executeTakeFirst();
    if (!f) throw notFound('Export');
    // A plain link cannot ask for the second factor: the page asks here first, then the browser fetches the file.
    if (req.query.check) return { ready: true };
    const bytes = await getBlob(f.sha256);
    await audit(db, actor.organizationId, actor, { action: 'export.guardianship_downloaded', entityType: 'file', entityId: f.id, guardianshipId: req.params.id });
    return sendFile(reply, { name: f.name, mime_type: 'application/zip' }, bytes);
  });

  app.get('/guardianships/:id/deletion-check', { schema: { tags, summary: 'Was bei einer Löschung verschwindet und was noch dagegen spricht', params: gParams, response: { 200: deletionCheck } } }, async (req) => {
    const actor = requireActor(req);
    await openGuardianship(db, actor, req.params.id, M, 'read');
    const check = await deletionCheckOf(db, req.params.id);
    return { ...check, blockers: translated(req.uiLang, check.blockers) };
  });

  app.post('/guardianships/:id/delete', { schema: { tags, summary: 'Betreuung mit allen Daten und Dateien löschen; der Name der Person wird zur Bestätigung eingetippt', params: gParams, body: deleteInput, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const g = await openGuardianship(db, actor, req.params.id, M, 'write', { closedOk: true });
    if (!isAdmin(actor)) throw forbidden('admin');
    requireStepUp(actor);
    await db.transaction().execute(async (tx) => {
      // Person first, as anonymise() and the Art. 17 route lock it; then the guardianship, so no paper is finished meanwhile.
      await tx.selectFrom('person').select('id').where('id', '=', g.person_id).forUpdate().executeTakeFirstOrThrow();
      await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true, closedOk: true });
      const { personName, blockers } = await deletionCheckOf(tx, req.params.id);
      if (blockers.length) throw new Problem(409, 'deletion-blocked', 'Diese Betreuung lässt sich noch nicht löschen.', translated(req.uiLang, blockers).join(' '), { blockers: translated(req.uiLang, blockers) });
      const same = (v: string) => v.normalize('NFC').replace(/\s+/g, ' ').trim();
      if (same(req.body.confirmName) !== same(personName)) throw new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field: 'confirmName', message: 'Der Name stimmt nicht überein. Es wurde nichts gelöscht.' }] });
      await anonymise(tx, actor.organizationId, g.person_id);
      await audit(tx, actor.organizationId, actor, { action: 'guardianship.deleted', entityType: 'guardianship', entityId: req.params.id, guardianshipId: req.params.id });
    });
    // The database log is authoritative; a failed append is repaired at the next start.
    await recordErasureFile(actor.organizationId, g.person_id).catch((err) => req.log.error({ err }, 'erasure file append failed'));
    reply.status(204);
    return null;
  });
};
