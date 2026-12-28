import { sql, type Insertable, type Selectable } from 'kysely';
import type { z } from 'zod';
import type { Db, ImportRunTable, LedgerEntryTable } from '../../db.ts';
import type { importCommit, ImportPreview, ImportRow, ImportRun } from '../../../shared/betreuung/imports.ts';
import { addDays, periodEnd } from '../../../shared/dates.ts';
import { audit, type AuditActor } from '../../audit.ts';
import { getBlob } from '../../files/store.ts';
import { notFound, Problem } from '../../http/problem.ts';
import { orgToday } from '../../tenant.ts';
import { balanceOn, loadBooks, type Account } from '../balance.ts';
import { requireOpenDay } from '../lock.ts';
import { classify, inLedger, withOccurrence } from './classify.ts';
import { importerFor, type ParsedFile } from './index.ts';
import { layoutOf, parseMapped, validation, type Mapping } from './mapping.ts';
import { textOf } from './sheet.ts';

/** Preview, commit and undo of a bank file (design.md §3.6, steps 3 and 7 to 9). */
export type Run = Selectable<ImportRunTable>;
/** `import_run.rows` while the run is a preview: what the file says, and what the person was shown. */
export interface Stored { file: ParsedFile; rows: ImportRow[] }

const outdated = () => new Problem(409, 'preview-outdated', 'Die Vorschau stimmt nicht mehr.', 'Seit der Vorschau hat sich im Kassenbuch etwas geändert. Es wurde nichts eingetragen. Sieh die Zeilen noch einmal durch.');
const alreadyDone = () => new Problem(409, 'import-done', 'Dieser Import ist schon abgeschlossen.', 'Lade die Seite neu, um das Ergebnis zu sehen.');

export async function runOf(tx: Db, guardianshipId: string, importId: string, lock = false): Promise<Run> {
  const run = await tx.selectFrom('import_run').selectAll().where('id', '=', importId).where('guardianship_id', '=', guardianshipId).$if(lock, (q) => q.forUpdate()).executeTakeFirst();
  if (!run) throw notFound('Import');
  return run;
}

export async function accountOf(tx: Db, guardianshipId: string, accountId: string, lock = false): Promise<Account> {
  const a = await tx.selectFrom('money_account').selectAll().where('id', '=', accountId).where('guardianship_id', '=', guardianshipId).$if(lock, (q) => q.forUpdate()).executeTakeFirst();
  if (!a) throw notFound('Konto');
  return a;
}

/** The parsed file, or null when no importer knows it and no mapping for its header row is remembered. */
export async function readBankFile(tx: Db, organizationId: string, text: string): Promise<ParsedFile | null> {
  const importer = importerFor(text);
  if (importer) return importer.parse({ text });
  const { headerHash } = layoutOf(text);
  const known = headerHash && (await tx.selectFrom('import_mapping').select('mapping').where('organization_id', '=', organizationId).where('header_hash', '=', headerHash).executeTakeFirst());
  if (!known) return null;
  try {
    return parseMapped(text, known.mapping as Mapping);
  } catch (e) {
    // The remembered columns no longer fit: ask again instead of refusing a file the person can still map.
    if (e instanceof Problem) return null;
    throw e;
  }
}

/** The file has to belong to this account and has to say something. */
export async function requireOwnFile(tx: Db, account: Account, file: ParsedFile) {
  if (file.ownIban) {
    const other = await tx.selectFrom('money_account').select('id').where('guardianship_id', '=', account.guardianship_id).where('iban', '=', file.ownIban).where('id', '<>', account.id).executeTakeFirst();
    if (other || (account.iban !== null && account.iban !== file.ownIban)) throw new Problem(422, 'wrong-account', 'Diese Datei gehört zu einem anderen Konto.', 'Die IBAN in der Datei ist nicht die dieses Kontos. Es wurde nichts eingetragen.', other && { accountId: other.id });
  }
  if (!file.rows.length && (file.closingCents === null || file.coversTo === null)) throw new Problem(422, 'no-bookings', 'In dieser Datei steht keine Buchung.', 'Wähle bei der Bank einen längeren Zeitraum. Es wurde nichts eingetragen.');
}

const countsOf = (rows: ImportRow[], skipped: ParsedFile['skipped']): ImportRun['counts'] => {
  const n: Record<string, number> = {};
  for (const s of [...rows.map((r) => r.state), ...skipped.map((s) => s.reason)]) n[s] = (n[s] ?? 0) + 1;
  return n;
};

/** Columns of a run in preview, with the rows classified against the ledger of this moment. */
export async function previewColumns(tx: Db, account: Account, file: ParsedFile) {
  const rows = await classify(tx, account, file);
  return {
    format: file.format, covers_from: file.coversFrom, covers_to: file.coversTo, opening_cents: file.openingCents, closing_cents: file.closingCents,
    counts: JSON.stringify(countsOf(rows, file.skipped)), rows: JSON.stringify({ file, rows } satisfies Stored),
  };
}

export const textOfRun = async (tx: Db, run: Run) => textOf(await getBlob((await tx.selectFrom('file').select('sha256').where('id', '=', run.file_id).executeTakeFirstOrThrow()).sha256));

/** Rows are kept for 24 hours; after that the stored file is read again. */
export async function refresh(tx: Db, run: Run, account: Account): Promise<Run> {
  const file = (run.rows as Stored | null)?.file ?? (await readBankFile(tx, run.organization_id, await textOfRun(tx, run)));
  return file ? { ...run, ...(await previewColumns(tx, account, file)) } : run;
}

export async function runDto(tx: Db, run: Run): Promise<ImportRun> {
  const { name } = await tx.selectFrom('file').select('name').where('id', '=', run.file_id).executeTakeFirstOrThrow();
  return {
    id: run.id, accountId: run.account_id, fileName: name, format: run.format, status: run.status, coversFrom: run.covers_from, coversTo: run.covers_to,
    openingCents: run.opening_cents, closingCents: run.closing_cents, counts: jsonOf<ImportRun['counts']>(run.counts), createdAt: run.created_at.toISOString(),
    committedAt: run.committed_at?.toISOString() ?? null, undoneAt: run.undone_at?.toISOString() ?? null,
  };
}
/** A refreshed run carries its JSON columns as they are written, a loaded one as they are read. */
const jsonOf = <T>(v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v) as T;

export const mayStartLedger = (a: Account) => a.ledger_from === null && a.kind !== 'care_home' && !a.self_managed;

export async function previewDto(tx: Db, run: Run, account: Account): Promise<ImportPreview> {
  const current = run.rows ? run : await refresh(tx, run, account);
  const stored = jsonOf<Stored | null>(current.rows);
  const layout = current.format === 'mapping' ? layoutOf(await textOfRun(tx, run)) : null;
  const base = {
    ...(await runDto(tx, current)), needsMapping: !stored, columns: layout?.columns ?? [], sample: layout?.body.slice(0, 5).map((r) => r.cells) ?? [], rows: stored?.rows ?? [],
    gap: null, needsBalance: !!stored && stored.file.closingCents === null, computedClosingCents: null, startsLedger: mayStartLedger(account),
  };
  if (!stored) return base;
  const { coversFrom, coversTo } = stored.file;
  // The nearest import before this file, when it ended earlier than the day before.
  const before = await tx.selectFrom('import_run').select((eb) => eb.fn.max('covers_to').as('to')).where('account_id', '=', account.id).where('status', '=', 'committed').where('covers_from', '<=', coversFrom).executeTakeFirst();
  const gapFrom = before?.to ? addDays(before.to, 1) : null;
  const ledger = coversTo && account.ledger_from !== null && coversTo >= account.ledger_from ? balanceOn(await loadBooks(tx, run.guardianship_id), account, coversTo) : null;
  return {
    ...base,
    gap: gapFrom && coversFrom && gapFrom < coversFrom ? { from: gapFrom, to: addDays(coversFrom, -1) } : null,
    computedClosingCents: ledger === null ? null : ledger + stored.rows.reduce((n, r) => n + (r.state === 'new' ? r.amountCents : 0), 0),
  };
}

// ---- Commit -----------------------------------------------------------------------------------------------------------

type Commit = z.infer<typeof importCommit>;
const field = (name: string, message: string) => validation([{ field: name, message }]);
const sum = (rows: { amountCents: number }[]) => rows.reduce((n, r) => n + r.amountCents, 0);

/** What the bank says for any day of the file: the opening before its first row, and the last day it covers. Never read from the ledger. */
function bankBalance(file: ParsedFile, input: Commit, today: string) {
  let { openingCents } = file;
  let coversTo = file.coversTo!;
  if (file.closingCents === null) {
    if (input.coversTo === undefined || input.closingCents === undefined) throw field('closingCents', 'Bitte Tag und Bestand vom Kontoauszug eintragen.');
    if (input.coversTo < file.coversFrom! || input.coversTo > today) throw field('coversTo', 'Bitte einen Tag ab der ersten Buchung der Datei bis heute wählen.');
    // The printed balance fixes one day; the rows of the file lead from there to every other day.
    openingCents = input.closingCents - sum(file.rows.filter((r) => r.bookedOn <= input.coversTo!));
    if (input.coversTo > coversTo) coversTo = input.coversTo;
  }
  return { coversTo, at: (day: string) => openingCents! + sum(file.rows.filter((r) => r.bookedOn <= day)) };
}

/** Month ends and cut-offs inside the file, its last day, and the day before the ledger starts: an export of January to December also answers for 31 October. */
async function balanceDays(tx: Db, account: Account, from: string, to: string, today: string) {
  const days = new Set([to]);
  for (let d = periodEnd(from, 1); d <= to; d = periodEnd(addDays(d, 1), 1)) days.add(d);
  for (const p of await tx.selectFrom('reporting_period').select('ends_on').where('guardianship_id', '=', account.guardianship_id).where('ends_on', '>=', from).where('ends_on', '<=', to).execute()) days.add(p.ends_on);
  const eve = account.ledger_from !== null && account.ledger_from > account.tracked_from ? addDays(account.ledger_from, -1) : null;
  if (eve && eve >= addDays(from, -1) && eve <= to) days.add(eve);
  const wanted = [...days].filter((d) => d <= today && (d >= account.tracked_from || d === eve) && (account.closed_on === null || d <= account.closed_on)).sort();
  if (!wanted.length) return [];
  // A locked day keeps what its paper was made from.
  const { rows } = await sql<{ d: string }>`select d::text as d from unnest(${wanted}::date[]) as d where not ob_is_locked(${account.guardianship_id}, d) order by d`.execute(tx);
  return rows.map((r) => r.d);
}

/** Books the preview. The caller runs it in a transaction; throws `preview-outdated` when the ledger changed since the preview. */
export async function commitRun(tx: Db, actor: AuditActor & { organizationId: string }, guardianshipId: string, importId: string, input: Commit): Promise<Run> {
  // Account first, then run: the same order everywhere, so two commits wait instead of blocking each other.
  let account = await accountOf(tx, guardianshipId, (await runOf(tx, guardianshipId, importId)).account_id, true);
  const run = await runOf(tx, guardianshipId, importId, true);
  if (run.status !== 'preview') throw alreadyDone();
  const stored = run.rows as Stored | null;
  if (!stored) throw outdated();
  const { file } = stored;
  const states = await classify(tx, account, file);
  const seen = (rows: ImportRow[]) => JSON.stringify(rows.map((r) => [r.line, r.state, r.similarTo?.entryId]));
  if (seen(states) !== seen(stored.rows)) throw outdated();

  const today = await orgToday(tx, run.organization_id);
  const bank = bankBalance(file, input, today);
  const startsNow = input.startLedgerFrom !== undefined;
  if (startsNow) {
    const start = input.startLedgerFrom!;
    if (!mayStartLedger(account)) throw outdated();
    // Later than the first day of the account, the ledger opens with a balance only this file can give.
    if (start !== account.tracked_from && (start < account.tracked_from || start < file.coversFrom! || start > bank.coversTo)) throw field('startLedgerFrom', 'Bitte einen Tag wählen, den die Datei enthält.');
    account = await tx.updateTable('money_account').set({ ledger_from: start }).where('id', '=', account.id).returningAll().executeTakeFirstOrThrow();
  }

  const decisions = new Map(input.decisions.map((d) => [d.line, d.take]));
  const undecided = states.find((s) => s.state === 'similar' && !decisions.has(s.line));
  if (undecided) throw field('decisions', 'Bitte bei jeder ähnlichen Buchung entscheiden, ob es dieselbe ist.');
  // Without a ledger only the balances are kept.
  const taken = withOccurrence(file.rows).filter((r, i) => {
    const s = states[i]!;
    return account.ledger_from !== null && inLedger(account, r.row.bookedOn) && (s.state === 'new' || (s.state === 'similar' && decisions.get(s.line) === 'new'));
  });
  if (taken.length) await requireOpenDay(tx, guardianshipId, taken[0]!.row.bookedOn);

  const child = { organization_id: run.organization_id, guardianship_id: guardianshipId, account_id: account.id, import_run_id: run.id };
  const now = new Date();
  const cut = (s: string, max: number) => s.slice(0, max) || null;
  const values = taken.map(({ row, fingerprint, occurrence }): Insertable<LedgerEntryTable> => ({
    ...child, source: 'import', status: 'confirmed', booked_on: row.bookedOn, value_on: row.valueOn, amount_cents: row.amountCents, counterparty: cut(row.counterparty, 300),
    counterparty_iban: row.counterpartyIban, purpose: cut(row.purpose, 2000), bank_ref: row.bankRef, fingerprint, occurrence, raw: JSON.stringify(row.raw),
    created_by: actor.userId, confirmed_by: actor.userId, confirmed_at: now,
  }));
  // Oldest first, because `position` keeps the order within a day; in parts, because a statement takes 65,535 values.
  for (let i = 0; i < values.length; i += 500) await tx.insertInto('ledger_entry').values(values.slice(i, i + 500)).execute();
  const days = await balanceDays(tx, account, file.coversFrom!, bank.coversTo, today);
  if (days.length) await tx.insertInto('account_statement').values(days.map((d) => ({ ...child, source: 'import' as const, covers_to: d, closing_cents: bank.at(d) }))).execute();

  const booked = taken.length;
  const similar = states.filter((s) => s.state === 'similar').length - taken.filter((t) => states.find((s) => s.line === t.row.line)!.state === 'similar').length;
  const known = states.filter((s) => s.state === 'known').length;
  const counts = { ...countsOf([], file.skipped), new: booked, known, similar, outside: states.length - booked - known - similar, ...(startsNow && { startedLedger: 1 }) };
  // Rows are cleared, but the balance check must still be able to name a pending booking that was left out (causes.ts).
  const skipped = file.skipped.filter((s) => s.reason === 'pending' && s.bookedOn && s.amountCents !== undefined);
  const done = await tx.updateTable('import_run').set({ status: 'committed', rows: null, covers_to: bank.coversTo, counts: JSON.stringify({ ...counts, ...(skipped.length && { skipped }) }), committed_at: now }).where('id', '=', run.id).returningAll().executeTakeFirstOrThrow();
  await audit(tx, run.organization_id, actor, { action: 'import.committed', entityType: 'import_run', entityId: run.id, guardianshipId: run.guardianship_id, diff: { format: [null, run.format], ...Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, [null, n]])) } });
  return done;
}

/** Takes the bookings and balances of a run away again. A locked day among them stops it: the triggers refuse with `period-locked`. */
export async function undoRun(tx: Db, actor: AuditActor, guardianshipId: string, importId: string): Promise<Run> {
  await accountOf(tx, guardianshipId, (await runOf(tx, guardianshipId, importId)).account_id, true);
  const run = await runOf(tx, guardianshipId, importId, true);
  if (run.status !== 'committed') throw new Problem(409, 'import-not-booked', 'Dieser Import ist nicht gebucht.', 'Lade die Seite neu, um den Stand zu sehen.');
  const first = await tx.selectFrom('ledger_entry').select((eb) => eb.fn.min('booked_on').as('day')).where('import_run_id', '=', run.id).executeTakeFirst();
  if (first?.day) await requireOpenDay(tx, guardianshipId, first.day);
  const { numDeletedRows } = await tx.deleteFrom('ledger_entry').where('import_run_id', '=', run.id).executeTakeFirstOrThrow();
  await tx.deleteFrom('account_statement').where('import_run_id', '=', run.id).execute();
  // The ledger this file started goes with it, unless bookings from elsewhere stand in it by now.
  if ((run.counts as { startedLedger?: number }).startedLedger) {
    await tx.updateTable('money_account').set({ ledger_from: null }).where('id', '=', run.account_id).where((eb) => eb.not(eb.exists(eb.selectFrom('ledger_entry').select('id').where('account_id', '=', run.account_id)))).execute();
  }
  await audit(tx, run.organization_id, actor, { action: 'import.undone', entityType: 'import_run', entityId: run.id, guardianshipId: run.guardianship_id, diff: { bookings: [Number(numDeletedRows), 0] } });
  return tx.updateTable('import_run').set({ status: 'undone', undone_at: new Date() }).where('id', '=', run.id).returningAll().executeTakeFirstOrThrow();
}
