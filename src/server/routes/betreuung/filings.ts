import { isDeepStrictEqual } from 'node:util';
import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import { gParams } from '../../../shared/betreuung/common.ts';
import { contentFor, correctInput, filingCreate, filingDetail, filingList, filingParams, filingPatch, finaliseInput, isReport, storedContent, submitInput, type Filing, type FilingDetail } from '../../../shared/betreuung/filings.ts';
import { FILING_LABEL } from '../../../shared/betreuung/labels.ts';
import { fileQuery } from '../../../shared/betreuung/receipts.ts';
import { audit } from '../../audit.ts';
import { requireActor } from '../../auth/session.ts';
import { openGuardianship, type Guardianship } from '../../betreuung/access.ts';
import { isAgent } from '../../betreuung/agentGate.ts';
import { loadBooks } from '../../betreuung/balance.ts';
import { readReceipt } from '../../betreuung/images.ts';
import { paperChain } from '../../betreuung/lock.ts';
import { checksOf } from '../../betreuung/papers/checks.ts';
import { coversOf } from '../../betreuung/papers/covers.ts';
import { isSupplement, type FilingRow } from '../../betreuung/papers/figures.ts';
import { buildSnapshot, type Snapshot } from '../../betreuung/papers/snapshot.ts';
import { accountTable } from '../../betreuung/papers/table.ts';
import { contactSummary } from '../../betreuung/papers/words.ts';
import { config } from '../../config.ts';
import type { Db } from '../../db.ts';
import { getBlob, putBlob } from '../../files/store.ts';
import { assertIfMatch, setETag, versionOf } from '../../http/concurrency.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { acceptRawBytes, bytesOf, sendFile, uploadName } from '../../http/upload.ts';
import { renderPaper } from '../../pdf/papers/index.ts';
import { assertCanAdd } from '../../limits.ts';
import { requirePerson, restrictedFields, type Actor } from '../../policy.ts';
import { orgToday } from '../../tenant.ts';
import { jobDto, jobSchema } from '../jobs.ts';

/** Papers for the court (design.md §2, §3.5, §3.7 and §3.8, L5). An agent drafts, a person finishes. */
const tags = ['filings'];
const M = 'filings';

/** Every paper prints the birth date, so a role that hides it gets no paper. */
function requireBirthDate(actor: Actor) {
  if (restrictedFields(actor).has('birth_date')) throw new Problem(403, 'forbidden', 'Papiere enthalten das Geburtsdatum, das Deine Rolle nicht sehen darf.', 'Bitte eine Betreuer:in, Dir das Papier zu geben.', { permission: 'persons:birth_date' });
}

const fixed = () => new Problem(409, 'paper-fixed', 'Dieses Papier ist abgeschlossen und bleibt, wie es ist.', 'Eine Korrektur legt eine neue Fassung an.');
const notFinished = () => new Problem(409, 'paper-open', 'Dieses Papier ist noch ein Entwurf.', 'Schließ es zuerst ab.');
const correctionOpen = (id: string) => new Problem(409, 'correction-open', 'Es ist noch eine Korrektur offen.', 'Schließe sie zuerst ab.', { filingId: id });

async function filingOf(tx: Db, g: Guardianship, id: string, lock = false): Promise<FilingRow> {
  const f = await tx.selectFrom('filing').selectAll().where('id', '=', id).where('guardianship_id', '=', g.id).$if(lock, (q) => q.forUpdate()).executeTakeFirst();
  if (!f) throw notFound('Papier');
  return f;
}

const filled = (v: unknown) => v !== undefined && v !== null && v !== '' && v !== false && !(Array.isArray(v) && !v.length);
const version = (f: FilingRow) => versionOf(f.updated_at);
const dto = (f: FilingRow, outdated: boolean): Filing => ({
  id: f.id, version: version(f), kind: f.kind, coversFrom: f.covers_from, coversTo: f.covers_to, edition: f.version, correctionReason: f.correction_reason, status: f.status, outdated,
  finalisedAt: f.finalised_at?.toISOString() ?? null, submittedOn: f.submitted_on, submittedVia: f.submitted_via, hasProof: f.proof_file_id !== null, pdfSha256: f.pdf_sha256,
});
const outdatedIds = async (tx: Db, gid: string) => new Set((await paperChain(tx, gid)).filter((l) => l.outdated).map((l) => l.filingId));

const packs = (tx: Db, f: FilingRow) =>
  tx.selectFrom('job').innerJoin('file', 'file.id', 'job.result_file_id').select(['file.sha256', 'file.name', 'file.mime_type', 'file.created_at'])
    .where('job.organization_id', '=', f.organization_id).where('job.kind', '=', 'filing_pack').where('job.status', '=', 'done')
    .where(sql<string>`job.params ->> 'filingId'`, '=', f.id)
    // A paper that was opened again and finished anew needs a new folder.
    .where('job.created_at', '>=', f.finalised_at ?? new Date())
    .orderBy('job.created_at', 'desc').executeTakeFirst();

async function detail(tx: Db, g: Guardianship, f: FilingRow, reply: FastifyReply): Promise<FilingDetail> {
  const today = await orgToday(tx, g.organization_id);
  const draft = f.status === 'draft';
  const books = await loadBooks(tx, g.id);
  // A finished paper shows what was printed, never today's books.
  const s = draft ? await buildSnapshot(tx, g, f, today, books) : (f.snapshot as Snapshot);
  const contacts = isReport(f.kind) && f.kind !== 'end_notice'
    ? await tx.selectFrom('contact_note').select(['happened_on', 'kind']).where('guardianship_id', '=', g.id).where('status', '=', 'confirmed').where('happened_on', '>=', f.covers_from).$if(f.kind !== 'initial_report', (q) => q.where('happened_on', '<=', f.covers_to)).execute()
    : [];
  setETag(reply, version(f));
  return {
    ...dto(f, (await outdatedIds(tx, g.id)).has(f.id)),
    content: storedContent.parse(f.content),
    figures: s.figures ?? null,
    checks: draft ? await checksOf(tx, f, today, books) : [],
    facts: {
      consentReservation: g.consent_reservation !== null, includesAssets: g.includes_assets === true, supplement: isSupplement(books, f), contactSummary: contactSummary(contacts),
      filledGroups: (s.groups ?? []).filter((x) => x.items.length).map((x) => x.key),
      accounts: (s.accounts ?? []).map((a) => ({ id: a.id, label: a.label, kind: a.kind, selfManaged: a.selfManaged, state: a.state, differenceCents: a.differenceCents, proven: a.proven })),
      receipts: s.receipts?.length ?? 0,
      packCreatedAt: draft ? null : ((await packs(tx, f))?.created_at.toISOString() ?? null),
    },
  };
}

const fileName = (f: FilingRow, ext: string, prefix = '') => `${prefix}${FILING_LABEL.de[f.kind]}-${f.covers_to}${f.version > 1 ? `-Fassung-${f.version}` : ''}.${ext}`;
const demoOf = async (tx: Db, organizationId: string) => config.demoMode || (await tx.selectFrom('organization').select('is_demo').where('id', '=', organizationId).executeTakeFirstOrThrow()).is_demo;

export const filingsRoutes: FastifyPluginAsyncZod = async (app) => {
  const { db } = app;
  acceptRawBytes(app);

  app.get('/guardianships/:id/filings', { schema: { tags, summary: 'Papiere, je Papier die neueste Fassung', params: gParams, response: { 200: filingList } } }, async (req) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const rows = await db.selectFrom('filing').selectAll().where('guardianship_id', '=', g.id).orderBy('covers_to', 'desc').orderBy('kind').orderBy('version', 'desc').execute();
    const outdated = await outdatedIds(db, g.id);
    const papers = Map.groupBy(rows, (f) => `${f.kind} ${f.covers_to}`);
    return [...papers.values()].map(([newest, ...older]) => ({ ...dto(newest!, outdated.has(newest!.id)), older: older.map((f) => dto(f, outdated.has(f.id))) }));
  });

  app.post('/guardianships/:id/filings', { schema: { tags, summary: 'Papier als Entwurf beginnen; 409 `not-owed`, wenn es nach den Angaben nicht geschuldet ist', params: gParams, body: filingCreate, response: { 201: filingDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    return db.transaction().execute(async (tx) => {
      // The lock keeps two drafts of one paper from being begun at the same moment.
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      const { kind } = req.body;
      const { from, to, owed } = await coversOf(tx, g, req.body);
      const there = await tx.selectFrom('filing').select(['id', 'status', sql<string | null>`snapshot ->> 'endOn'`.as('end_on')]).where('guardianship_id', '=', g.id).where('kind', '=', kind).where('covers_to', '=', to).orderBy('version', 'desc').executeTakeFirst();
      if (there && kind === 'overview' && g.end_on && !req.body.periodId && to > g.end_on && there.status === 'submitted' && !there.end_on) throw new Problem(409, 'paper-exists', 'Die Übersicht für diesen Tag ist schon eingereicht, nennt aber das Ende noch nicht.', 'Öffne sie und beginne eine Korrektur. Dann stehen das Ende und die regelmäßigen Einnahmen und Ausgaben darin.', { filingId: there.id });
      if (there) throw new Problem(409, 'paper-exists', 'Dieses Papier gibt es schon.', 'Öffne es in der Liste der Papiere.', { filingId: there.id });
      if (!owed && !req.body.anyway) throw new Problem(409, 'not-owed', 'Nach Deinen Angaben musst Du dieses Papier nicht einreichen.', 'Hat das Gericht etwas anderes geschrieben, kannst Du es trotzdem beginnen.');
      const f = await tx.insertInto('filing').values({ organization_id: g.organization_id, guardianship_id: g.id, kind, covers_from: from, covers_to: to }).returningAll().executeTakeFirstOrThrow();
      // The report begins with the contacts of its period; the text stays the person's to change.
      let row = f;
      if (kind === 'annual_report' || kind === 'final_report') {
        const { contactSummary: contacts } = (await detail(tx, g, f, reply)).facts;
        if (contacts) row = await tx.updateTable('filing').set({ content: JSON.stringify({ contacts }), agent_fields: isAgent(actor) ? ['contacts'] : [] }).where('id', '=', f.id).returningAll().executeTakeFirstOrThrow();
      }
      await audit(tx, g.organization_id, actor, { action: 'filing.created', entityType: 'filing', entityId: f.id, guardianshipId: g.id, diff: { kind: [null, kind], coversFrom: [null, from], coversTo: [null, to] } });
      reply.status(201);
      return detail(tx, g, row, reply);
    });
  });

  app.get('/guardianships/:id/filings/:filingId', { schema: { tags, summary: 'Ein Papier mit Inhalt, Zahlen und offenen Punkten', params: filingParams, response: { 200: filingDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    return detail(db, g, await filingOf(db, g, req.params.filingId), reply);
  });

  app.patch('/guardianships/:id/filings/:filingId', { schema: { tags, summary: 'Entwurf bearbeiten (If-Match). Der Inhalt wird als Ganzes ersetzt; bei Agenten nur die gesendeten Felder, und nie Text, den ein Mensch geschrieben hat', params: filingParams, body: filingPatch, response: { 200: filingDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const f = await filingOf(tx, g, req.params.filingId, true);
      assertIfMatch(req, version(f));
      if (f.status !== 'draft') throw fixed();
      const parsed = contentFor(f.kind).safeParse(req.body.content ?? {});
      if (!parsed.success) throw new Problem(400, 'validation', 'Diese Felder gehören nicht zu diesem Papier.', undefined, { errors: parsed.error.issues.flatMap((i) => (i.code === 'unrecognized_keys' ? i.keys : [i.path.join('.')])).map((k) => ({ field: `content.${k}`, message: 'Dieses Feld gibt es in diesem Papier nicht.' })) });
      const before = f.content as Record<string, unknown>;
      const agent = isAgent(actor);
      const after = { ...(agent && before), ...(parsed.data as Record<string, unknown>) };
      const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !isDeepStrictEqual(before[k], after[k]));
      // An agent adds and improves its own fields. What a person wrote stays theirs.
      const theirs = agent ? changed.filter((k) => filled(before[k]) && !f.agent_fields.includes(k)) : [];
      if (theirs.length) throw new Problem(409, 'field-taken', 'Dieses Feld hat schon ein Mensch ausgefüllt.', 'Ein Agent ändert nur leere Felder und solche, die er selbst geschrieben hat.', { fields: theirs });
      const agent_fields = [...f.agent_fields.filter((k) => !changed.includes(k)), ...(agent ? changed.filter((k) => filled(after[k])) : [])];
      const row = await tx.updateTable('filing').set({ content: JSON.stringify(after), agent_fields }).where('id', '=', f.id).returningAll().executeTakeFirstOrThrow();
      // Only the names of the fields: the texts are about a person's health and stay out of the log.
      if (changed.length) await audit(tx, g.organization_id, actor, { action: 'filing.updated', entityType: 'filing', entityId: f.id, guardianshipId: g.id, diff: { fields: [null, changed] } });
      return detail(tx, g, row, reply);
    });
  });

  app.delete('/guardianships/:id/filings/:filingId', { schema: { tags, summary: 'Entwurf löschen', params: filingParams, response: { 204: z.null() } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    await db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      const f = await filingOf(tx, g, req.params.filingId, true);
      if (f.status !== 'draft') throw fixed();
      if (f.version > 1 && !isReport(f.kind)) await requireUnchanged(tx, g, f);
      await tx.deleteFrom('filing').where('id', '=', f.id).execute();
      await audit(tx, g.organization_id, actor, { action: 'filing.deleted', entityType: 'filing', entityId: f.id, guardianshipId: g.id, diff: { kind: [f.kind, null], coversTo: [f.covers_to, null], edition: [f.version, null] } });
    });
    reply.status(204);
    return null;
  });

  app.get('/guardianships/:id/filings/:filingId/draft.pdf', { schema: { tags, summary: 'Entwurf als PDF, auf jeder Seite als Entwurf gekennzeichnet', params: filingParams } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    requireBirthDate(actor);
    const f = await filingOf(db, g, req.params.filingId);
    if (f.status !== 'draft') throw fixed();
    const pdf = await renderPaper({ kind: f.kind, snapshot: await buildSnapshot(db, g, f, await orgToday(db, g.organization_id)), draft: true, demo: await demoOf(db, g.organization_id) });
    return sendFile(reply, { name: fileName(f, 'pdf', 'Entwurf-'), mime_type: 'application/pdf' }, pdf, true);
  });

  app.post('/guardianships/:id/filings/:filingId/finalise', { schema: { tags, summary: 'Papier abschließen: speichert Zahlen und PDF und sperrt den Zeitraum; 409 `paper-blocked` nennt offene Punkte', params: filingParams, body: finaliseInput, response: { 200: filingDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      requireBirthDate(actor);
      const f = await filingOf(tx, g, req.params.filingId, true);
      if (f.status !== 'draft') throw fixed();
      const today = await orgToday(tx, g.organization_id);
      const books = await loadBooks(tx, g.id);
      const checks = await checksOf(tx, f, today, books);
      const blockers = checks.filter((c) => c.severity === 'blocker');
      if (blockers.length) throw new Problem(409, 'paper-blocked', 'Dieses Papier ist noch nicht fertig.', `Noch offen: ${blockers.map((c) => c.text).join(' ')}`, { checks: blockers });
      const open = checks.filter((c) => !req.body.confirmedChecks.includes(c.key));
      if (open.length) throw new Problem(409, 'warnings-open', 'Bitte bestätige zuerst die offenen Hinweise.', `Noch nicht bestätigt: ${open.map((c) => c.text).join(' ')}`, { checks: open });
      const snapshot = JSON.stringify({ ...(await buildSnapshot(tx, g, f, today, books)), confirmedChecks: [...new Set(checks.map((c) => c.key))] } satisfies Snapshot);
      // Printed from the JSON as it is stored, so the same snapshot always gives this file.
      const pdf = await renderPaper({ kind: f.kind, snapshot: JSON.parse(snapshot), draft: false, demo: await demoOf(tx, g.organization_id) });
      const sha256 = await putBlob(pdf);
      const file = await tx.insertInto('file').values({ organization_id: g.organization_id, guardianship_id: g.id, purpose: 'filing', name: fileName(f, 'pdf'), mime_type: 'application/pdf', sha256, size_bytes: pdf.length, uploaded_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      const row = await tx.updateTable('filing').set({ status: 'final', snapshot, pdf_file_id: file.id, pdf_sha256: sha256, finalised_at: new Date(), finalised_by: actor.userId }).where('id', '=', f.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, g.organization_id, actor, { action: 'filing.finalised', entityType: 'filing', entityId: f.id, guardianshipId: g.id, diff: { status: ['draft', 'final'], sha256: [null, sha256], confirmedChecks: [null, req.body.confirmedChecks] } });
      return detail(tx, g, row, reply);
    });
  });

  app.post('/guardianships/:id/filings/:filingId/reopen', { schema: { tags, summary: 'Abgeschlossenes, noch nicht eingereichtes Papier wieder öffnen', params: filingParams, body: z.object({}).optional(), response: { 200: filingDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      const f = await filingOf(tx, g, req.params.filingId, true);
      if (f.status === 'draft') throw notFinished();
      if (f.status === 'submitted') throw fixed();
      const row = await tx.updateTable('filing').set({ status: 'draft', snapshot: null, pdf_file_id: null, pdf_sha256: null, finalised_at: null, finalised_by: null }).where('id', '=', f.id).returningAll().executeTakeFirstOrThrow();
      // Only now: a file row takes the papers that point to it along.
      await tx.deleteFrom('file').where('id', '=', f.pdf_file_id!).execute();
      await audit(tx, g.organization_id, actor, { action: 'filing.reopened', entityType: 'filing', entityId: f.id, guardianshipId: g.id, diff: { status: ['final', 'draft'] } });
      return detail(tx, g, row, reply);
    });
  });

  app.post('/guardianships/:id/filings/:filingId/submit', { schema: { tags, summary: 'Tag und Weg der Einreichung festhalten oder berichtigen', params: filingParams, body: submitInput, response: { 200: filingDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const f = await filingOf(tx, g, req.params.filingId, true);
      if (f.status === 'draft') throw notFinished();
      const { submittedOn, via } = req.body;
      if (submittedOn > (await orgToday(tx, g.organization_id))) throw new Problem(400, 'validation', 'Die Eingaben sind nicht gültig.', undefined, { errors: [{ field: 'submittedOn', message: 'Dieser Tag liegt noch in der Zukunft.' }] });
      const row = await tx.updateTable('filing').set({ status: 'submitted', submitted_on: submittedOn, submitted_via: via }).where('id', '=', f.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, g.organization_id, actor, { action: 'filing.submitted', entityType: 'filing', entityId: f.id, guardianshipId: g.id, diff: { submittedOn: [f.submitted_on, submittedOn], submittedVia: [f.submitted_via, via] } });
      return detail(tx, g, row, reply);
    });
  });

  app.post('/guardianships/:id/filings/:filingId/correct', { schema: { tags, summary: 'Korrektur beginnen: neue Fassung als Entwurf, öffnet nur den Zeitraum dieses Papiers', params: filingParams, body: correctInput, response: { 201: filingDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write', { lock: true });
      const f = await filingOf(tx, g, req.params.filingId, true);
      if (f.status !== 'submitted') throw new Problem(409, 'not-submitted', 'Dieses Papier ist noch nicht eingereicht.', 'Solange es nicht eingereicht ist, kannst Du es wieder öffnen und ändern.');
      const newest = await tx.selectFrom('filing').select(['id', 'version', 'status']).where('guardianship_id', '=', g.id).where('kind', '=', f.kind).where('covers_to', '=', f.covers_to).orderBy('version', 'desc').executeTakeFirstOrThrow();
      if (newest.status !== 'submitted') throw correctionOpen(newest.id);
      if (newest.id !== f.id) throw new Problem(409, 'newer-version', 'Es gibt schon eine neuere Fassung.', 'Beginne die Korrektur dort.', { filingId: newest.id });
      const row = await tx.insertInto('filing').values({ organization_id: g.organization_id, guardianship_id: g.id, kind: f.kind, covers_from: f.covers_from, covers_to: f.covers_to, version: f.version + 1, correction_reason: req.body.reason, content: JSON.stringify(f.content) }).returningAll().executeTakeFirstOrThrow();
      await audit(tx, g.organization_id, actor, { action: 'filing.corrected', entityType: 'filing', entityId: row.id, guardianshipId: g.id, diff: { edition: [f.version, row.version], reason: [null, req.body.reason] } });
      reply.status(201);
      return detail(tx, g, row, reply);
    });
  });

  app.get('/guardianships/:id/filings/:filingId/file', { schema: { tags, summary: 'Das abgeschlossene Papier als PDF', params: filingParams, querystring: fileQuery } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    requireBirthDate(actor);
    const f = await filingOf(db, g, req.params.filingId);
    if (f.status === 'draft') throw notFinished();
    return sendFile(reply, { name: fileName(f, 'pdf'), mime_type: 'application/pdf' }, await getBlob(f.pdf_sha256!), req.query.inline);
  });

  app.get('/guardianships/:id/filings/:filingId/table.xlsx', { schema: { tags, summary: 'Kontenblätter als Tabelle, ein Blatt je Konto', params: filingParams } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    const f = await filingOf(db, g, req.params.filingId);
    const s = f.status === 'draft' ? await buildSnapshot(db, g, f, await orgToday(db, g.organization_id)) : (f.snapshot as Snapshot);
    if (!s.accounts?.some((a) => a.hasLedger && !a.selfManaged) || (f.kind !== 'account' && f.kind !== 'final_account')) throw notFound('Kontenblatt');
    return sendFile(reply, { name: fileName(f, 'xlsx', 'Kontenblaetter-'), mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, accountTable(s));
  });

  app.post('/guardianships/:id/filings/:filingId/pack', { schema: { tags, summary: 'Mappe für das Gericht erstellen (ZIP, Hintergrundaufgabe)', params: filingParams, body: z.object({}).optional(), response: { 202: jobSchema } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      requireBirthDate(actor);
      const f = await filingOf(tx, g, req.params.filingId, true);
      if (f.status === 'draft') throw notFinished();
      reply.status(202);
      const running = await tx.selectFrom('job').selectAll().where('organization_id', '=', g.organization_id).where('kind', '=', 'filing_pack').where('status', 'in', ['queued', 'running']).where('created_by', '=', actor.userId).where(sql<string>`params ->> 'filingId'`, '=', f.id).executeTakeFirst();
      return jobDto(running ?? (await tx.insertInto('job').values({ organization_id: g.organization_id, kind: 'filing_pack', created_by: actor.userId, params: JSON.stringify({ guardianshipId: g.id, filingId: f.id }) }).returningAll().executeTakeFirstOrThrow()));
    });
  });

  app.get('/guardianships/:id/filings/:filingId/pack', { schema: { tags, summary: 'Die neueste fertige Mappe dieser Fassung', params: filingParams } }, async (req, reply) => {
    const actor = requireActor(req);
    const g = await openGuardianship(db, actor, req.params.id, M, 'read');
    requireBirthDate(actor);
    const f = await filingOf(db, g, req.params.filingId);
    const pack = await packs(db, f);
    if (!pack) throw notFound('Mappe');
    return sendFile(reply, pack, await getBlob(pack.sha256));
  });

  app.post('/guardianships/:id/filings/:filingId/proof', { schema: { tags, summary: 'Nachweis der Einreichung hochladen (Body: PDF oder Bild als application/octet-stream, Name im Header X-File-Name)', params: filingParams, consumes: ['application/octet-stream'], response: { 201: filingDetail } } }, async (req, reply) => {
    const actor = requireActor(req);
    requirePerson(actor);
    const bytes = bytesOf(req.body);
    const mime_type = readReceipt(bytes).mimeType;
    const name = uploadName(req, undefined);
    await openGuardianship(db, actor, req.params.id, M, 'write');
    await assertCanAdd(db, actor.organizationId, 'file', bytes.length);
    return db.transaction().execute(async (tx) => {
      const g = await openGuardianship(tx, actor, req.params.id, M, 'write');
      const f = await filingOf(tx, g, req.params.filingId, true);
      if (f.status === 'draft') throw notFinished();
      const sha256 = await putBlob(bytes);
      const file = await tx.insertInto('file').values({ organization_id: g.organization_id, guardianship_id: g.id, purpose: 'filing', name, mime_type, sha256, size_bytes: bytes.length, uploaded_by: actor.userId }).returning('id').executeTakeFirstOrThrow();
      const row = await tx.updateTable('filing').set({ proof_file_id: file.id }).where('id', '=', f.id).returningAll().executeTakeFirstOrThrow();
      if (f.proof_file_id) await tx.deleteFrom('file').where('id', '=', f.proof_file_id).execute();
      await audit(tx, g.organization_id, actor, { action: 'filing.submitted', entityType: 'filing', entityId: f.id, guardianshipId: g.id, diff: { proofSha256: [null, sha256] } });
      reply.status(201);
      return detail(tx, g, row, reply);
    });
  });
};

/** While the books of the period differ from the handed-in paper, its correction cannot just go: the two would contradict each other. */
async function requireUnchanged(tx: Db, g: Guardianship, f: FilingRow) {
  const before = await tx.selectFrom('filing').select('snapshot').where('guardianship_id', '=', g.id).where('kind', '=', f.kind).where('covers_to', '=', f.covers_to).where('version', '=', f.version - 1).executeTakeFirstOrThrow();
  const was = before.snapshot as Snapshot;
  const now = JSON.parse(JSON.stringify(await buildSnapshot(tx, g, f, await orgToday(tx, g.organization_id)))) as Snapshot;
  const printed = (s: Snapshot) => [s.totals, s.figures, (s.accounts ?? []).map((a) => a.rows), (s.groups ?? []).map((x) => x.items)];
  if (!isDeepStrictEqual(printed(was), printed(now))) throw new Problem(409, 'correction-changed', 'Die Zahlen weichen schon von der eingereichten Fassung ab.', 'Mach die Änderungen rückgängig oder schließ die Korrektur ab.');
}
