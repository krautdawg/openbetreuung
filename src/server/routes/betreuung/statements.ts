import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import { accountParams } from '../../../shared/betreuung/accounts.ts';
import { gParams } from '../../../shared/betreuung/common.ts';
import { fileQuery } from '../../../shared/betreuung/receipts.ts';
import { coverage, coverageQuery, statement, statementInput, statementList, statementParams, statementPatch, statementQuery, statementUploadQuery, type Statement } from '../../../shared/betreuung/statements.ts';
import { addDays, minDate, periodEnd } from '../../../shared/dates.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship, type Guardianship } from '../../betreuung/access.ts';
import { loadBooks } from '../../betreuung/balance.ts';
import { coverageOf } from '../../betreuung/coverage.ts';
import { requirePdf } from '../../betreuung/images.ts';
import { lockAccounts, requireCash } from '../../betreuung/ledger.ts';
import { requireOpenDay } from '../../betreuung/lock.ts';
import type { Db } from '../../db.ts';
import { dropFile, getBlob, putBlob } from '../../files/store.ts';
import { assertIfMatch, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { acceptRawBytes, bytesOf, sendFile, uploadName } from '../../http/upload.ts';
import { assertCanAdd } from '../../limits.ts';
import { requirePerson } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** What the bank says: statements as PDF, typed balances, cash counts, coverage (design.md §2, L4). */
const tags = ['statements'];
const M = 'ledger';

const invalid = (field: string, message: string) => new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field, message }] });

const select = (tx: Db, g: Guardianship) =>
  tx.selectFrom('account_statement as s').leftJoin('file as f', 'f.id', 's.file_id').selectAll('s').select(['f.name', 'f.size_bytes', sql<boolean>`ob_is_locked(s.guardianship_id, s.covers_to)`.as('locked')]).where('s.guardianship_id', '=', g.id).orderBy('s.covers_to', 'desc').orderBy('s.created_at', 'desc');
type Row = Awaited<ReturnType<ReturnType<typeof select>['execute']>>[number];
const toDto = (s: Row): Statement => ({
  id: s.id, version: versionOf(s.updated_at), accountId: s.account_id, source: s.source, coversFrom: s.covers_from, coversTo: s.covers_to, openingCents: s.opening_cents, closingCents: s.closing_cents,
  fileName: s.name, sizeBytes: s.size_bytes === null ? null : Number(s.size_bytes), locked: s.locked, createdAt: s.created_at.toISOString(),
});
const one = async (tx: Db, g: Guardianship, id: string) => toDto(await select(tx, g).where('s.id', '=', id).executeTakeFirstOrThrow());

async function accountFor(tx: Db, g: Guardianship, id: string) {
  const a = await tx.selectFrom('money_account').select(['id', 'kind']).where('id', '=', id).where('guardianship_id', '=', g.id).executeTakeFirst();
  if (!a) throw notFound('Konto');
  return a;
}

/** A balance of a day that is not over is no balance. */
async function requirePast(tx: Db, g: Guardianship, field: string, day: string) {
  if (day > (await orgToday(tx, g.organization_id))) throw invalid(field, 'Dieser Tag liegt in der Zukunft.');
}

/** The row to change. What an import read from the bank's file goes only with the import. */
async function changeable(tx: Db, g: Guardianship, id: string) {
  const account = await tx.selectFrom('account_statement').select('account_id').where('id', '=', id).where('guardianship_id', '=', g.id).executeTakeFirst();
  if (account) await lockAccounts(tx, [account.account_id]);
  const s = await tx.selectFrom('account_statement').selectAll().where('id', '=', id).where('guardianship_id', '=', g.id).forUpdate().executeTakeFirst();
  if (!s) throw notFound('Kontoauszug');
  if (s.source === 'import') throw new Problem(409, 'from-import', 'Dieser Bestand stammt aus einer Importdatei.', 'Er bleibt, wie die Bank ihn geliefert hat. Nimm den Import zurück, wenn er falsch ist.');
  await requireOpenDay(tx, g.id, s.covers_to);
  return s;
}

export const statementsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  acceptRawBytes(app);

  app.get('/guardianships/:id/statements', { schema: { tags, summary: 'Kontoauszüge und eingetragene Bestände', params: gParams, querystring: statementQuery, response: { 200: statementList } } }, async (req) => {
    const g = await openGuardianship(db, requireActor(req), req.params.id, M, 'read');
    const { accountId } = req.query;
    if (accountId) await accountFor(db, g, accountId);
    return (await select(db, g).$if(!!accountId, (q) => q.where('s.account_id', '=', accountId!)).execute()).map(toDto);
  });

  app.post('/guardianships/:id/statements', { schema: { tags, summary: 'Bestand laut Kontoauszug oder gezählte Barkasse eintragen', params: gParams, body: statementInput, response: { 201: statement } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const dto = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const a = await accountFor(tx, g, b.accountId);
      if (b.source === 'count' && a.kind !== 'cash') throw invalid('source', 'Gezählt wird nur eine Barkasse.');
      if (a.kind === 'cash' && b.closingCents < 0) throw invalid('closingCents', 'In einer Kasse liegen nie weniger als 0,00 €.');
      await requirePast(tx, g, 'on', b.on);
      await requireOpenDay(tx, g.id, b.on);
      // Nobody prints a balance for a cash box: whatever is entered for it was counted.
      await lockAccounts(tx, [a.id]);
      const s = await tx.insertInto('account_statement').values({ organization_id: actor.organizationId, guardianship_id: g.id, account_id: a.id, source: a.kind === 'cash' ? 'count' : 'typed', covers_to: b.on, closing_cents: b.closingCents }).returning('id').executeTakeFirstOrThrow();
      // The balance of the day before the first booking is the opening of the cash box.
      await requireCash(tx, g.id, [a.id]);
      const dto = await one(tx, g, s.id);
      await audit(tx, actor.organizationId, actor, { action: 'statement.created', entityType: 'account_statement', entityId: s.id, guardianshipId: req.params.id, diff: { account: [null, a.id], source: [null, dto.source], on: [null, b.on], closingCents: [null, b.closingCents] } });
      return dto;
    });
    reply.status(201);
    return dto;
  });

  app.post('/guardianships/:id/accounts/:accountId/statements', { schema: { tags, summary: 'Kontoauszug der Bank hochladen (Body: PDF als application/octet-stream, Name im Header X-File-Name)', params: accountParams, querystring: statementUploadQuery, consumes: ['application/octet-stream'], response: { 201: statement } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await accountFor(db, await openGuardianship(db, actor, req.params.id, M, 'write'), req.params.accountId);
    const { coversFrom, coversTo, closingCents } = req.query;
    if (coversFrom > coversTo) throw invalid('coversTo', 'Der letzte Tag liegt vor dem ersten.');
    const bytes = bytesOf(req.body);
    requirePdf(bytes);
    const name = uploadName(req, undefined);
    await assertCanAdd(db, actor.organizationId, 'file', bytes.length);
    const sha256 = await putBlob(bytes);
    const dto = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const a = await accountFor(tx, g, req.params.accountId);
      if (a.kind === 'cash') throw new Problem(409, 'no-bank', 'Eine Barkasse hat keinen Kontoauszug.', 'Trag stattdessen ein, was Du gezählt hast.');
      await requirePast(tx, g, 'coversTo', coversTo);
      await requireOpenDay(tx, g.id, coversTo);
      const own = { organization_id: actor.organizationId, guardianship_id: g.id };
      const file = await tx.insertInto('file').values({ ...own, purpose: 'statement', name, sha256, size_bytes: bytes.length, mime_type: 'application/pdf', uploaded_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      const s = await tx.insertInto('account_statement').values({ ...own, account_id: a.id, source: 'statement', covers_from: coversFrom, covers_to: coversTo, closing_cents: closingCents, file_id: file.id }).returning('id').executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'statement.created', entityType: 'account_statement', entityId: s.id, guardianshipId: req.params.id, diff: { account: [null, a.id], source: [null, 'statement'], coversFrom: [null, coversFrom], coversTo: [null, coversTo], closingCents: [null, closingCents], sha256: [null, sha256] } });
      return one(tx, g, s.id);
    });
    reply.status(201);
    return dto;
  });

  app.get('/guardianships/:id/statements/coverage', { schema: { tags, summary: 'Tage eines Zeitraums ohne Kontoauszug, je Konto', params: gParams, querystring: coverageQuery, response: { 200: coverage } } }, async (req) => {
    const g = await openGuardianship(db, requireActor(req), req.params.id, M, 'read');
    const today = await orgToday(db, g.organization_id);
    const { periodId } = req.query;
    const periods = await db.selectFrom('reporting_period_range').select(['id', 'starts_on', 'ends_on']).where('guardianship_id', '=', g.id).orderBy('ends_on').execute();
    // Without a choice: the period being worked on, that is an open correction or the oldest one no paper has closed.
    const period = periodId ? periods.find((p) => p.id === periodId) : (periods.find((p) => p.ends_on === g.correcting_to) ?? periods.find((p) => p.starts_on <= today && (g.locked_through === null || p.ends_on > g.locked_through)));
    if (periodId && !period) throw notFound('Zeitraum');
    const from = period?.starts_on ?? g.books_from ?? today;
    // The bank prints a month when it is over: the running one is not missing yet.
    const to = minDate(period?.ends_on ?? today, today === periodEnd(today, 1) ? today : addDays(`${today.slice(0, 8)}01`, -1));
    return { from, to, accounts: to < from ? [] : coverageOf(await loadBooks(db, g.id), { from, to }) };
  });

  app.patch('/guardianships/:id/statements/:statementId', { schema: { tags, summary: 'Zeitraum oder Bestand ändern (If-Match)', params: statementParams, body: statementPatch, response: { 200: statement } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const before = await changeable(tx, g, req.params.statementId);
      assertIfMatch(req, versionOf(before.updated_at));
      const b = req.body;
      if (b.coversFrom && before.source !== 'statement') throw invalid('coversFrom', 'Nur ein Kontoauszug der Bank deckt einen Zeitraum ab.');
      if (b.closingCents !== undefined && b.closingCents < 0 && before.source === 'count') throw invalid('closingCents', 'In einer Kasse liegen nie weniger als 0,00 €.');
      const [from, to] = [b.coversFrom ?? before.covers_from, b.coversTo ?? before.covers_to];
      if (from && from > to) throw invalid('coversTo', 'Der letzte Tag liegt vor dem ersten.');
      if (b.coversTo) await requirePast(tx, g, 'coversTo', to);
      await requireOpenDay(tx, g.id, to);
      const values = { covers_from: b.coversFrom, covers_to: b.coversTo, closing_cents: b.closingCents };
      const diff = diffOf<Record<string, unknown>>(before, values);
      if (Object.keys(diff).length) {
        await tx.updateTable('account_statement').set(values).where('id', '=', before.id).execute();
        await requireCash(tx, g.id, [before.account_id]);
        await audit(tx, actor.organizationId, actor, { action: 'statement.updated', entityType: 'account_statement', entityId: before.id, guardianshipId: req.params.id, diff });
      }
      return one(tx, g, before.id);
    });
  });

  app.delete('/guardianships/:id/statements/:statementId', { schema: { tags, summary: 'Kontoauszug oder Bestand löschen', params: statementParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const s = await changeable(tx, g, req.params.statementId);
      await tx.deleteFrom('account_statement').where('id', '=', s.id).execute();
      await requireCash(tx, g.id, [s.account_id]);
      if (s.file_id) await dropFile(tx, s.file_id);
      await audit(tx, actor.organizationId, actor, { action: 'statement.deleted', entityType: 'account_statement', entityId: s.id, guardianshipId: req.params.id, diff: { account: [s.account_id, null], coversTo: [s.covers_to, null], closingCents: [s.closing_cents, null] } });
    });
    reply.status(204);
    return null;
  });

  app.get('/guardianships/:id/statements/:statementId/file', { schema: { tags, summary: 'Der Kontoauszug, Byte für Byte wie von der Bank', params: statementParams, querystring: fileQuery } }, async (req, reply) => {
    const g = await openGuardianship(db, requireActor(req), req.params.id, M, 'read');
    const f = await db.selectFrom('account_statement as s').innerJoin('file as f', 'f.id', 's.file_id').select(['f.name', 'f.mime_type', 'f.sha256']).where('s.id', '=', req.params.statementId).where('s.guardianship_id', '=', g.id).executeTakeFirst();
    if (!f) throw notFound('Kontoauszug');
    return sendFile(reply, f, await getBlob(f.sha256), req.query.inline);
  });
};
