import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import { confirmed, gParams, idList } from '../../../shared/betreuung/common.ts';
import { entry, entryCorrected, entryCorrection, entryDetail, entryInput, entryPage, entryParams, entryPatch, entryQuery, selfWithdrawalQuery, transfer, transferInput, transferParams, transferSuggestions, voidInput } from '../../../shared/betreuung/entries.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship, type Guardianship } from '../../betreuung/access.ts';
import { isAgent } from '../../betreuung/agentGate.ts';
import { loadBooks, type Entry } from '../../betreuung/balance.ts';
import { entryGaps, entryViews, invalid, lockAccounts, requireCash } from '../../betreuung/ledger.ts';
import { requireOpenDay } from '../../betreuung/lock.ts';
import { refusalOf } from '../../betreuung/refusals.ts';
import { unlinkedTransfers } from '../../betreuung/transfers.ts';
import type { Db } from '../../db.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { cashReceiptPdf } from '../../pdf/cashReceipt.ts';
import { selfWithdrawalPdf } from '../../pdf/selfWithdrawal.ts';
import { requirePerson } from '../../policy.ts';

/** Bookings, transfers and the two cash papers (design.md §2, lane L2). An agent writes proposals only. */
const tags = ['entries'];
const M = 'ledger';
const PAGE = 200;

/** "Without a receipt" and "there is none, because …" cannot both be true. */
function receiptAnswer(mode: Entry['receipt_mode'], reason: string | null | undefined) {
  if (mode === 'none' && !reason) throw invalid('noReceiptReason', 'Bitte kurz sagen, warum es keinen Beleg gibt.');
  return { receipt_mode: mode, no_receipt_reason: mode === 'none' ? reason! : null };
}
/** `date_position`: position orders the bookings of one day. */
function readCursor(cursor: string) {
  const [, day, position] = /^(\d{4}-\d{2}-\d{2})_(\d+)$/.exec(cursor) ?? [];
  if (!day || !position) throw invalid('cursor', 'Diese Seite der Liste gibt es nicht.');
  return { day, position: Number(position) };
}
/** "12,50" also finds the amount, whatever its sign. */
const amountIn = (q: string) => (/^\d{1,9}([.,]\d{2})?$/.test(q) ? Math.round(Number(q.replace(',', '.')) * 100) : null);
const pdf = (name: string) => ({ 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${name}.pdf"`, 'cache-control': 'private, no-store' });

export const entriesRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  async function row(tx: Db, g: Guardianship, id: string): Promise<Entry> {
    const e = await tx.selectFrom('ledger_entry').selectAll().where('id', '=', id).where('guardianship_id', '=', g.id).forUpdate().executeTakeFirst();
    if (!e) throw notFound('Buchung');
    return e;
  }
  const one = async (tx: Db, g: Guardianship, id: string) => (await entryViews(tx, g, [await tx.selectFrom('ledger_entry').selectAll().where('id', '=', id).executeTakeFirstOrThrow()]))[0]!;
  const fixed = async (tx: Db, g: Guardianship) => (await refusalOf(tx, 'entry_fixed', g.id))!;
  const accountOf = async (tx: Db, g: Guardianship, id: string) => {
    const a = await tx.selectFrom('money_account').selectAll().where('id', '=', id).where('guardianship_id', '=', g.id).executeTakeFirst();
    if (!a) throw notFound('Konto');
    return a;
  };
  const personName = async (g: Guardianship) => {
    const p = await db.selectFrom('person').select(['first_name', 'last_name']).where('id', '=', g.person_id).executeTakeFirstOrThrow();
    return [p.first_name, p.last_name].filter(Boolean).join(' ');
  };
  const transferView = async (tx: Db, id: string) => {
    const t = await tx.selectFrom('transfer as t').innerJoin('ledger_entry as o', 'o.id', 't.out_entry_id').innerJoin('ledger_entry as i', 'i.id', 't.in_entry_id')
      .select(['t.id', 't.out_entry_id', 't.in_entry_id', 't.date_note', 'i.amount_cents', 'o.booked_on as out_on', 'i.booked_on as in_on']).where('t.id', '=', id).executeTakeFirstOrThrow();
    return { id: t.id, outEntryId: t.out_entry_id, inEntryId: t.in_entry_id, amountCents: t.amount_cents, outOn: t.out_on, inOn: t.in_on, dateNote: t.date_note };
  };

  app.get('/guardianships/:id/entries', { schema: { tags, summary: 'Buchungen mit laufendem Bestand', params: gParams, querystring: entryQuery, response: { 200: entryPage } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const { accountId, from, to, status, q, open, cursor } = req.query;
    if (accountId) await accountOf(db, g, accountId);
    const books = await loadBooks(db, g.id);
    let query = db.selectFrom('ledger_entry').selectAll().where('guardianship_id', '=', g.id);
    if (accountId) query = query.where('account_id', '=', accountId);
    if (from) query = query.where('booked_on', '>=', from);
    if (to) query = query.where('booked_on', '<=', to);
    if (status) query = query.where('status', '=', status);
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      const cents = amountIn(q);
      query = query.where((eb) => eb.or([eb('counterparty', 'ilike', like), eb('purpose', 'ilike', like), eb('explanation', 'ilike', like), ...(cents === null ? [] : [eb('amount_cents', 'in', [cents, -cents])])]));
    }
    if (open) {
      const gaps = await entryGaps(db, g, books);
      const ids = [...new Set((open.split(',') as (keyof typeof gaps)[]).flatMap((k) => gaps[k]))];
      query = query.where((eb) => eb('id', '=', eb.fn.any(eb.val(ids))));
    }
    if (cursor) {
      const c = readCursor(cursor);
      query = query.where((eb) => eb.or([eb('booked_on', '>', c.day), eb.and([eb('booked_on', '=', c.day), eb('position', '>', c.position)])]));
    }
    const rows = await query.orderBy('booked_on').orderBy('position').limit(PAGE + 1).execute();
    const page = rows.slice(0, PAGE);
    const last = page.at(-1)!;
    return { items: await entryViews(db, g, page, books), nextCursor: rows.length > PAGE ? `${last.booked_on}_${last.position}` : null };
  });

  app.post('/guardianships/:id/entries', { schema: { tags, summary: 'Buchung eintragen; von einem Agenten als Vorschlag', params: gParams, body: entryInput, response: { 201: entry } } }, async (req, reply) => {
    const actor = requireActor(req);
    const b = req.body;
    const created = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      await accountOf(tx, g, b.accountId);
      const answer = receiptAnswer(b.receiptMode, b.noReceiptReason);
      await requireOpenDay(tx, g.id, b.bookedOn);
      await lockAccounts(tx, [b.accountId]);
      const proposal = isAgent(actor);
      const { id } = await tx.insertInto('ledger_entry').values({
        organization_id: g.organization_id, guardianship_id: g.id, account_id: b.accountId, booked_on: b.bookedOn, amount_cents: b.amountCents,
        counterparty: b.counterparty ?? null, purpose: b.purpose ?? null, explanation: b.explanation ?? null, category: b.category ?? null, ...answer, self_withdrawn: b.selfWithdrawn,
        created_by: actor.userId, ...(proposal ? { status: 'proposed', via_agent: true } : { status: 'confirmed', confirmed_by: actor.userId, confirmed_at: new Date() }),
      }).returning('id').executeTakeFirstOrThrow();
      await requireCash(tx, g.id, [b.accountId]);
      await audit(tx, g.organization_id, actor, { action: 'entry.created', entityType: 'ledger_entry', entityId: id, guardianshipId: g.id, diff: diffOf<Record<string, unknown>>({}, { bookedOn: b.bookedOn, amountCents: b.amountCents, status: proposal ? 'proposed' : 'confirmed' }) });
      return one(tx, g, id);
    });
    reply.status(201);
    setETag(reply, created.version);
    return created;
  });

  app.get('/guardianships/:id/entries/:entryId', { schema: { tags, summary: 'Eine Buchung mit Bankzeile, Belegen und Verlauf', params: entryParams, response: { 200: entryDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const e = await db.selectFrom('ledger_entry').selectAll().where('id', '=', req.params.entryId).where('guardianship_id', '=', g.id).executeTakeFirst();
    if (!e) throw notFound('Buchung');
    const receipts = await db.selectFrom('entry_receipt as er').innerJoin('receipt as r', 'r.id', 'er.receipt_id').select(['r.id', 'r.label']).where('er.entry_id', '=', e.id).orderBy('r.created_at').execute();
    // The history goes back through everything this booking replaced.
    const { rows: chain } = await sql<{ id: string }>`with recursive c as (select id, replaces_id from ledger_entry where id = ${e.id} union all select p.id, p.replaces_id from ledger_entry p join c on p.id = c.replaces_id) select id from c`.execute(db);
    const events = await db.selectFrom('audit_event').select(['at', 'actor_label', 'action']).where('organization_id', '=', g.organization_id).where('entity_type', '=', 'ledger_entry').where('entity_id', 'in', chain.map((c) => c.id)).orderBy('id').execute();
    const [dto] = await entryViews(db, g, [e]);
    setETag(reply, dto!.version);
    return {
      ...dto!,
      raw: e.raw === null ? null : Object.fromEntries(Object.entries(e.raw as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])),
      receipts,
      history: events.map((h) => ({ at: h.at.toISOString(), actor: h.actor_label, action: h.action })),
    };
  });

  app.patch('/guardianships/:id/entries/:entryId', { schema: { tags, summary: 'Buchung ergänzen (If-Match); Tag, Betrag und Text nur bei einem offenen Vorschlag', params: entryParams, body: entryPatch, response: { 200: entry } } }, async (req, reply) => {
    const actor = requireActor(req);
    const b = req.body;
    const changed = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const e = await row(tx, g, req.params.entryId);
      assertIfMatch(req, versionOf(e.updated_at));
      const set = {
        booked_on: b.bookedOn, amount_cents: b.amountCents, counterparty: b.counterparty, purpose: b.purpose, explanation: b.explanation, category: b.category, self_withdrawn: b.selfWithdrawn,
        ...(b.receiptMode !== undefined || b.noReceiptReason !== undefined ? receiptAnswer(b.receiptMode ?? e.receipt_mode, b.noReceiptReason === undefined ? e.no_receipt_reason : b.noReceiptReason) : {}),
      };
      const diff = diffOf<Record<string, unknown>>({ ...e }, set);
      if (!Object.keys(diff).length) return one(tx, g, e.id);
      // An agent touches only what an agent proposed and nobody confirmed yet.
      if (isAgent(actor) && !(e.status === 'proposed' && e.via_agent)) requirePerson(actor);
      await requireOpenDay(tx, g.id, e.booked_on);
      if (b.bookedOn) await requireOpenDay(tx, g.id, b.bookedOn);
      // Day, amount and words of a confirmed booking or a bank row: the trigger answers `entry-fixed`.
      await tx.updateTable('ledger_entry').set(set).where('id', '=', e.id).execute();
      await audit(tx, g.organization_id, actor, { action: 'entry.updated', entityType: 'ledger_entry', entityId: e.id, guardianshipId: g.id, diff });
      return one(tx, g, e.id);
    });
    setETag(reply, changed.version);
    return changed;
  });

  app.delete('/guardianships/:id/entries/:entryId', { schema: { tags, summary: 'Vorgeschlagene Buchung löschen', params: entryParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const e = await row(tx, g, req.params.entryId);
      if (e.status !== 'proposed' || e.source !== 'manual') throw await fixed(tx, g);
      // An agent takes back only what an agent proposed.
      if (isAgent(actor) && !e.via_agent) requirePerson(actor);
      await tx.deleteFrom('ledger_entry').where('id', '=', e.id).execute();
      await audit(tx, g.organization_id, actor, { action: 'entry.deleted', entityType: 'ledger_entry', entityId: e.id, guardianshipId: g.id, diff: { bookedOn: [e.booked_on, null], amountCents: [e.amount_cents, null] } });
    });
    reply.status(204);
    return null;
  });

  app.post('/guardianships/:id/entries/confirm', { schema: { tags, summary: 'Vorgeschlagene Buchungen bestätigen', params: gParams, body: idList, response: { 200: confirmed } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const ids = [...new Set(req.body.ids)];
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const found = await tx.selectFrom('ledger_entry').select(['id', 'account_id', 'booked_on', 'status']).where('id', 'in', ids).where('guardianship_id', '=', g.id).orderBy('id').forUpdate().execute();
      if (found.length !== ids.length) throw notFound('Buchung');
      const open = found.filter((e) => e.status === 'proposed');
      if (!open.length) return { confirmed: 0 };
      for (const day of new Set(open.map((e) => e.booked_on))) await requireOpenDay(tx, g.id, day);
      const accounts = [...new Set(open.map((e) => e.account_id))];
      await lockAccounts(tx, accounts);
      await tx.updateTable('ledger_entry').set({ status: 'confirmed', confirmed_by: actor.userId, confirmed_at: new Date() }).where('id', 'in', open.map((e) => e.id)).execute();
      await requireCash(tx, g.id, accounts);
      for (const e of open) await audit(tx, g.organization_id, actor, { action: 'entry.confirmed', entityType: 'ledger_entry', entityId: e.id, guardianshipId: g.id });
      return { confirmed: open.length };
    });
  });

  /** The pair of a booking, taken apart; the other half stays and is named to the person. */
  async function unlink(tx: Db, g: Guardianship, e: Entry, actor: Parameters<typeof audit>[2]) {
    const t = (await entryViews(tx, g, [e]))[0]!.transfer;
    if (!t) return null;
    await tx.deleteFrom('transfer').where('id', '=', t.id).execute();
    await audit(tx, g.organization_id, actor, { action: 'transfer.deleted', entityType: 'transfer', entityId: t.id, guardianshipId: g.id });
    return t;
  }

  app.post('/guardianships/:id/entries/:entryId/void', { schema: { tags, summary: 'Buchung mit Begründung stornieren', params: entryParams, body: voidInput, response: { 200: entry } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const e = await row(tx, g, req.params.entryId);
      if (e.status !== 'confirmed') throw await fixed(tx, g);
      await requireOpenDay(tx, g.id, e.booked_on);
      await lockAccounts(tx, [e.account_id]);
      await unlink(tx, g, e, actor);
      await tx.updateTable('ledger_entry').set({ status: 'voided', void_reason: req.body.reason, voided_at: new Date() }).where('id', '=', e.id).execute();
      await requireCash(tx, g.id, [e.account_id]);
      await audit(tx, g.organization_id, actor, { action: 'entry.voided', entityType: 'ledger_entry', entityId: e.id, guardianshipId: g.id, diff: { reason: [null, req.body.reason] } });
      return one(tx, g, e.id);
    });
  });

  app.post('/guardianships/:id/entries/:entryId/correct', { schema: { tags, summary: 'Buchung durch eine neue ersetzen, mit Begründung', params: entryParams, body: entryCorrection, response: { 201: entryCorrected } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { reason, ...b } = req.body;
    const created = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const e = await row(tx, g, req.params.entryId);
      if (e.source === 'import') throw new Problem(409, 'bank-entry', 'Eine Zeile der Bank bleibt, wie sie ist.', 'Ergänze eine Erklärung. Ist sie doppelt, storniere eine von beiden mit Begründung.');
      if (e.status !== 'confirmed') throw await fixed(tx, g);
      await requireOpenDay(tx, g.id, e.booked_on);
      await requireOpenDay(tx, g.id, b.bookedOn);
      await lockAccounts(tx, [e.account_id]);
      const unlinkedTransfer = await unlink(tx, g, e, actor);
      const now = new Date();
      await tx.updateTable('ledger_entry').set({ status: 'voided', void_reason: reason, voided_at: now }).where('id', '=', e.id).execute();
      const keep = <T>(value: T | undefined, before: T) => (value === undefined ? before : value);
      const { id } = await tx.insertInto('ledger_entry').values({
        organization_id: g.organization_id, guardianship_id: g.id, account_id: e.account_id, booked_on: b.bookedOn, amount_cents: b.amountCents,
        counterparty: keep(b.counterparty, e.counterparty), purpose: keep(b.purpose, e.purpose), explanation: keep(b.explanation, e.explanation), category: keep(b.category, e.category),
        ...receiptAnswer(b.receiptMode ?? e.receipt_mode, keep(b.noReceiptReason, e.no_receipt_reason)), self_withdrawn: b.selfWithdrawn ?? e.self_withdrawn,
        replaces_id: e.id, created_by: actor.userId, status: 'confirmed', confirmed_by: actor.userId, confirmed_at: now,
      }).returning('id').executeTakeFirstOrThrow();
      await tx.insertInto('entry_receipt').columns(['entry_id', 'receipt_id', 'organization_id', 'guardianship_id'])
        .expression((eb) => eb.selectFrom('entry_receipt').select([eb.val(id).$castTo<string>().as('entry_id'), 'receipt_id', 'organization_id', 'guardianship_id']).where('entry_id', '=', e.id)).execute();
      await requireCash(tx, g.id, [e.account_id]);
      await audit(tx, g.organization_id, actor, { action: 'entry.voided', entityType: 'ledger_entry', entityId: e.id, guardianshipId: g.id, diff: { reason: [null, reason] } });
      await audit(tx, g.organization_id, actor, { action: 'entry.corrected', entityType: 'ledger_entry', entityId: id, guardianshipId: g.id, diff: { replaces: [null, e.id], reason: [null, reason], bookedOn: [e.booked_on, b.bookedOn], amountCents: [e.amount_cents, b.amountCents] } });
      return { ...(await one(tx, g, id)), unlinkedTransfer };
    });
    reply.status(201);
    setETag(reply, created.version);
    return created;
  });

  app.get('/guardianships/:id/transfers/suggestions', { schema: { tags, summary: 'Buchungen, die nach einer Umbuchung aussehen', params: gParams, response: { 200: transferSuggestions } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const books = await loadBooks(db, g.id);
    const { pairs, singles } = unlinkedTransfers(books);
    const wanted = new Set([...pairs.flatMap((p) => [p.outId, p.inId]), ...singles]);
    const byId = new Map((await entryViews(db, g, books.entries.filter((e) => wanted.has(e.id)), books)).map((e) => [e.id, e]));
    return {
      // One half may lie in a closed year; two locked halves cannot be linked any more.
      pairs: pairs.map((p) => ({ out: byId.get(p.outId)!, in: byId.get(p.inId)! })).filter((p) => !p.out.locked || !p.in.locked),
      singles: singles.map((id) => byId.get(id)!).filter((e) => !e.locked),
    };
  });

  app.post('/guardianships/:id/transfers', { schema: { tags, summary: 'Zwei Buchungen als Umbuchung verbinden oder die fehlende Hälfte anlegen', params: gParams, body: transferInput, response: { 201: transfer } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const created = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      let out: Entry;
      let into: Entry;
      if ('outEntryId' in b) {
        out = await row(tx, g, b.outEntryId);
        into = await row(tx, g, b.inEntryId);
      } else {
        const e = await row(tx, g, b.entryId);
        const to = await accountOf(tx, g, b.otherAccountId);
        const from = await accountOf(tx, g, e.account_id);
        const bookedOn = b.bookedOn ?? e.booked_on;
        if (to.id === from.id || e.status !== 'confirmed') throw (await refusalOf(tx, 'transfer_halves', g.id))!;
        await requireOpenDay(tx, g.id, bookedOn);
        await lockAccounts(tx, [to.id]);
        // The words land in the German papers.
        const { id } = await tx.insertInto('ledger_entry').values({
          organization_id: g.organization_id, guardianship_id: g.id, account_id: to.id, booked_on: bookedOn, amount_cents: -e.amount_cents, category: 'transfer',
          purpose: e.amount_cents < 0 ? `Umbuchung von: ${from.label}` : `Umbuchung an: ${from.label}`, status: 'confirmed', confirmed_by: actor.userId, confirmed_at: new Date(), created_by: actor.userId,
        }).returning('id').executeTakeFirstOrThrow();
        await requireCash(tx, g.id, [to.id]);
        await audit(tx, g.organization_id, actor, { action: 'entry.created', entityType: 'ledger_entry', entityId: id, guardianshipId: g.id, diff: { bookedOn: [null, bookedOn], amountCents: [null, -e.amount_cents] } });
        const half = await row(tx, g, id);
        [out, into] = e.amount_cents < 0 ? [e, half] : [half, e];
      }
      const known = await tx.selectFrom('transfer').selectAll().where((eb) => eb.or([eb('out_entry_id', 'in', [out.id, into.id]), eb('in_entry_id', 'in', [out.id, into.id])])).execute();
      // Linking the same pair again adds or changes the explanation of the two days.
      const same = known.find((t) => t.out_entry_id === out.id && t.in_entry_id === into.id);
      if (known.length && !same) throw new Problem(409, 'transfer-exists', 'Eine der beiden Buchungen gehört schon zu einer Umbuchung.', 'Löse zuerst die alte Verbindung.');
      const date_note = b.dateNote ?? null;
      const { id } = same
        ? await tx.updateTable('transfer').set({ date_note }).where('id', '=', same.id).returning('id').executeTakeFirstOrThrow()
        : await tx.insertInto('transfer').values({ organization_id: g.organization_id, guardianship_id: g.id, out_entry_id: out.id, in_entry_id: into.id, date_note }).returning('id').executeTakeFirstOrThrow();
      await audit(tx, g.organization_id, actor, { action: 'transfer.created', entityType: 'transfer', entityId: id, guardianshipId: g.id, diff: { outEntryId: [null, out.id], inEntryId: [null, into.id], dateNote: [same?.date_note ?? null, date_note] } });
      return transferView(tx, id);
    });
    reply.status(201);
    return created;
  });

  app.delete('/guardianships/:id/transfers/:transferId', { schema: { tags, summary: 'Umbuchung lösen', params: transferParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const gone = await tx.deleteFrom('transfer').where('id', '=', req.params.transferId).where('guardianship_id', '=', g.id).returning('id').executeTakeFirst();
      if (!gone) throw notFound('Umbuchung');
      await audit(tx, g.organization_id, actor, { action: 'transfer.deleted', entityType: 'transfer', entityId: gone.id, guardianshipId: g.id });
    });
    reply.status(204);
    return null;
  });

  app.get('/guardianships/:id/entries/:entryId/cash-receipt.pdf', { schema: { tags, summary: 'Quittung zum Unterschreiben zu einer Barauszahlung', params: entryParams } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const e = await db.selectFrom('ledger_entry').selectAll().where('id', '=', req.params.entryId).where('guardianship_id', '=', g.id).executeTakeFirst();
    if (!e) throw notFound('Buchung');
    const a = await accountOf(db, g, e.account_id);
    if (a.kind !== 'cash' || e.amount_cents > 0 || e.status === 'voided') throw new Problem(409, 'no-cash-payment', 'Das ist keine Barauszahlung.', 'Eine Quittung gibt es für Geld, das aus der Barkasse ausgezahlt wurde.');
    const bytes = await cashReceiptPdf({ personName: await personName(g), day: e.booked_on, amountCents: -e.amount_cents, purpose: e.explanation ?? e.purpose, guardianName: g.guardian_name, place: null });
    return reply.headers(pdf(`Quittung-${e.booked_on}`)).send(bytes);
  });

  app.get('/guardianships/:id/self-withdrawals.pdf', { schema: { tags, summary: 'Erklärung der betreuten Person zu selbst abgehobenem Geld', params: gParams, querystring: selfWithdrawalQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const { from, to } = req.query;
    if (from > to) throw invalid('to', 'Der letzte Tag liegt vor dem ersten.');
    const rows = await db.selectFrom('ledger_entry').select(['booked_on', 'amount_cents']).where('guardianship_id', '=', g.id).where('status', '=', 'confirmed').where('self_withdrawn', '=', true).where('amount_cents', '<', 0).where('booked_on', '>=', from).where('booked_on', '<=', to).orderBy('booked_on').orderBy('position').execute();
    if (!rows.length) throw new Problem(409, 'nothing-withdrawn', 'In diesen Tagen ist keine Abhebung der Person eingetragen.', 'Kreuze bei der Buchung an, dass die Person das Geld selbst abgehoben hat.');
    const bytes = await selfWithdrawalPdf({ personName: await personName(g), from, to, rows: rows.map((r) => ({ day: r.booked_on, amountCents: -r.amount_cents })), place: null });
    return reply.headers(pdf(`Erklaerung-Abhebungen-${from}-bis-${to}`)).send(bytes);
  });
};
