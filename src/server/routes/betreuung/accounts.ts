import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { account, accountInput, accountList, accountParams, accountPatch, accountQuery, balanceCheckQuery, type Account as AccountDto } from '../../../shared/betreuung/accounts.ts';
import { gParams, shareOf } from '../../../shared/betreuung/common.ts';
import { balanceCheck } from '../../../shared/betreuung/figures.ts';
import { owedPapers } from '../../../shared/betreuung/owed.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship, type Guardianship } from '../../betreuung/access.ts';
import { balanceCheck as checkAccounts, balanceOn, loadBooks, type Account, type Books } from '../../betreuung/balance.ts';
import { invalid, periodRanges, requireCash } from '../../betreuung/ledger.ts';
import type { Db } from '../../db.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { requirePerson } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** Money accounts and the balance check (design.md §2, §3.3, §3.4; lane L2). */
const tags = ['accounts'];
const M = 'ledger';

/** Balance on exactly the day asked for; without one, today or the last day the balance is known. */
function balanceAt(books: Books, a: Account, on: string | undefined, today: string) {
  if (on) return { day: on, cents: balanceOn(books, a, on) };
  const day = a.closed_on !== null && a.closed_on < today ? a.closed_on : today;
  const cents = balanceOn(books, a, day);
  if (cents !== null || a.ledger_from !== null) return { day, cents };
  const last = books.statements.filter((s) => s.account_id === a.id && s.covers_to <= day).at(-1)?.covers_to;
  return last ? { day: last, cents: balanceOn(books, a, last) } : { day: a.tracked_from, cents: a.opening_cents };
}

function view(books: Books, a: Account, on: string | undefined, today: string): AccountDto {
  const balance = balanceAt(books, a, on, today);
  return {
    id: a.id, version: versionOf(a.updated_at), kind: a.kind, label: a.label, bankName: a.bank_name, iban: a.iban, number: a.number, holder: a.holder,
    shareNum: a.share_num, shareDen: a.share_den, blocked: a.blocked, selfManaged: a.self_managed, trackedFrom: a.tracked_from, openingCents: a.opening_cents,
    openingEvidence: a.opening_evidence, ledgerFrom: a.ledger_from, foundOn: a.found_on, closedOn: a.closed_on, position: a.position,
    balanceOn: balance.day, balanceCents: balance.cents, shareCents: balance.cents === null ? null : shareOf(balance.cents, a.share_num, a.share_den),
  };
}

/** What the database would refuse without a word the person understands. */
function checkShape(a: { kind: AccountDto['kind']; iban: string | null; opening_cents: number; self_managed: boolean; tracked_from: string; ledger_from: string | null; closed_on: string | null }) {
  if (a.kind === 'cash' && a.iban) throw invalid('iban', 'Eine Barkasse hat keine IBAN.');
  if (a.kind === 'cash' && a.opening_cents < 0) throw invalid('openingCents', 'In einer Barkasse kann nicht weniger als nichts sein.');
  if (a.ledger_from !== null && a.kind === 'care_home') throw invalid('ledgerFrom', 'Für das Barbetragskonto der Einrichtung werden nur Bestände geführt.');
  if (a.ledger_from !== null && a.self_managed) throw invalid('ledgerFrom', 'Ein Konto, das die Person allein verwaltet, wird genannt, aber ohne Buchungen geführt.');
  if (a.ledger_from !== null && a.ledger_from < a.tracked_from) throw invalid('ledgerFrom', 'Buchungen können erst beginnen, wenn das Konto hier geführt wird.');
  if (a.closed_on !== null && a.closed_on < a.tracked_from) throw invalid('closedOn', 'Das Konto kann nicht enden, bevor es hier beginnt.');
}

export const accountsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  async function one(tx: Db, g: Guardianship, id: string) {
    const books = await loadBooks(tx, g.id);
    const a = books.accounts.find((x) => x.id === id);
    if (!a) throw notFound('Konto');
    return view(books, a, undefined, await orgToday(tx, g.organization_id));
  }
  const row = async (tx: Db, g: Guardianship, id: string) => {
    const a = await tx.selectFrom('money_account').selectAll().where('id', '=', id).where('guardianship_id', '=', g.id).forUpdate().executeTakeFirst();
    if (!a) throw notFound('Konto');
    return a;
  };
  /** Two open accounts with one IBAN would leave an import without an answer. */
  async function requireFreeIban(tx: Db, g: Guardianship, iban: string | null, except?: string) {
    if (!iban) return;
    const other = await tx.selectFrom('money_account').select(['id', 'label']).where('guardianship_id', '=', g.id).where('iban', '=', iban).where('closed_on', 'is', null).$if(!!except, (q) => q.where('id', '<>', except!)).executeTakeFirst();
    if (other) throw new Problem(409, 'iban-taken', 'Ein offenes Konto mit dieser IBAN gibt es schon.', 'Schließe zuerst das alte Konto, wenn ein neues an seine Stelle tritt.', { accountId: other.id });
  }

  app.get('/guardianships/:id/accounts', { schema: { tags, summary: 'Konten mit Bestand und Anteil an einem Tag', params: gParams, querystring: accountQuery, response: { 200: accountList } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const books = await loadBooks(db, g.id);
    const today = await orgToday(db, g.organization_id);
    return books.accounts.map((a) => view(books, a, req.query.on, today));
  });

  app.post('/guardianships/:id/accounts', { schema: { tags, summary: 'Konto anlegen mit Anfangsbestand', params: gParams, body: accountInput, response: { 201: account } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const created = await db.transaction().execute(async (tx) => {
      // Locked: two accounts made at once must not get the same number.
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      if (!g.books_from) throw new Problem(409, 'books-not-started', 'Es fehlt noch der Tag, ab dem Du hier Buch führst.', 'Trag ihn zuerst in den Angaben zur Betreuung ein.');
      if (b.shareNum > b.shareDen) throw invalid('shareNum', 'Der Anteil kann nicht größer sein als das Ganze.');
      const tracked_from = b.trackedFrom ?? b.foundOn ?? g.books_from;
      // Bookings by default only where a yearly account is owed; an exempt guardian starts them when they want to.
      const keepsLedger = b.kind !== 'care_home' && !b.selfManaged && owedPapers({ includesAssets: g.includes_assets, relationship: g.relationship, courtExemptOn: g.court_exempt_on, exemptionLiftedOn: g.exemption_lifted_on, initialReportRequestedOn: null, endReason: null, endOn: null }, await orgToday(tx, g.organization_id)).some((p) => p.key === 'account');
      const values = {
        kind: b.kind, label: b.label, bank_name: b.bankName ?? null, iban: b.iban ?? null, number: b.number ?? null, holder: b.holder ?? null,
        share_num: b.shareNum, share_den: b.shareDen, blocked: b.blocked, self_managed: b.selfManaged, tracked_from, opening_cents: b.openingCents,
        ledger_from: b.ledgerFrom === undefined ? (keepsLedger ? tracked_from : null) : b.ledgerFrom, opening_evidence: b.openingEvidence ?? null, found_on: b.foundOn ?? null,
      };
      checkShape({ ...values, closed_on: null });
      await requireFreeIban(tx, g, values.iban);
      const { last } = await tx.selectFrom('money_account').select((eb) => eb.fn.max('position').as('last')).where('guardianship_id', '=', g.id).executeTakeFirstOrThrow();
      const { id } = await tx.insertInto('money_account').values({ organization_id: g.organization_id, guardianship_id: g.id, ...values, position: (last ?? 0) + 1 }).returning('id').executeTakeFirstOrThrow();
      await audit(tx, g.organization_id, actor, { action: 'account.created', entityType: 'money_account', entityId: id, guardianshipId: g.id, diff: diffOf<Record<string, unknown>>({}, { label: b.label, kind: b.kind, openingCents: b.openingCents, trackedFrom: tracked_from, ledgerFrom: values.ledger_from }) });
      return one(tx, g, id);
    });
    reply.status(201);
    setETag(reply, created.version);
    return created;
  });

  app.get('/guardianships/:id/accounts/:accountId', { schema: { tags, summary: 'Ein Konto', params: accountParams, response: { 200: account } } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const a = await one(db, g, req.params.accountId);
    setETag(reply, a.version);
    return a;
  });

  app.patch('/guardianships/:id/accounts/:accountId', { schema: { tags, summary: 'Konto ändern (If-Match), Buchungen beginnen oder das Konto schließen', params: accountParams, body: accountPatch, response: { 200: account } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const changed = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const a = await row(tx, g, req.params.accountId);
      assertIfMatch(req, versionOf(a.updated_at));
      const set = {
        label: b.label, bank_name: b.bankName, iban: b.iban, number: b.number, holder: b.holder, blocked: b.blocked, opening_evidence: b.openingEvidence, opening_cents: b.openingCents,
        tracked_from: b.trackedFrom, ledger_from: b.ledgerFrom, found_on: b.foundOn, closed_on: b.closedOn,
      };
      const diff = diffOf<Record<string, unknown>>({ ...a }, set);
      if (!Object.keys(diff).length) return one(tx, g, a.id);
      const after = { ...a, ...Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined)) };
      checkShape(after);
      if (after.closed_on === null) await requireFreeIban(tx, g, after.iban, a.id);
      await tx.updateTable('money_account').set(set).where('id', '=', a.id).execute();
      await requireCash(tx, g.id, [a.id]);
      await audit(tx, g.organization_id, actor, { action: 'account.updated', entityType: 'money_account', entityId: a.id, guardianshipId: g.id, diff });
      return one(tx, g, a.id);
    });
    setETag(reply, changed.version);
    return changed;
  });

  app.delete('/guardianships/:id/accounts/:accountId', { schema: { tags, summary: 'Leeres Konto löschen', params: accountParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const a = await row(tx, g, req.params.accountId);
      const has = async (table: 'ledger_entry' | 'account_statement') => !!(await tx.selectFrom(table).select('id').where('account_id', '=', a.id).limit(1).executeTakeFirst());
      if ((await has('ledger_entry')) || (await has('account_statement'))) throw new Problem(409, 'account-in-use', 'Zu diesem Konto gibt es schon Buchungen oder Kontoauszüge.', 'Schließe es zum letzten Tag, statt es zu löschen.');
      await tx.deleteFrom('money_account').where('id', '=', a.id).execute();
      await audit(tx, g.organization_id, actor, { action: 'account.deleted', entityType: 'money_account', entityId: a.id, guardianshipId: g.id, diff: { label: [a.label, null] } });
    });
    reply.status(204);
    return null;
  });

  app.get('/guardianships/:id/balance-check', { schema: { tags, summary: 'Bestandsprüfung: errechnet und laut Bank, je Konto, mit wahrscheinlichen Ursachen einer Abweichung', params: gParams, querystring: balanceCheckQuery, response: { 200: balanceCheck } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const { periodId, on } = req.query;
    let range;
    if (periodId) {
      const p = await db.selectFrom('reporting_period_range').select(['starts_on', 'ends_on']).where('id', '=', periodId).where('guardianship_id', '=', g.id).executeTakeFirst();
      if (!p) throw notFound('Zeitraum');
      range = { from: p.starts_on, to: p.ends_on };
    } else {
      // The period of that day up to it; without a day, the running period.
      const ranges = await periodRanges(db, g);
      const day = on ?? (await orgToday(db, g.organization_id));
      const found = ranges.find((r) => r.to >= day)!;
      range = on || found === ranges.at(-1) ? { from: found.from <= day ? found.from : day, to: day } : found;
    }
    return { range, accounts: await checkAccounts(db, await loadBooks(db, g.id), range) };
  });
};
