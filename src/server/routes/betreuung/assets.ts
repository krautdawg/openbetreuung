import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql, type Selectable } from 'kysely';
import { z } from 'zod';
import { asset, assetInput, assetList, assetParams, assetPatch, assetValueInput, assetValueParams, itemParams, onQuery, regularItem, regularItemInput, regularItemList, regularItemPatch, type Asset, type RegularItem } from '../../../shared/betreuung/assets.ts';
import { ASSET_KINDS, DEBT_KINDS, gParams, shareOf } from '../../../shared/betreuung/common.ts';
import type { Category } from '../../../shared/betreuung/categories.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship, type Guardianship } from '../../betreuung/access.ts';
import { assetStart, assetValueOn, type Asset as AssetRow } from '../../betreuung/balance.ts';
import type { Db, RegularItemTable } from '../../db.ts';
import { assertIfMatch, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { requirePerson } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Assets, debts and regular income and expenses (design.md §2, L4). The locks sit in the triggers of migration 1002. */
const tags = ['assets'];
const M = 'guardianships';

const invalid = (field: string, message: string) => new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field, message }] });

type Loaded = Omit<AssetRow, 'values'> & { values: (AssetRow['values'][number] & { locked: boolean })[] };
async function assetsOf(tx: Db, g: Guardianship, id?: string): Promise<Loaded[]> {
  const rows = await tx.selectFrom('asset').selectAll().where('guardianship_id', '=', g.id).$if(!!id, (q) => q.where('id', '=', id!)).orderBy('created_at').orderBy('id').execute();
  const values = await tx.selectFrom('asset_value').selectAll().select(sql<boolean>`ob_is_locked(guardianship_id, valued_on, true)`.as('locked')).where('guardianship_id', '=', g.id).$if(!!id, (q) => q.where('asset_id', '=', id!)).orderBy('valued_on').execute();
  return rows.map((a) => ({ ...a, values: values.filter((v) => v.asset_id === a.id) })).sort((a, b) => ASSET_KINDS.indexOf(a.kind) - ASSET_KINDS.indexOf(b.kind));
}

function toDto(a: Loaded, on: string): Asset {
  const valueCents = assetValueOn(a, on);
  return {
    id: a.id, version: versionOf(a.updated_at), side: a.side, kind: a.kind, label: a.label, details: a.details, shareNum: a.share_num, shareDen: a.share_den, heldFrom: a.held_from, foundOn: a.found_on, heldUntil: a.held_until,
    valueCents, shareCents: valueCents === null ? null : shareOf(valueCents, a.share_num, a.share_den),
    values: a.values.map((v) => ({ id: v.id, valuedOn: v.valued_on, valueCents: v.value_cents, basis: v.basis, evidenceNote: v.evidence_note, locked: v.locked })),
  };
}
const oneAsset = async (tx: Db, g: Guardianship, id: string) => toDto((await assetsOf(tx, g, id))[0]!, await orgToday(tx, g.organization_id));

async function assetRow(tx: Db, g: Guardianship, id: string) {
  const a = await tx.selectFrom('asset').selectAll().where('id', '=', id).where('guardianship_id', '=', g.id).forUpdate().executeTakeFirst();
  if (!a) throw notFound('Vermögen');
  return a;
}

/** What the database refuses without a word a person could act on. */
function checkAsset(g: Guardianship, a: { share_num: number; share_den: number; held_from: string; found_on: string | null; held_until: string | null }) {
  if (a.share_num > a.share_den) throw invalid('shareNum', 'Der Anteil kann nicht größer sein als das Ganze.');
  if (g.books_from && a.held_from < g.books_from) throw invalid('heldFrom', 'Dieser Tag liegt vor dem Beginn der Aufzeichnungen. Lass das Feld leer, wenn es schon vorher da war.');
  if (a.found_on && a.found_on < a.held_from) throw invalid('foundOn', 'Bekannt wurde es frühestens an dem Tag, ab dem es der Person gehört.');
  if (a.held_until && a.held_until < a.held_from) throw invalid('heldUntil', 'Dieser Tag liegt vor dem ersten Tag.');
}

async function addValue(tx: Db, g: Guardianship, assetId: string, v: z.output<typeof assetValueInput>) {
  if (v.valuedOn > (await orgToday(tx, g.organization_id))) throw invalid('valuedOn', 'Dieser Tag liegt in der Zukunft.');
  // `do nothing` instead of the unique error: the answer names the day.
  const row = await tx.insertInto('asset_value').values({ organization_id: g.organization_id, guardianship_id: g.id, asset_id: assetId, valued_on: v.valuedOn, value_cents: v.valueCents, basis: v.basis, evidence_note: v.evidenceNote ?? null }).onConflict((oc) => oc.columns(['asset_id', 'valued_on']).doNothing()).returning('id').executeTakeFirst();
  if (!row) throw new Problem(409, 'value-exists', 'Für diesen Tag gibt es schon einen Wert.', 'Lösch ihn zuerst, wenn er falsch ist.');
}

/** Counts on a day, as in the figures of a period: there since its first day and not gone by the evening. */
const counts = (a: AssetRow, on: string) => assetStart(a) <= on && (a.held_until === null || a.held_until > on);

const itemDto = (i: Selectable<RegularItemTable>): RegularItem => ({
  id: i.id, version: versionOf(i.updated_at), direction: i.direction, category: i.category as Category, label: i.label, counterparty: i.counterparty, amountCents: i.amount_cents, intervalMonths: i.interval_months, validFrom: i.valid_from, validUntil: i.valid_until,
  monthlyCents: shareOf(i.amount_cents, 1, i.interval_months),
});
async function itemRow(tx: Db, g: Guardianship, id: string) {
  const i = await tx.selectFrom('regular_item').selectAll().where('id', '=', id).where('guardianship_id', '=', g.id).forUpdate().executeTakeFirst();
  if (!i) throw notFound('Posten');
  return i;
}
const itemColumns = (b: Partial<z.output<typeof regularItemInput>>) => ({ direction: b.direction, category: b.category, label: b.label, counterparty: b.counterparty, amount_cents: b.amountCents, interval_months: b.intervalMonths, valid_from: b.validFrom, valid_until: b.validUntil });
const checkItem = (from: string, until: string | null) => {
  if (until && until < from) throw invalid('validUntil', 'Dieser Tag liegt vor dem ersten Tag.');
};

export const assetsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/guardianships/:id/assets', { schema: { tags, summary: 'Vermögen und Schulden an einem Tag, in der Reihenfolge des Vermögensverzeichnisses (ohne Tag: alle Einträge, Summe von heute)', params: gParams, querystring: onQuery, response: { 200: assetList } } }, async (req) => {
    const g = await openGuardianship(db, requireActor(req), req.params.id, M, 'read');
    const on = req.query.on ?? (await orgToday(db, g.organization_id));
    const all = await assetsOf(db, g);
    const there = all.filter((a) => counts(a, on));
    const parts = there.map((a) => ({ a, cents: toDto(a, on).shareCents }));
    return {
      on,
      booksFrom: g.books_from,
      items: (req.query.on ? there : all).map((a) => toDto(a, on)),
      totalCents: parts.some((p) => p.cents === null) ? null : parts.reduce((n, p) => n + (p.a.side === 'debt' ? -p.cents! : p.cents!), 0),
    };
  });

  app.post('/guardianships/:id/assets', { schema: { tags, summary: 'Vermögen oder Schuld mit erstem Wert eintragen', params: gParams, body: assetInput, response: { 201: asset } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const dto = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const held_from = b.heldFrom ?? g.books_from ?? g.effective_on ?? (await orgToday(tx, g.organization_id));
      const values = { kind: b.kind, label: b.label, details: b.details ?? null, share_num: b.shareNum, share_den: b.shareDen, held_from, found_on: b.foundOn ?? null };
      checkAsset(g, { ...values, held_until: null });
      const a = await tx.insertInto('asset').values({ ...values, organization_id: g.organization_id, guardianship_id: g.id, side: (DEBT_KINDS as readonly string[]).includes(b.kind) ? 'debt' : 'asset' }).returning('id').executeTakeFirstOrThrow();
      await addValue(tx, g, a.id, b.value);
      await audit(tx, actor.organizationId, actor, { action: 'asset.created', entityType: 'asset', entityId: a.id, guardianshipId: req.params.id, diff: diffOf<Record<string, unknown>>({}, { ...values, valued_on: b.value.valuedOn, value_cents: b.value.valueCents, basis: b.value.basis }) });
      return oneAsset(tx, g, a.id);
    });
    reply.status(201);
    return dto;
  });

  app.patch('/guardianships/:id/assets/:assetId', { schema: { tags, summary: 'Vermögen ändern (If-Match)', params: assetParams, body: assetPatch, response: { 200: asset } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const before = await assetRow(tx, g, req.params.assetId);
      assertIfMatch(req, versionOf(before.updated_at));
      const b = req.body;
      const values = { label: b.label, details: b.details, share_num: b.shareNum, share_den: b.shareDen, held_from: b.heldFrom, found_on: b.foundOn, held_until: b.heldUntil };
      const diff = diffOf<Record<string, unknown>>(before, values);
      if (Object.keys(diff).length) {
        checkAsset(g, { ...before, ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) });
        await tx.updateTable('asset').set(values).where('id', '=', before.id).execute();
        await audit(tx, actor.organizationId, actor, { action: 'asset.updated', entityType: 'asset', entityId: before.id, guardianshipId: req.params.id, diff });
      }
      return oneAsset(tx, g, before.id);
    });
  });

  app.delete('/guardianships/:id/assets/:assetId', { schema: { tags, summary: 'Vermögen löschen, solange kein Wert gesperrt ist', params: assetParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const a = await assetRow(tx, g, req.params.assetId);
      await tx.deleteFrom('asset').where('id', '=', a.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'asset.deleted', entityType: 'asset', entityId: a.id, guardianshipId: req.params.id, diff: { label: [a.label, null] } });
    });
    reply.status(204);
    return null;
  });

  app.post('/guardianships/:id/assets/:assetId/values', { schema: { tags, summary: 'Wert mit Datum eintragen', params: assetParams, body: assetValueInput, response: { 201: asset } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const dto = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const a = await assetRow(tx, g, req.params.assetId);
      await addValue(tx, g, a.id, req.body);
      await audit(tx, actor.organizationId, actor, { action: 'asset.valued', entityType: 'asset', entityId: a.id, guardianshipId: req.params.id, diff: { on: [null, req.body.valuedOn], valueCents: [null, req.body.valueCents], basis: [null, req.body.basis] } });
      return oneAsset(tx, g, a.id);
    });
    reply.status(201);
    return dto;
  });

  app.delete('/guardianships/:id/assets/:assetId/values/:valueId', { schema: { tags, summary: 'Wert löschen', params: assetValueParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const a = await assetRow(tx, g, req.params.assetId);
      const v = await tx.deleteFrom('asset_value').where('id', '=', req.params.valueId).where('asset_id', '=', a.id).returning(['valued_on', 'value_cents']).executeTakeFirst();
      if (!v) throw notFound('Wert');
      await audit(tx, actor.organizationId, actor, { action: 'asset.valued', entityType: 'asset', entityId: a.id, guardianshipId: req.params.id, diff: { on: [v.valued_on, null], valueCents: [v.value_cents, null] } });
    });
    reply.status(204);
    return null;
  });

  app.get('/guardianships/:id/regular-items', { schema: { tags, summary: 'Regelmäßige Einnahmen und Ausgaben mit Monatssummen (ohne Tag: alle Einträge, Summen von heute)', params: gParams, querystring: onQuery, response: { 200: regularItemList } } }, async (req) => {
    const g = await openGuardianship(db, requireActor(req), req.params.id, M, 'read');
    const on = req.query.on ?? (await orgToday(db, g.organization_id));
    const all = (await db.selectFrom('regular_item').selectAll().where('guardianship_id', '=', g.id).orderBy('created_at').orderBy('id').execute()).map(itemDto);
    const valid = all.filter((i) => i.validFrom <= on && (i.validUntil === null || i.validUntil >= on));
    // The sum of the rounded amounts: what stands on the page adds up.
    const monthly = (d: RegularItem['direction']) => valid.filter((i) => i.direction === d).reduce((n, i) => n + i.monthlyCents, 0);
    return { on, items: req.query.on ? valid : all, monthlyIncomeCents: monthly('income'), monthlyExpensesCents: monthly('expense') };
  });

  app.post('/guardianships/:id/regular-items', { schema: { tags, summary: 'Regelmäßigen Posten eintragen', params: gParams, body: regularItemInput, response: { 201: regularItem } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const row = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      checkItem(b.validFrom, b.validUntil ?? null);
      const values = { direction: b.direction, category: b.category, label: b.label, counterparty: b.counterparty ?? null, amount_cents: b.amountCents, interval_months: b.intervalMonths, valid_from: b.validFrom, valid_until: b.validUntil ?? null };
      const i = await tx.insertInto('regular_item').values({ organization_id: g.organization_id, guardianship_id: g.id, ...values }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, actor.organizationId, actor, { action: 'regular_item.created', entityType: 'regular_item', entityId: i.id, guardianshipId: req.params.id, diff: diffOf<Record<string, unknown>>({}, values) });
      return i;
    });
    reply.status(201);
    return itemDto(row);
  });

  app.patch('/guardianships/:id/regular-items/:itemId', { schema: { tags, summary: 'Regelmäßigen Posten ändern (If-Match)', params: itemParams, body: regularItemPatch, response: { 200: regularItem } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const before = await itemRow(tx, g, req.params.itemId);
      assertIfMatch(req, versionOf(before.updated_at));
      const values = itemColumns(req.body);
      const diff = diffOf<Record<string, unknown>>(before, values);
      if (Object.keys(diff).length) {
        checkItem(values.valid_from ?? before.valid_from, values.valid_until === undefined ? before.valid_until : values.valid_until);
        await tx.updateTable('regular_item').set(values).where('id', '=', before.id).execute();
        await audit(tx, actor.organizationId, actor, { action: 'regular_item.updated', entityType: 'regular_item', entityId: before.id, guardianshipId: req.params.id, diff });
      }
      return itemDto(await itemRow(tx, g, before.id));
    });
  });

  app.delete('/guardianships/:id/regular-items/:itemId', { schema: { tags, summary: 'Regelmäßigen Posten löschen', params: itemParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const i = await itemRow(tx, g, req.params.itemId);
      await tx.deleteFrom('regular_item').where('id', '=', i.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'regular_item.deleted', entityType: 'regular_item', entityId: i.id, guardianshipId: req.params.id, diff: { label: [i.label, null] } });
    });
    reply.status(204);
    return null;
  });
};
