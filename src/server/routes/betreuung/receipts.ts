import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import { gParams } from '../../../shared/betreuung/common.ts';
import { entryParams } from '../../../shared/betreuung/entries.ts';
import { entryReceiptsInput, fileQuery, receipt, receiptList, receiptParams, receiptPatch, receiptQuery, receiptUploadQuery, type Receipt } from '../../../shared/betreuung/receipts.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship, type Guardianship } from '../../betreuung/access.ts';
import { readReceipt } from '../../betreuung/images.ts';
import { requireOpenDay } from '../../betreuung/lock.ts';
import type { Db } from '../../db.ts';
import { dropFile, getBlob, putBlob } from '../../files/store.ts';
import { assertIfMatch, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { acceptRawBytes, bytesOf, sendFile, uploadName } from '../../http/upload.ts';
import { assertCanAdd } from '../../limits.ts';
import { requirePerson } from '../../policy.ts';

/** Receipts and their links to bookings (design.md §2, L4). */
const tags = ['receipts'];
const M = 'ledger';

/** Receipts with their bookings. A voided booking no longer counts as a link, but its closed period still holds the receipt. */
async function receiptsOf(tx: Db, g: Guardianship, ids?: string[]): Promise<Receipt[]> {
  if (ids && !ids.length) return [];
  const rows = await tx.selectFrom('receipt as r').innerJoin('file as f', 'f.id', 'r.file_id')
    .select(['r.id', 'r.label', 'r.dated_on', 'r.amount_cents', 'r.whole_year', 'r.created_at', 'r.updated_at', 'f.name', 'f.mime_type', 'f.size_bytes'])
    .where('r.guardianship_id', '=', g.id).$if(!!ids, (q) => q.where('r.id', 'in', ids!)).orderBy('r.created_at', 'desc').orderBy('r.id').execute();
  const links = await tx.selectFrom('entry_receipt as l').innerJoin('ledger_entry as e', 'e.id', 'l.entry_id')
    .select(['l.receipt_id', 'e.id', 'e.account_id', 'e.booked_on', 'e.amount_cents', 'e.status', sql<string | null>`coalesce(e.explanation, e.purpose, e.counterparty)`.as('purpose'), sql<boolean>`ob_is_locked(l.guardianship_id, e.booked_on)`.as('locked')])
    .where('l.guardianship_id', '=', g.id).$if(!!ids, (q) => q.where('l.receipt_id', 'in', ids!)).orderBy('e.booked_on').orderBy('e.position').execute();
  return rows.map((r) => {
    const own = links.filter((l) => l.receipt_id === r.id);
    return {
      id: r.id, version: versionOf(r.updated_at), label: r.label, datedOn: r.dated_on, amountCents: r.amount_cents, wholeYear: r.whole_year,
      fileName: r.name, mimeType: r.mime_type, sizeBytes: Number(r.size_bytes),
      entries: own.filter((l) => l.status !== 'voided').map((l) => ({ id: l.id, accountId: l.account_id, bookedOn: l.booked_on, amountCents: l.amount_cents, purpose: l.purpose })),
      locked: own.some((l) => l.locked), createdAt: r.created_at.toISOString(),
    };
  });
}

const receiptRow = async (tx: Db, g: Guardianship, id: string) => {
  const r = await tx.selectFrom('receipt').selectAll().where('id', '=', id).where('guardianship_id', '=', g.id).forUpdate().executeTakeFirst();
  if (!r) throw notFound('Beleg');
  return r;
};

/** The booking a receipt goes to. The row stays locked, so a void or a second change of its receipts waits. */
async function entryFor(tx: Db, g: Guardianship, id: string) {
  const e = await tx.selectFrom('ledger_entry').select(['id', 'status', 'booked_on', 'receipt_mode', 'no_receipt_reason']).where('id', '=', id).where('guardianship_id', '=', g.id).forUpdate().executeTakeFirst();
  if (!e) throw notFound('Buchung');
  await requireOpenDay(tx, g.id, e.booked_on);
  if (e.status === 'voided') throw new Problem(409, 'entry-voided', 'Diese Buchung ist storniert.', 'Ordne den Beleg der neuen Buchung zu.');
  return e;
}

/** A receipt takes the place of "no receipt because …": both together would contradict each other in the index. */
const reasonGone = async (tx: Db, e: Awaited<ReturnType<typeof entryFor>>) => {
  if (e.receipt_mode !== 'none') return {};
  await tx.updateTable('ledger_entry').set({ receipt_mode: 'open', no_receipt_reason: null }).where('id', '=', e.id).execute();
  return { noReceiptReason: [e.no_receipt_reason, null] };
};

export const receiptsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  acceptRawBytes(app);

  app.get('/guardianships/:id/receipts', { schema: { tags, summary: 'Belege', params: gParams, querystring: receiptQuery, response: { 200: receiptList } } }, async (req) => {
    const g = await openGuardianship(db, requireActor(req), req.params.id, M, 'read');
    const { from, to, unlinked } = req.query;
    const within = (d: string) => (!from || d >= from) && (!to || d <= to);
    // The days are those of the bookings; a receipt without one counts by its own date, else by the day it was added.
    return (await receiptsOf(db, g)).filter((r) => (unlinked === undefined || unlinked === !r.entries.length) && (r.entries.length ? r.entries.some((e) => within(e.bookedOn)) : within(r.datedOn ?? r.createdAt.slice(0, 10))));
  });

  app.post('/guardianships/:id/receipts', { schema: { tags, summary: 'Beleg hochladen (Body: PDF, JPEG, PNG oder WebP als application/octet-stream, Name im Header X-File-Name)', params: gParams, querystring: receiptUploadQuery, consumes: ['application/octet-stream'], response: { 201: receipt } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await openGuardianship(db, actor, req.params.id, M, 'write');
    const { mimeType, bytes } = readReceipt(bytesOf(req.body));
    const name = uploadName(req, undefined);
    await assertCanAdd(db, actor.organizationId, 'file', bytes.length);
    const sha256 = await putBlob(bytes);
    const dto = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const own = { organization_id: actor.organizationId, guardianship_id: g.id };
      const entry = req.query.entryId ? await entryFor(tx, g, req.query.entryId) : null;
      const file = await tx.insertInto('file').values({ ...own, purpose: 'receipt', name, sha256, size_bytes: bytes.length, mime_type: mimeType, uploaded_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      const label = (name.replace(/\.\w{1,5}$/, '').trim() || name).slice(0, 200);
      const r = await tx.insertInto('receipt').values({ ...own, file_id: file.id, label, created_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      if (entry) await tx.insertInto('entry_receipt').values({ ...own, entry_id: entry.id, receipt_id: r.id }).execute();
      await audit(tx, actor.organizationId, actor, { action: 'receipt.created', entityType: 'receipt', entityId: r.id, guardianshipId: req.params.id, diff: { label: [null, label], sha256: [null, sha256], entry: [null, entry?.id ?? null], ...(entry ? await reasonGone(tx, entry) : {}) } });
      return (await receiptsOf(tx, g, [r.id]))[0]!;
    });
    reply.status(201);
    return dto;
  });

  app.patch('/guardianships/:id/receipts/:receiptId', { schema: { tags, summary: 'Beleg ändern (If-Match)', params: receiptParams, body: receiptPatch, response: { 200: receipt } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const before = await receiptRow(tx, g, req.params.receiptId);
      assertIfMatch(req, versionOf(before.updated_at));
      // Its name and its mark "whole year" stand in the index of a finished paper.
      for (const e of await tx.selectFrom('entry_receipt as l').innerJoin('ledger_entry as e', 'e.id', 'l.entry_id').select('e.booked_on').where('l.receipt_id', '=', before.id).execute()) await requireOpenDay(tx, g.id, e.booked_on);
      const b = req.body;
      const diff = diffOf<Record<string, unknown>>(before, { label: b.label, dated_on: b.datedOn, amount_cents: b.amountCents, whole_year: b.wholeYear });
      if (Object.keys(diff).length) {
        await tx.updateTable('receipt').set({ label: b.label, dated_on: b.datedOn, amount_cents: b.amountCents, whole_year: b.wholeYear }).where('id', '=', before.id).execute();
        await audit(tx, actor.organizationId, actor, { action: 'receipt.updated', entityType: 'receipt', entityId: before.id, guardianshipId: req.params.id, diff });
      }
      return (await receiptsOf(tx, g, [before.id]))[0]!;
    });
  });

  app.delete('/guardianships/:id/receipts/:receiptId', { schema: { tags, summary: 'Beleg löschen', params: receiptParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const r = await receiptRow(tx, g, req.params.receiptId);
      // A link into a closed period refuses here (trigger entry_receipt_guard).
      await tx.deleteFrom('receipt').where('id', '=', r.id).execute();
      await dropFile(tx, r.file_id);
      await audit(tx, actor.organizationId, actor, { action: 'receipt.deleted', entityType: 'receipt', entityId: r.id, guardianshipId: req.params.id, diff: { label: [r.label, null] } });
    });
    reply.status(204);
    return null;
  });

  app.get('/guardianships/:id/receipts/:receiptId/file', { schema: { tags, summary: 'Die hochgeladene Datei', params: receiptParams, querystring: fileQuery } }, async (req, reply) => {
    const g = await openGuardianship(db, requireActor(req), req.params.id, M, 'read');
    const f = await db.selectFrom('receipt as r').innerJoin('file as f', 'f.id', 'r.file_id').select(['f.name', 'f.mime_type', 'f.sha256']).where('r.id', '=', req.params.receiptId).where('r.guardianship_id', '=', g.id).executeTakeFirst();
    if (!f) throw notFound('Beleg');
    return sendFile(reply, f, await getBlob(f.sha256), req.query.inline);
  });

  app.put('/guardianships/:id/entries/:entryId/receipts', { schema: { tags, summary: 'Belege einer Buchung festlegen', params: entryParams, body: entryReceiptsInput, response: { 200: receiptList } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const entry = await entryFor(tx, g, req.params.entryId);
      const wanted = [...new Set(req.body.receiptIds)];
      if (wanted.length && (await tx.selectFrom('receipt').select('id').where('guardianship_id', '=', g.id).where('id', 'in', wanted).execute()).length !== wanted.length) throw notFound('Beleg');
      const before = (await tx.selectFrom('entry_receipt').select('receipt_id').where('entry_id', '=', entry.id).execute()).map((l) => l.receipt_id);
      const gone = before.filter((id) => !wanted.includes(id));
      const added = wanted.filter((id) => !before.includes(id));
      if (gone.length) await tx.deleteFrom('entry_receipt').where('entry_id', '=', entry.id).where('receipt_id', 'in', gone).execute();
      if (added.length) await tx.insertInto('entry_receipt').values(added.map((receipt_id) => ({ organization_id: actor.organizationId, guardianship_id: g.id, entry_id: entry.id, receipt_id }))).execute();
      if (gone.length || added.length) await audit(tx, actor.organizationId, actor, { action: 'receipt.linked', entityType: 'ledger_entry', entityId: entry.id, guardianshipId: req.params.id, diff: { receipts: [before, wanted], ...(added.length ? await reasonGone(tx, entry) : {}) } });
      return receiptsOf(tx, g, wanted);
    });
  });
};
