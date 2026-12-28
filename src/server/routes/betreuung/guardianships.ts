import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql, type Selectable, type Updateable } from 'kysely';
import { z } from 'zod';
import { gParams, MONEY_FILINGS } from '../../../shared/betreuung/common.ts';
import type { AccountCheck } from '../../../shared/betreuung/figures.ts';
import { IN_FINAL_ACCOUNT, type Duty } from '../../../shared/betreuung/duties.ts';
import { closeInput, endInput, guardianship, guardianshipCreate, guardianshipFields, guardianshipList, guardianshipOverview, guardianshipPatch, reopenInput, SETUP_STEPS, type GuardianshipOverview } from '../../../shared/betreuung/guardianships.ts';
import { isExempt, owedPapers } from '../../../shared/betreuung/owed.ts';
import { addMonthsKeepDay, formatDate, minDate } from '../../../shared/dates.ts';
import { postalCodeProblem } from '../../../shared/persons.ts';
import { audit, diffOf } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship, type Guardianship } from '../../betreuung/access.ts';
import { checkAccount, loadBooks, periodFigures, type Books } from '../../betreuung/balance.ts';
import { ensureNextCutoff } from '../../betreuung/cutoffs.ts';
import { CLOSES_ANYWAY, CLOSING_RULES, dutiesFor, isOpen } from '../../betreuung/duties.ts';
import { entryGaps } from '../../betreuung/ledger.ts';
import { periodLocked } from '../../betreuung/refusals.ts';
import type { Db, GuardianshipTable, PersonTable } from '../../db.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { Problem } from '../../http/problem.ts';
import { assertCanAdd } from '../../limits.ts';
import { can, requirePermission, requirePerson, requireStepUp, restrictedFields, type Actor } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';

/** The case itself: setup, details, overview, end, closing (design.md §2, L1). */
const tags = ['guardianships'];
const M = 'guardianships';
type Person = Selectable<PersonTable>;
/** Health in the person's own words: the log says that it changed, not what it says. */
const HEALTH = new Set(['informed_not_reason', 'consent_reservation']);
type Patch = z.output<typeof guardianshipPatch>;

/** courtName → court_name: every field of the API is the column of the same name. */
const column = (field: string) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const FIELDS = Object.keys(guardianshipFields.shape) as (keyof typeof guardianshipFields.shape)[];
const WARD = ['firstName', 'lastName', 'birthDate', 'street', 'postalCode', 'city'] as const;

const invalid = (field: string, message: string) => new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field, message }] });
const nameOf = (p: Pick<Person, 'first_name' | 'last_name'>) => [p.first_name, p.last_name].filter(Boolean).join(' ');
const personOf = (tx: Db, g: Guardianship) => tx.selectFrom('person').selectAll().where('id', '=', g.person_id).executeTakeFirstOrThrow();
const marks = (tx: Db, g: Pick<Guardianship, 'id'>) => tx.selectFrom('duty_mark').select(['rule_key', 'occurrence', 'done_on']).where('guardianship_id', '=', g.id).execute();
/** Not a deadline: remembers that the question about other letters of the court was answered, also with "nothing". */
const ORDERS_ANSWERED = { rule_key: 'setup', occurrence: 'court_orders' };

const owedFacts = (g: Guardianship) => ({ includesAssets: g.includes_assets, relationship: g.relationship, courtExemptOn: g.court_exempt_on, exemptionLiftedOn: g.exemption_lifted_on, initialReportRequestedOn: g.initial_report_requested_on, endReason: g.end_reason, endOn: g.end_on });

async function detailOf(tx: Db, actor: Actor, id: string): Promise<z.output<typeof guardianship>> {
  const g = await openGuardianship(tx, actor, id, M, 'read');
  const p = await personOf(tx, g);
  const today = await orgToday(tx, actor.organizationId);
  const facts = owedFacts(g);
  const answered = (await marks(tx, g)).some((m) => m.rule_key === ORDERS_ANSWERED.rule_key);
  const active = g.status !== 'setup';
  const done: Record<(typeof SETUP_STEPS)[number], boolean> = {
    person: true,
    relationship: g.relationship !== null,
    assets: g.includes_assets !== null,
    court_orders: active || answered || !!(g.court_exempt_on ?? g.exemption_lifted_on ?? g.initial_report_requested_on) || g.overview_interval_years > 1,
    court: g.effective_on !== null && g.books_from !== null,
    result: active,
    accounts: active && (await tx.selectFrom('money_account').select('id').where('guardianship_id', '=', g.id).limit(1).executeTakeFirst()) !== undefined,
  };
  const row = g as Record<string, unknown>;
  return {
    ...(Object.fromEntries(FIELDS.map((f) => [f, row[column(f)]])) as z.output<typeof guardianshipFields>),
    id: g.id,
    version: versionOf(g.updated_at as Date, p.updated_at as Date),
    status: g.status,
    person: { id: p.id, firstName: p.first_name, lastName: p.last_name, ...(restrictedFields(actor).has('birth_date') ? {} : { birthDate: p.birth_date }), street: p.street, postalCode: p.postal_code, city: p.city },
    owed: owedPapers(facts, today),
    exempt: isExempt(facts, today),
    setupSteps: SETUP_STEPS.map((key) => ({ key, done: done[key] })),
    lockedThrough: g.locked_through,
    correctingFrom: g.correcting_from,
    correctingTo: g.correcting_to,
    inventoryLocked: g.inventory_locked,
    endReason: g.end_reason,
    endOn: g.end_on,
    endKnownOn: g.end_known_on,
    createdAt: (g.created_at as Date).toISOString(),
  };
}

/** The fields of the body as columns; a name, birth date or address goes to the person. */
const columnsOf = (b: Patch) => Object.fromEntries(FIELDS.filter((f) => b[f] !== undefined).map((f) => [column(f), b[f]])) as Updateable<GuardianshipTable>;

function wardColumns(actor: Actor, person: NonNullable<Patch['person']>, country = 'DE') {
  if (person.birthDate !== undefined && restrictedFields(actor).has('birth_date')) throw new Problem(403, 'forbidden', 'Dafür fehlt Dir die Berechtigung.', undefined, { permission: 'persons.field.birth_date' });
  const bad = postalCodeProblem(person.postalCode, country);
  if (bad) throw invalid('person.postalCode', bad);
  return Object.fromEntries(WARD.filter((f) => person[f] !== undefined).map((f) => [column(f), person[f]])) as Updateable<PersonTable>;
}

/** What the database would refuse without saying which field is meant. */
function checkFields(g: Partial<Guardianship>) {
  if (g.status && g.status !== 'setup') {
    for (const f of ['effectiveOn', 'booksFrom', 'relationship', 'includesAssets'] as const) if ((g as Record<string, unknown>)[column(f)] === null) throw invalid(f, 'Das braucht die Betreuung, sobald sie eingerichtet ist.');
  }
  if (g.effective_on && g.books_from && g.books_from < g.effective_on) throw invalid('booksFrom', 'Die Buchführung kann nicht vor der Bestellung beginnen.');
  if (g.pocket_money_agreed_on && !g.pocket_money_cents) throw invalid('pocketMoneyCents', 'Zu diesem Tag gehört der vereinbarte Betrag.');
}

const answerOrders = (tx: Db, g: Pick<Guardianship, 'id' | 'organization_id'>, today: string) =>
  tx.insertInto('duty_mark').values({ organization_id: g.organization_id, guardianship_id: g.id, ...ORDERS_ANSWERED, done_on: today }).onConflict((oc) => oc.doNothing()).execute();

/** The first day of the books moves with everything that stood on it: accounts, assets, drafts and the proposed cut-offs (design.md §1). */
async function moveBooks(tx: Db, actor: Actor, g: Guardianship, from: string, to: string, today: string) {
  const finished = await tx.selectFrom('filing').select('id').where('guardianship_id', '=', g.id).where('kind', 'in', ['inventory', ...MONEY_FILINGS]).where('status', '<>', 'draft').limit(1).executeTakeFirst();
  if (finished) throw new Problem(409, 'opening-locked', 'Der Beginn der Buchführung steht schon in einem abgeschlossenen Papier.', 'Solange ein Papier darauf aufbaut, bleibt dieser Tag, wie er ist.', { filingId: finished.id });
  // Cut-offs we proposed follow the new start; one with a court date, a note or a draft stays.
  const gone = await sql<{ id: string; ends_on: string }>`delete from reporting_period p where p.guardianship_id = ${g.id} and p.set_by = 'suggestion'
    and not exists (select 1 from duty_mark m where m.guardianship_id = p.guardianship_id and m.occurrence = p.ends_on::text)
    and not exists (select 1 from filing f where f.guardianship_id = p.guardianship_id and f.covers_to = p.ends_on) returning id, ends_on`.execute(tx);
  for (const p of gone.rows) await audit(tx, actor.organizationId, actor, { action: 'period.deleted', entityType: 'reporting_period', entityId: p.id, guardianshipId: g.id, diff: { endsOn: [p.ends_on, null] } });
  await tx.updateTable('money_account').set((eb) => ({ tracked_from: to, ledger_from: eb.case().when('ledger_from', '=', from).then(to).else(eb.ref('ledger_from')).end() })).where('guardianship_id', '=', g.id).where('tracked_from', '=', from).execute();
  // The value of the opening list is the value on its day.
  if (to < from) await sql`update asset_value v set valued_on = ${to} from asset a where a.id = v.asset_id and a.guardianship_id = ${g.id} and a.held_from = ${from} and v.valued_on = ${from}`.execute(tx);
  await tx.updateTable('asset').set({ held_from: to }).where('guardianship_id', '=', g.id).where('held_from', '=', from).execute();
  const early = await sql<{ n: number }>`select ((select count(*) from reporting_period where guardianship_id = ${g.id} and ends_on < ${to}) + (select count(*) from money_account where guardianship_id = ${g.id} and tracked_from < ${to}))::int as n`.execute(tx);
  if (early.rows[0]!.n) throw new Problem(409, 'books-from-conflict', 'Ein Stichtag oder ein Konto liegt vor dem neuen Beginn.', 'Wähle einen früheren Tag oder ändere zuerst den Stichtag oder das Konto.');
  await tx.updateTable('filing').set({ covers_from: to, covers_to: to }).where('guardianship_id', '=', g.id).where('kind', '=', 'inventory').where('covers_to', '=', from).execute();
  await tx.updateTable('filing').set({ covers_from: to }).where('guardianship_id', '=', g.id).where('kind', '<>', 'inventory').where('covers_from', '=', from).execute();
  await ensureNextCutoff(tx, g.id, today);
}

// ---- Overview -------------------------------------------------------------------------------------------------------

interface Work { from: string; to: string; endsOn: string }
/** The period to work on: the oldest one that is over and whose money paper is not handed in, else the running one up to today. */
async function workPeriod(tx: Db, g: Pick<Guardianship, 'id' | 'books_from'>, duties: Duty[], today: string): Promise<Work | null> {
  if (!g.books_from) return null;
  const periods = await tx.selectFrom('reporting_period_range').select(['starts_on', 'ends_on']).where('guardianship_id', '=', g.id).orderBy('ends_on').execute();
  const waits = (d: Duty) => isOpen(d) && (['account', 'overview'].includes(d.ruleKey) && d.occurrence < today);
  const open = duties.filter(waits).map((d) => d.occurrence).sort()[0];
  const p = periods.find((x) => x.ends_on === open) ?? periods.find((x) => x.ends_on >= today) ?? periods.at(-1);
  return p ? { from: p.starts_on, to: minDate(p.ends_on, today), endsOn: p.ends_on } : null;
}

/** Each account on the last day of the period, or, while it runs, on the last day the bank or a count has told us a balance. */
function checksIn(books: Books, w: Work): AccountCheck[] {
  return books.accounts.filter((a) => !a.self_managed && a.tracked_from <= w.to && (a.closed_on === null || a.closed_on >= w.from)).map((a) => {
    const known = w.to < w.endsOn ? books.statements.filter((s) => s.account_id === a.id && s.covers_to >= w.from && s.covers_to <= w.to).map((s) => s.covers_to).sort().at(-1) : undefined;
    return checkAccount(books, a, { from: w.from, to: known ?? w.to });
  });
}

/** The balance bookings add up to at each month end and on the last day of the period. */
const monthsIn = (books: Books, w: Work) => books.accounts.filter((a) => a.ledger_from !== null && !a.self_managed && a.tracked_from <= w.to && (a.closed_on === null || a.closed_on >= w.from)).flatMap((a) => {
  const last = checkAccount(books, a, { from: w.from, to: w.to });
  return [...last.months.map((m) => ({ ...m, computedCents: checkAccount(books, a, { from: w.from, to: m.day }).computedCents })), { day: last.day, state: last.state, computedCents: last.computedCents }].map((m) => ({ accountId: a.id, ...m }));
});

const WORST = ['differs', 'missing', 'declared', 'match'] as const;
const PAPER_OF: Partial<Record<Duty['ruleKey'], GuardianshipOverview['duties'][number]['ruleKey']>> = { inventory: 'inventory', initial_report: 'initial_report', annual_report: 'annual_report', account: 'account', overview: 'overview', end_notice: 'end_notice', final_overview: 'overview', final_report: 'final_report', final_account: 'final_account' };

/** Newest version of every paper, and what is owed but not begun. */
async function papersOf(tx: Db, g: Guardianship, duties: Duty[], today: string): Promise<NonNullable<GuardianshipOverview['papers']>> {
  const rows = await tx.selectFrom('filing').distinctOn(['covers_to', 'kind']).select(['id', 'kind', 'covers_to', 'status']).where('guardianship_id', '=', g.id).orderBy('covers_to').orderBy('kind').orderBy('version', 'desc').execute();
  const begun = rows.map((r) => ({ filingId: r.id as string | null, kind: r.kind, coversTo: r.covers_to, status: r.status as 'open' | typeof r.status }));
  const owed = duties.filter((d) => PAPER_OF[d.ruleKey] && d.filingId === null && isOpen(d)).map((d) => ({
    filingId: null, kind: PAPER_OF[d.ruleKey] as (typeof begun)[number]['kind'], status: 'open' as const,
    coversTo: d.occurrence !== 'once' ? d.occurrence : CLOSING_RULES.includes(d.ruleKey) ? g.end_on! : d.ruleKey === 'inventory' ? (g.books_from ?? g.effective_on!) : g.effective_on!,
  }));
  // The papers of the running year begin with its cut-off.
  return [...begun, ...owed.filter((p) => p.coversTo <= today)].sort((a, b) => (a.coversTo < b.coversTo ? -1 : a.coversTo > b.coversTo ? 1 : 0));
}

/** What a person can still settle; the same rule as the lists in the ledger and the numbers in the navigation (entryGaps). */
async function waitingOf(tx: Db, g: Guardianship, books: Books | null): Promise<GuardianshipOverview['waiting']> {
  const proposed = async (table: 'contact_note' | 'ledger_entry') => Number((await tx.selectFrom(table).select((eb) => eb.fn.countAll<number>().as('n')).where('guardianship_id', '=', g.id).where('status', '=', 'proposed').executeTakeFirstOrThrow()).n);
  const gaps = books && (await entryGaps(tx, g, books));
  return { proposedContacts: await proposed('contact_note'), proposedEntries: books && (await proposed('ledger_entry')), withoutReceipt: gaps && gaps.receipt.length, withoutPurpose: gaps && gaps.purpose.length };
}

// ---- Routes ---------------------------------------------------------------------------------------------------------

const notRunning = () => new Problem(409, 'not-active', 'Das geht nur bei einer laufenden Betreuung.');

export const guardianshipsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;

  app.get('/guardianships', { schema: { tags, summary: 'Alle Betreuungen mit nächster Frist und Stand der Bestandsprüfung', response: { 200: guardianshipList } } }, async (req) => {
    const actor = requireActor(req);
    requirePermission(actor, M, 'read');
    const rows = await db.selectFrom('guardianship as g').innerJoin('person as p', 'p.id', 'g.person_id').select(['g.id', 'g.file_number', 'g.status', 'g.books_from', 'p.first_name', 'p.last_name']).where('g.organization_id', '=', actor.organizationId).orderBy('p.last_name').orderBy('p.first_name').orderBy('g.id').execute();
    const today = await orgToday(db, actor.organizationId);
    return Promise.all(rows.map(async (g) => {
      const duties = g.status === 'setup' ? [] : await dutiesFor(db, g.id, today);
      const work = g.status !== 'setup' && can(actor, 'ledger', 'read') ? await workPeriod(db, g, duties, today) : null;
      const states = work ? checksIn(await loadBooks(db, g.id), work).map((c) => c.state) : [];
      return { id: g.id, personName: nameOf(g), fileNumber: g.file_number, status: g.status, nextDuty: duties.find(isOpen) ?? null, balanceState: WORST.find((s) => states.includes(s)) ?? null };
    }));
  });

  app.post('/guardianships', { schema: { tags, summary: 'Betreuung mit der betreuten Person anlegen (Einrichtung beginnt)', body: guardianshipCreate, response: { 201: guardianship } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    requirePermission(actor, M, 'write');
    const b = req.body;
    const values = columnsOf(b);
    checkFields(values as Partial<Guardianship>);
    const today = await orgToday(db, actor.organizationId);
    const dto = await db.transaction().execute(async (tx) => {
      await assertCanAdd(tx, actor.organizationId, 'guardianship');
      const ward = wardColumns(actor, b.person);
      const p = await tx.insertInto('person').values({ organization_id: actor.organizationId, kind: 'natural', country: 'DE', ...ward }).returning('id').executeTakeFirstOrThrow();
      const g = await tx.insertInto('guardianship').values({ ...values, organization_id: actor.organizationId, person_id: p.id }).returning('id').executeTakeFirstOrThrow();
      if (b.courtOrdersAnswered) await answerOrders(tx, { id: g.id, organization_id: actor.organizationId }, today);
      await audit(tx, actor.organizationId, actor, { action: 'person.created', entityType: 'person', entityId: p.id, diff: { name: [null, `${b.person.lastName}, ${b.person.firstName}`] } });
      await audit(tx, actor.organizationId, actor, { action: 'guardianship.created', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff: diffOf({} as Record<string, unknown>, values, HEALTH) });
      return detailOf(tx, actor, g.id);
    });
    setETag(reply, dto.version);
    reply.status(201);
    return dto;
  });

  app.get('/guardianships/:id', { schema: { tags, summary: 'Eine Betreuung mit allen Angaben, geschuldeten Papieren und Stand der Einrichtung', params: gParams, response: { 200: guardianship } } }, async (req, reply) => {
    const dto = await detailOf(db, requireActor(req), req.params.id);
    setETag(reply, dto.version);
    return dto;
  });

  app.patch('/guardianships/:id', { schema: { tags, summary: 'Angaben ändern (If-Match); auch Name, Geburtsdatum und Anschrift der Person', params: gParams, body: guardianshipPatch, response: { 200: guardianship } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const b = req.body;
    const dto = await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      const p = await tx.selectFrom('person').selectAll().where('id', '=', g.person_id).forUpdate().executeTakeFirstOrThrow();
      assertIfMatch(req, versionOf(g.updated_at as Date, p.updated_at as Date));
      const today = await orgToday(tx, actor.organizationId);
      const values = columnsOf(b);
      checkFields({ ...g, ...values } as Guardianship);
      const diff = diffOf(g as Record<string, unknown>, values as Record<string, unknown>, HEALTH);
      if (Object.keys(diff).length) {
        await tx.updateTable('guardianship').set(values).where('id', '=', g.id).execute();
        const to = values.books_from;
        if (g.books_from && to && to !== g.books_from) await moveBooks(tx, actor, g, g.books_from, to, today);
        await audit(tx, actor.organizationId, actor, { action: 'guardianship.updated', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff });
      }
      if (b.courtOrdersAnswered) await answerOrders(tx, g, today);
      const ward = b.person ? wardColumns(actor, b.person, p.country) : {};
      const wardDiff = diffOf(p as Record<string, unknown>, ward as Record<string, unknown>);
      if (Object.keys(wardDiff).length) {
        await tx.updateTable('person').set({ ...ward, updated_at: new Date() }).where('id', '=', p.id).execute();
        await audit(tx, actor.organizationId, actor, { action: 'person.updated', entityType: 'person', entityId: p.id, diff: wardDiff });
      }
      return detailOf(tx, actor, g.id);
    });
    setETag(reply, dto.version);
    return dto;
  });

  app.post('/guardianships/:id/activate', { schema: { tags, summary: 'Einrichtung abschließen; 409 `setup-incomplete` nennt fehlende Angaben', params: gParams, body: z.object({}).optional(), response: { 200: guardianship } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      if (g.status === 'setup') {
        const errors: { field: string; message: string }[] = [];
        if (!g.relationship) errors.push({ field: 'relationship', message: 'Es fehlt, in welcher Beziehung Du zu der Person stehst.' });
        if (g.includes_assets === null) errors.push({ field: 'includesAssets', message: 'Es fehlt, ob die Vermögenssorge zu Deinen Aufgaben gehört.' });
        if (!g.effective_on) errors.push({ field: 'effectiveOn', message: 'Es fehlt der Tag, an dem die Bestellung wirksam wurde.' });
        if (!g.books_from) errors.push({ field: 'booksFrom', message: 'Es fehlt der Tag, ab dem Du hier Buch führst.' });
        // Taken over mid-way: only an inventory that was handed in lets the books begin later (design.md D12).
        else if (g.includes_assets && g.effective_on && g.books_from > g.effective_on && !(await marks(tx, g)).some((m) => m.rule_key === 'inventory' && m.done_on)) errors.push({ field: 'booksFrom', message: 'Es fehlt der Tag, an dem das Vermögensverzeichnis eingereicht wurde. Ohne diesen Tag beginnt die Buchführung am Tag der Bestellung.' });
        if (errors.length) throw new Problem(409, 'setup-incomplete', 'Die Einrichtung ist noch nicht fertig.', errors[0]!.message, { errors });
        await tx.updateTable('guardianship').set({ status: 'active' }).where('id', '=', g.id).execute();
        await audit(tx, actor.organizationId, actor, { action: 'guardianship.activated', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id });
        await ensureNextCutoff(tx, g.id, await orgToday(tx, actor.organizationId));
      }
      return detailOf(tx, actor, g.id);
    });
  });

  app.get('/guardianships/:id/overview', { schema: { tags, summary: 'Übersicht: Summen des laufenden Zeitraums, Stand je Konto, nächste Fristen, Papiere, offene Arbeit', params: gParams, response: { 200: guardianshipOverview } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const today = await orgToday(db, actor.organizationId);
    const ledger = can(actor, 'ledger', 'read');
    const duties = await dutiesFor(db, g.id, today);
    const work = ledger && g.status !== 'setup' ? await workPeriod(db, g, duties, today) : null;
    const loaded = ledger ? await loadBooks(db, g.id) : null;
    const books = work ? loaded : null;
    return {
      id: g.id, personName: nameOf(await personOf(db, g)), status: g.status,
      figures: books && periodFigures(books, { from: work!.from, to: work!.to }),
      checks: books && checksIn(books, work!),
      months: books && monthsIn(books, work!),
      periodEndsOn: work?.endsOn ?? null,
      duties,
      papers: can(actor, 'filings', 'read') ? await papersOf(db, g, duties, today) : null,
      waiting: await waitingOf(db, g, loaded),
    };
  });

  app.post('/guardianships/:id/end', { schema: { tags, summary: 'Ende eintragen (Tod, Aufhebung, Wechsel): setzt den letzten Stichtag und die Schlusspapiere', params: gParams, body: endInput, response: { 200: guardianship } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const { reason, endOn } = req.body;
    const knownOn = req.body.knownOn ?? endOn;
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      if (g.status !== 'active') throw notRunning();
      const today = await orgToday(tx, actor.organizationId);
      if (endOn > today) throw invalid('endOn', 'Das Ende kann nicht in der Zukunft liegen.');
      if (endOn < g.books_from!) throw invalid('endOn', 'Das Ende kann nicht vor dem Beginn liegen.');
      if (knownOn < endOn || knownOn > today) throw invalid('knownOn', 'Erfahren kannst Du davon erst am Tag des Endes oder später, nicht in der Zukunft.');
      const filed = g.locked_through !== null && endOn <= g.locked_through;
      if (filed) {
        // Not handed in yet: that paper is reopened first, or it would print a year the office did not last.
        const paper = await tx.selectFrom('filing').distinctOn('covers_to').select(['id', 'kind', 'covers_to', 'status']).where('guardianship_id', '=', g.id).where('kind', 'in', MONEY_FILINGS).where('covers_to', '>=', endOn).where('status', '<>', 'draft').orderBy('covers_to').orderBy('version', 'desc').execute();
        const final = paper.find((p) => p.status === 'final');
        if (final) throw periodLocked(final);
      }
      const last = filed ? g.locked_through! : endOn;
      for (const p of await tx.deleteFrom('reporting_period').where('guardianship_id', '=', g.id).where('ends_on', '>', last).returning(['id', 'ends_on', 'set_by']).execute()) {
        await audit(tx, actor.organizationId, actor, { action: 'period.deleted', entityType: 'reporting_period', entityId: p.id, guardianshipId: g.id, diff: { endsOn: [p.ends_on, null], setBy: [p.set_by, null] } });
      }
      if (!filed) {
        const before = await tx.selectFrom('reporting_period').select('set_by').where('guardianship_id', '=', g.id).where('ends_on', '=', endOn).executeTakeFirst();
        const p = await tx.insertInto('reporting_period').values({ organization_id: g.organization_id, guardianship_id: g.id, ends_on: endOn, set_by: 'end' }).onConflict((oc) => oc.columns(['guardianship_id', 'ends_on']).doUpdateSet({ set_by: 'end' })).returning('id').executeTakeFirstOrThrow();
        await audit(tx, actor.organizationId, actor, { action: before ? 'period.updated' : 'period.created', entityType: 'reporting_period', entityId: p.id, guardianshipId: g.id, diff: { endsOn: [before ? endOn : null, endOn], setBy: [before?.set_by ?? null, 'end'] } });
      }
      const values = { status: 'ended' as const, end_reason: reason, end_on: endOn, end_known_on: knownOn };
      await tx.updateTable('guardianship').set(values).where('id', '=', g.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'guardianship.ended', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff: diffOf(g as Record<string, unknown>, values) });
      return detailOf(tx, actor, g.id);
    });
  });

  app.post('/guardianships/:id/undo-end', { schema: { tags, summary: 'Ende zurücknehmen, solange kein Schlusspapier abgeschlossen ist', params: gParams, body: z.object({}).optional(), response: { 200: guardianship } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      if (g.status !== 'ended') throw new Problem(409, 'not-ended', 'Diese Betreuung ist nicht beendet.');
      const closing = await tx.selectFrom('reporting_period').select(['id', 'ends_on']).where('guardianship_id', '=', g.id).where('set_by', '=', 'end').executeTakeFirst();
      const finished = await tx.selectFrom('filing').select('id').where('guardianship_id', '=', g.id).where('status', '<>', 'draft')
        .where((eb) => eb.or([eb('kind', 'in', ['end_notice', 'final_report', 'final_account']), ...(closing ? [eb.and([eb('kind', '=', 'overview'), eb('covers_to', '=', closing.ends_on)])] : [])])).limit(1).executeTakeFirst();
      if (finished) throw new Problem(409, 'closing-paper-final', 'Ein Schlusspapier ist schon abgeschlossen.', 'Öffne es zuerst wieder. Ist es schon eingereicht, bleibt das Ende bestehen.', { filingId: finished.id });
      if (closing) {
        await tx.deleteFrom('reporting_period').where('id', '=', closing.id).execute();
        await audit(tx, actor.organizationId, actor, { action: 'period.deleted', entityType: 'reporting_period', entityId: closing.id, guardianshipId: g.id, diff: { endsOn: [closing.ends_on, null] } });
      }
      // What was noted about the end does not hold for the next one.
      await tx.deleteFrom('duty_mark').where('guardianship_id', '=', g.id).where((eb) => eb.or([eb('rule_key', 'in', CLOSING_RULES), eb('not_needed_reason', '=', IN_FINAL_ACCOUNT), eb.and([eb('rule_key', 'in', ['allowance', 'expenses']), eb('occurrence', '=', g.end_on!)])])).execute();
      const values = { status: 'active' as const, end_reason: null, end_on: null, end_known_on: null };
      await tx.updateTable('guardianship').set(values).where('id', '=', g.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'guardianship.end_undone', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff: diffOf(g as Record<string, unknown>, values) });
      await ensureNextCutoff(tx, g.id, await orgToday(tx, actor.organizationId));
      return detailOf(tx, actor, g.id);
    });
  });

  app.post('/guardianships/:id/close', { schema: { tags, summary: 'Betreuung abschließen: danach nur noch lesbar', params: gParams, body: closeInput, response: { 200: guardianship } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      requireStepUp(actor);
      if (g.status !== 'ended') throw new Problem(409, 'not-ended', 'Diese Betreuung ist nicht beendet.', 'Trage zuerst das Ende ein.');
      const open = (await dutiesFor(tx, g.id, await orgToday(tx, actor.organizationId))).filter((d) => !CLOSES_ANYWAY.includes(d.ruleKey) && isOpen(d));
      const name = (d: Duty) => (/^\d{4}-/.test(d.occurrence) ? `${d.title} zum ${formatDate(d.occurrence)}` : d.title);
      if (open.length) throw new Problem(409, 'papers-open', 'Es sind noch Papiere oder Anträge offen.', `Halte bei den Fristen fest, dass sie erledigt oder nicht nötig sind. Nach dem Abschluss erinnert Dich niemand mehr daran: ${open.map(name).join(', ')}.`, { papers: open.map((d) => d.ruleKey) });
      const { certificateReturnedOn, deleteAfter } = req.body;
      if (deleteAfter && deleteAfter <= g.end_on!) throw invalid('deleteAfter', 'Der Tag muss nach dem Ende der Betreuung liegen.');
      const values = { status: 'closed' as const, certificate_returned_on: certificateReturnedOn ?? g.certificate_returned_on, delete_after: deleteAfter ?? g.delete_after ?? addMonthsKeepDay(g.end_on!, 120) };
      await tx.updateTable('guardianship').set(values).where('id', '=', g.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'guardianship.closed', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff: diffOf(g as Record<string, unknown>, values) });
      return detailOf(tx, actor, g.id);
    });
  });

  app.post('/guardianships/:id/reopen', { schema: { tags, summary: 'Abgeschlossene Betreuung mit Begründung wieder öffnen', params: gParams, body: reopenInput, response: { 200: guardianship } } }, async (req) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true, closedOk: true });
      requireStepUp(actor);
      if (g.status !== 'closed') throw new Problem(409, 'not-closed', 'Diese Betreuung ist nicht abgeschlossen.');
      await assertCanAdd(tx, actor.organizationId, 'guardianship');
      await tx.updateTable('guardianship').set({ status: 'ended' }).where('id', '=', g.id).execute();
      await audit(tx, actor.organizationId, actor, { action: 'guardianship.reopened', entityType: 'guardianship', entityId: g.id, guardianshipId: g.id, diff: { status: ['closed', 'ended'], reason: [null, req.body.reason] } });
      return detailOf(tx, actor, g.id);
    });
  });
};
