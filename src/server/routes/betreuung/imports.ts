import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { accountParams } from '../../../shared/betreuung/accounts.ts';
import { gParams } from '../../../shared/betreuung/common.ts';
import { importCommit, importList, importMapping, importParams, importPreview, importQuery, importRun } from '../../../shared/betreuung/imports.ts';
import { requireActor } from '../../auth/session.ts';
import { audit } from '../../audit.ts';
import { openGuardianship } from '../../betreuung/access.ts';
import { layoutOf, parseMapped } from '../../betreuung/import/mapping.ts';
import { accountOf, commitRun, previewColumns, previewDto, readBankFile, refresh, requireOwnFile, runDto, runOf, textOfRun, undoRun } from '../../betreuung/import/run.ts';
import { textOf } from '../../betreuung/import/sheet.ts';
import type { Db } from '../../db.ts';
import { putBlob } from '../../files/store.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { acceptRawBytes, bytesOf, uploadName } from '../../http/upload.ts';
import { assertCanAdd } from '../../limits.ts';
import { requirePerson } from '../../policy.ts';

/** Bank files: preview, mapping, commit, undo (design.md §2 and §3.6, L3). The rules live in ../../betreuung/import/. Logs and audit events hold the format and counts, never a name, an amount or the name of the file. */
const tags = ['imports'];
const M = 'ledger';
/** A year of one account is far below this, also as CAMT. */
const MAX_BANK_FILE = 10 * 1024 * 1024;

/** The preview of an account goes with its file: the next upload replaces it, or the person drops it. */
async function dropPreview(tx: Db, accountId: string, importId?: string) {
  const old = await tx.deleteFrom('import_run').where('account_id', '=', accountId).where('status', '=', 'preview').$if(!!importId, (q) => q.where('id', '=', importId!)).returning('file_id').executeTakeFirst();
  if (old) await tx.deleteFrom('file').where('id', '=', old.file_id).execute();
  return !!old;
}

export const importsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  acceptRawBytes(app);

  app.post('/guardianships/:id/accounts/:accountId/imports', { schema: { tags, summary: 'Bankdatei (CSV, XLSX, ODS, CAMT.053) lesen (Body: die Bytes als application/octet-stream, Name im Header X-File-Name); bucht nichts', params: accountParams, consumes: ['application/octet-stream'], response: { 201: importPreview } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const g = await openGuardianship(db, actor, req.params.id, M, 'write');
    const account = await accountOf(db, g.id, req.params.accountId);
    const name = uploadName(req, 'umsaetze.csv');
    const bytes = bytesOf(req.body);
    if (bytes.length > MAX_BANK_FILE) throw new Problem(413, 'too-large', 'Die Datei ist zu groß.', 'Eine Umsatzdatei darf höchstens 10 MB haben. Wähle bei der Bank einen kürzeren Zeitraum.');
    // Everything that can refuse the file comes before anything is stored.
    const parsed = await readBankFile(db, g.organization_id, textOf(bytes));
    if (parsed) await requireOwnFile(db, account, parsed);
    await assertCanAdd(db, actor.organizationId, 'file', bytes.length);
    const sha256 = await putBlob(bytes);
    const run = await db.transaction().execute(async (tx) => {
      const locked = await accountOf(tx, g.id, account.id, true);
      await dropPreview(tx, account.id);
      const child = { organization_id: g.organization_id, guardianship_id: g.id };
      const file = await tx.insertInto('file').values({ ...child, purpose: 'import', name, sha256, size_bytes: bytes.length, mime_type: 'application/octet-stream', uploaded_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      const run = await tx.insertInto('import_run').values({ ...child, account_id: account.id, file_id: file.id, format: 'mapping', created_by: actor.userId, ...(parsed && (await previewColumns(tx, locked, parsed))) }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, g.organization_id, actor, { action: 'import.previewed', entityType: 'import_run', entityId: run.id, guardianshipId: g.id, diff: { format: [null, run.format] } });
      return run;
    });
    reply.status(201);
    return previewDto(db, run, account);
  });

  app.get('/guardianships/:id/imports', { schema: { tags, summary: 'Importe', params: gParams, querystring: importQuery, response: { 200: importList } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const runs = await db.selectFrom('import_run').selectAll().where('guardianship_id', '=', g.id).$if(!!req.query.accountId, (q) => q.where('account_id', '=', req.query.accountId!)).orderBy('created_at', 'desc').execute();
    return Promise.all(runs.map((r) => runDto(db, r)));
  });

  app.get('/guardianships/:id/imports/:importId', { schema: { tags, summary: 'Ein Import, als Vorschau mit Zeilen oder abgeschlossen', params: importParams, response: { 200: z.union([importPreview, importRun]) } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const run = await runOf(db, g.id, req.params.importId);
    return run.status === 'preview' ? previewDto(db, run, await accountOf(db, g.id, run.account_id)) : runDto(db, run);
  });

  app.post('/guardianships/:id/imports/:importId/mapping', { schema: { tags, summary: 'Spalten einer unbekannten Datei zuordnen', params: importParams, body: importMapping, response: { 200: importPreview } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const g = await openGuardianship(db, actor, req.params.id, M, 'write');
    const { remember, name, ...mapping } = req.body;
    return db.transaction().execute(async (tx) => {
      const account = await accountOf(tx, g.id, (await runOf(tx, g.id, req.params.importId)).account_id, true);
      const run = await runOf(tx, g.id, req.params.importId, true);
      if (run.status !== 'preview' || run.format !== 'mapping') throw new Problem(409, 'no-mapping', 'Bei diesem Import gibt es nichts zuzuordnen.', 'Lade die Seite neu, um den Stand zu sehen.');
      const text = await textOfRun(tx, run);
      const parsed = parseMapped(text, mapping);
      await requireOwnFile(tx, account, parsed);
      const { headerHash } = layoutOf(text);
      if (remember && headerHash) {
        const values = { name: name ?? 'Eigene Zuordnung', mapping: JSON.stringify(mapping) };
        await tx.insertInto('import_mapping').values({ organization_id: g.organization_id, header_hash: headerHash, ...values }).onConflict((oc) => oc.columns(['organization_id', 'header_hash']).doUpdateSet(values)).execute();
      }
      const mapped = await tx.updateTable('import_run').set(await previewColumns(tx, account, parsed)).where('id', '=', run.id).returningAll().executeTakeFirstOrThrow();
      return previewDto(tx, mapped, account);
    });
  });

  app.post('/guardianships/:id/imports/:importId/commit', { schema: { tags, summary: 'Vorschau buchen', params: importParams, body: importCommit, response: { 200: importRun } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const g = await openGuardianship(db, actor, req.params.id, M, 'write');
    try {
      const run = await db.transaction().execute((tx) => commitRun(tx, actor, g.id, req.params.importId, req.body));
      return await runDto(db, run);
    } catch (e) {
      // The person sees the new state of the rows at once and can decide again.
      if (e instanceof Problem && e.type === 'preview-outdated') {
        await db.transaction().execute(async (tx) => {
          const account = await accountOf(tx, g.id, (await runOf(tx, g.id, req.params.importId)).account_id, true);
          const { format, covers_from, covers_to, opening_cents, closing_cents, counts, rows } = await refresh(tx, await runOf(tx, g.id, req.params.importId, true), account);
          await tx.updateTable('import_run').set({ format, covers_from, covers_to, opening_cents, closing_cents, counts: typeof counts === 'string' ? counts : JSON.stringify(counts), rows }).where('id', '=', req.params.importId).where('status', '=', 'preview').execute();
        });
      }
      throw e;
    }
  });

  app.post('/guardianships/:id/imports/:importId/undo', { schema: { tags, summary: 'Import als Ganzes zurücknehmen', params: importParams, body: z.object({}).optional(), response: { 200: importRun } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const g = await openGuardianship(db, actor, req.params.id, M, 'write');
    return runDto(db, await db.transaction().execute((tx) => undoRun(tx, actor, g.id, req.params.importId)));
  });

  app.delete('/guardianships/:id/imports/:importId', { schema: { tags, summary: 'Vorschau verwerfen', params: importParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const g = await openGuardianship(db, actor, req.params.id, M, 'write');
    const run = await runOf(db, g.id, req.params.importId);
    if (!(await db.transaction().execute((tx) => dropPreview(tx, run.account_id, run.id)))) throw notFound('Vorschau');
    reply.status(204);
    return null;
  });
};
