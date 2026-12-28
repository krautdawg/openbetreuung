import type { Db } from '../../db.ts';
import { MONEY_FILINGS, type FilingKind } from '../../../shared/betreuung/common.ts';
import { lacksPurpose } from '../../../shared/betreuung/entries.ts';
import type { Range } from '../../../shared/betreuung/figures.ts';
import { GROUP_LABEL, isReport, missingSections, SECTION_LABEL, storedContent, type PaperCheck, type SectionKey } from '../../../shared/betreuung/filings.ts';
import { FILING_LABEL } from '../../../shared/betreuung/labels.ts';
import { isExempt } from '../../../shared/betreuung/owed.ts';
import { addDays, formatDate } from '../../../shared/dates.ts';
import type { Guardianship } from '../access.ts';
import { checkAccount, loadBooks, type Books } from '../balance.ts';
import { coverageOf } from '../coverage.ts';
import { yearEnd } from '../cutoffs.ts';
import { closingBefore } from '../lock.ts';
import { unlinkedTransfers } from '../transfers.ts';
import { figuresOf, isSupplement, type FilingRow } from './figures.ts';
import { buildSnapshot } from './snapshot.ts';
import { euro } from './words.ts';

export const owedFacts = (g: Guardianship) => ({
  includesAssets: g.includes_assets, relationship: g.relationship, courtExemptOn: g.court_exempt_on, exemptionLiftedOn: g.exemption_lifted_on,
  initialReportRequestedOn: g.initial_report_requested_on, endReason: g.end_reason, endOn: g.end_on,
});

/**
 * The yearly money papers a guardianship owes, one per cut-off except the closing one: a Rechnungslegung, or a
 * Vermögensübersicht: at every cut-off, or at every n-th one where the court asks for one every n years (design.md §3.2).
 */
export function yearlyMoneyPapers(g: Guardianship, periods: { ends_on: string; set_by: string }[]) {
  if (!g.includes_assets || !g.books_from) return [];
  let passed = 0;
  return periods.flatMap((p): { kind: 'account' | 'overview'; endsOn: string }[] => {
    if (p.set_by === 'end' || (g.end_on !== null && p.ends_on >= g.end_on)) return [];
    const exempt = isExempt(owedFacts(g), p.ends_on);
    if (exempt && ++passed < g.overview_interval_years) return [];
    passed = 0;
    return [{ kind: exempt ? 'overview' : 'account', endsOn: p.ends_on }];
  });
}

/** Blockers and warnings of a paper (design.md §3.5). */
export async function checksOf(tx: Db, filing: FilingRow, today: string, loaded?: Books): Promise<PaperCheck[]> {
  const g = await tx.selectFrom('guardianship').selectAll().where('id', '=', filing.guardianship_id).executeTakeFirstOrThrow();
  const books = loaded ?? (await loadBooks(tx, g.id));
  const content = storedContent.parse(filing.content);
  const { kind } = filing;
  const range: Range = { from: filing.covers_from, to: filing.covers_to };
  const out: PaperCheck[] = [];
  const add = (severity: PaperCheck['severity'], key: PaperCheck['key'], text: string, more: Omit<Partial<PaperCheck>, 'severity' | 'key' | 'text'> = {}) => out.push({ key, severity, text, ...more });
  const to = formatDate(range.to);
  const isAccount = kind === 'account' || kind === 'final_account';
  const isMoney = (MONEY_FILINGS as readonly FilingKind[]).includes(kind);
  const inDays = (d: string) => d >= range.from && d <= range.to;

  // ---- Every paper about a period waits until the period is over. The end notice may go out on the last day itself.
  if (kind !== 'inventory' && kind !== 'initial_report' && (kind === 'end_notice' ? range.to > today : range.to >= today)) add('blocker', 'period-running', `Der Zeitraum läuft noch bis ${to}.`, { day: range.to });

  // ---- Reports
  if (isReport(kind)) {
    const missing = missingSections(kind, content, { consentReservation: g.consent_reservation !== null, includesAssets: g.includes_assets === true });
    if (missing.length) add('blocker', 'answers-missing', `Diese Punkte sind noch leer: ${missing.map((k) => SECTION_LABEL.de[k]).join('; ')}.`, { items: missing });
    if (kind === 'annual_report' && !content.notDiscussed && !(content.discussedOn && content.discussedOn <= today)) add('blocker', 'not-discussed', 'Es fehlt, wann Du den Bericht mit der betreuten Person besprochen hast oder welcher der beiden gesetzlichen Gründe dagegen sprach.');
    if (kind === 'annual_report' || kind === 'final_report') {
      const contact = await tx.selectFrom('contact_note').select('id').where('guardianship_id', '=', g.id).where('status', '=', 'confirmed').where('happened_on', '>=', range.from).where('happened_on', '<=', range.to).executeTakeFirst();
      if (!contact) add('warning', 'no-contacts', 'Für den Zeitraum ist kein Kontakt festgehalten.');
    }
  }

  // ---- An agent's words are read before they are signed.
  if (filing.agent_fields.length) add('warning', 'agent-text', `Zuletzt von einem Agenten geschrieben: ${filing.agent_fields.map((k) => SECTION_LABEL.de[k as SectionKey] ?? k).join('; ')}. Lies es, bevor Du abschließt.`, { items: filing.agent_fields });

  // ---- Balances
  const figures = figuresOf(books, filing);
  if (figures && isMoney) {
    for (const f of figures.accounts) {
      const a = books.accounts.find((x) => x.id === f.id)!;
      if (a.self_managed) {
        if (isAccount && !content.selfManaged?.[a.id]) add('blocker', 'self-managed-proof', `Zu ${a.label} fehlt die Erklärung der betreuten Person oder Deine eigene Versicherung.`, { accountId: a.id });
        continue;
      }
      const c = checkAccount(books, a, range);
      const day = formatDate(c.day);
      if (c.state === 'differs') add('blocker', 'balance-differs', c.differenceCents ? `${a.label} weicht am ${day} um ${euro(Math.abs(c.differenceCents))} ab.` : `Für ${a.label} gibt es am ${day} zwei verschiedene Bestände.`, { accountId: a.id, day: c.day, ...(c.differenceCents && { amountCents: c.differenceCents }) });
      else if (c.openingMissing) add('blocker', 'balance-missing', `Für ${a.label} fehlt der Bestand am ${formatDate(addDays(a.ledger_from!, -1))}, dem Tag vor der ersten Buchung.`, { accountId: a.id, day: addDays(a.ledger_from!, -1) });
      else if (c.state === 'missing') add('blocker', 'balance-missing', `Für ${a.label} fehlt der Bestand am ${day}.${c.otherDay ? ` Es gibt einen vom ${formatDate(c.otherDay)}.` : ''}`, { accountId: a.id, day: c.day });
      const from = a.tracked_from > range.from ? a.tracked_from : range.from;
      if (isAccount && a.kind !== 'care_home' && (a.ledger_from === null || a.ledger_from > from)) add('blocker', 'ledger-missing', `Für ${a.label} fehlen die Buchungen ab dem ${formatDate(from)}.`, { accountId: a.id, day: from });
      // The day before the paper begins, for an account that only keeps balances.
      else if (isAccount && f.full.openingCents === null && !c.openingMissing) add('blocker', 'balance-missing', `Für ${a.label} fehlt der Bestand am ${formatDate(addDays(range.from, -1))}.`, { accountId: a.id, day: addDays(range.from, -1) });
      const left = f.full.removedCents ?? 0;
      const moved = books.accounts.some((x) => x.id !== a.id && x.iban !== null && x.iban === a.iban && x.tracked_from === addDays(a.closed_on ?? '1900-01-01', 1));
      if (isAccount && left !== 0 && !moved) add('warning', 'closed-with-money', `${a.label} ist am ${formatDate(a.closed_on)} mit ${euro(-left)} geschlossen worden.`, { accountId: a.id, amountCents: -left, day: a.closed_on! });
    }
  }
  if (figures) {
    const items = figures.assets.filter((f) => [f.full.closingCents, ...(isAccount ? [f.full.openingCents, f.full.addedCents, f.full.removedCents] : [])].includes(null)).map((f) => f.label);
    if (items.length) add('blocker', 'value-missing', `Ohne Wert zum ${to}: ${items.join(', ')}.`, { items });
  }
  if (kind === 'inventory' && !isSupplement(books, filing)) {
    const open = (await buildSnapshot(tx, g, filing, today, books)).groups.filter((x) => !x.items.length && !x.none).map((x) => x.key);
    if (open.length) add('blocker', 'group-unanswered', `Ohne Eintrag und ohne „nicht vorhanden“: ${open.map((k) => GROUP_LABEL.de[k]).join('; ')}.`, { items: open });
  }

  // ---- The overview at the end also lists what comes in and goes out regularly (§ 1872 (2) BGB).
  if (kind === 'overview' && g.end_on !== null && range.to >= g.end_on) {
    const empty = (await buildSnapshot(tx, g, filing, today, books)).groups.filter((x) => (x.key === 'income' || x.key === 'expenses') && !x.items.length).map((x) => x.key);
    if (empty.length) add('warning', 'regular-missing', `Zum Ende der Betreuung nicht eingetragen: ${empty.map((k) => GROUP_LABEL.de[k]).join(' und ')}.`, { items: empty });
  }

  // ---- Order of the papers
  if (isMoney) {
    const periods = await tx.selectFrom('reporting_period').select(['ends_on', 'set_by']).where('guardianship_id', '=', g.id).orderBy('ends_on').execute();
    const finished = await tx.selectFrom('filing').select(['kind', 'covers_to']).where('guardianship_id', '=', g.id).where('status', '<>', 'draft').execute();
    const marks = await tx.selectFrom('duty_mark').select(['rule_key', 'occurrence']).where('guardianship_id', '=', g.id).where((eb) => eb.or([eb('done_on', 'is not', null), eb('not_needed_reason', 'is not', null)])).execute();
    const marked = (rule: string, occurrence: string) => marks.some((m) => m.rule_key === rule && m.occurrence === occurrence);
    const isFinishedMoney = (f: { kind: FilingKind }) => (MONEY_FILINGS as readonly FilingKind[]).includes(f.kind);
    for (const owed of yearlyMoneyPapers(g, periods).filter((x) => x.endsOn < range.to)) {
      if (finished.some((f) => isFinishedMoney(f) && f.covers_to === owed.endsOn) || marked(owed.kind, owed.endsOn)) continue;
      add('blocker', 'previous-open', `Vorher ist noch offen: ${FILING_LABEL.de[owed.kind]} bis ${formatDate(owed.endsOn)}.`, { day: owed.endsOn });
    }
    // An earlier paper that is being corrected may still change what this one begins with.
    const corrected = await tx.selectFrom('filing').select(['kind', 'covers_to']).where('guardianship_id', '=', g.id).where('kind', 'in', ['inventory', ...MONEY_FILINGS]).where('status', '=', 'draft').where('version', '>', 1).where('covers_to', '<', range.to).where('id', '<>', filing.id).execute();
    for (const c of corrected) add('blocker', 'previous-open', `Vorher ist noch eine Korrektur offen: ${FILING_LABEL.de[c.kind]} bis ${formatDate(c.covers_to)}.`, { day: c.covers_to });
    const opening = isAccount && !corrected.length ? (figures?.totals.openingCents ?? null) : null;
    const prev = opening === null ? undefined : await closingBefore(tx, g.id, range.from, books.balanceScope);
    if (opening !== null && prev && prev.cents !== null && prev.cents !== opening) {
      add('blocker', 'opening-differs', `Der Anfangsbestand ${euro(opening)} ist nicht der Endbestand ${euro(prev.cents)} des Papiers davor (bis ${formatDate(prev.coversTo)}).`, { day: prev.coversTo, amountCents: opening - prev.cents, items: [String(opening), String(prev.cents)] });
    }
    const first = !finished.some((f) => isFinishedMoney(f) && f.covers_to < range.to);
    if (first && g.includes_assets && !finished.some((f) => f.kind === 'inventory' && f.covers_to === g.books_from) && !marked('inventory', 'once')) add('blocker', 'inventory-open', 'Das Vermögensverzeichnis ist noch nicht abgeschlossen. Hast Du es außerhalb eingereicht, halte das bei den Fristen fest.');
  }

  // ---- The bookings of an account paper
  if (isAccount && figures) {
    const proposed = await tx.selectFrom('ledger_entry').select(['id', 'account_id']).where('guardianship_id', '=', g.id).where('status', '=', 'proposed').where('booked_on', '>=', range.from).where('booked_on', '<=', range.to).orderBy('booked_on').execute();
    if (proposed.length) add('blocker', 'proposed-entries', proposed.length === 1 ? 'Ein Vorschlag wartet noch auf Deine Bestätigung.' : `${proposed.length} Vorschläge warten noch auf Deine Bestätigung.`, { accountId: proposed[0]!.account_id, entryIds: proposed.map((e) => e.id) });

    for (const c of coverageOf(books, range).filter((x) => !x.complete)) {
      const a = books.accounts.find((x) => x.id === c.accountId);
      if (!a || a.self_managed) continue;
      const gaps = c.missing.map((m) => `${formatDate(m.from)} bis ${formatDate(m.to)}`);
      add('warning', 'coverage-gap', `Für ${a.label} fehlt der Kontoauszug: ${gaps.join(', ')}.`, { accountId: a.id, items: c.missing.flatMap((m) => [m.from, m.to]) });
    }

    const own = new Set(books.accounts.filter((a) => !a.self_managed).map((a) => a.id));
    const entries = books.entries.filter((e) => inDays(e.booked_on) && own.has(e.account_id));
    const transferred = new Set(books.transfers.flatMap((t) => [t.out_entry_id, t.in_entry_id]));
    const warn = (key: PaperCheck['key'], list: string[], one: string, many: (n: number) => string) => list.length > 0 && add('warning', key, list.length === 1 ? one : many(list.length), { entryIds: list, accountId: books.entries.find((e) => e.id === list[0])!.account_id });

    warn('vague-purpose', entries.filter((e) => !transferred.has(e.id) && lacksPurpose(e)).map((e) => e.id), 'Bei einer Buchung ist nicht zu erkennen, wofür sie war.', (n) => `Bei ${n} Buchungen ist nicht zu erkennen, wofür sie waren.`);
    if (g.receipts_waived_on === null) {
      const proven = new Set((await tx.selectFrom('entry_receipt').select('entry_id').where('guardianship_id', '=', g.id).execute()).map((r) => r.entry_id));
      warn('no-receipt', entries.filter((e) => e.receipt_mode === 'open' && !proven.has(e.id) && !transferred.has(e.id)).map((e) => e.id), 'Bei einer Buchung fehlt der Beleg oder der Grund, warum es keinen gibt.', (n) => `Bei ${n} Buchungen fehlt der Beleg oder der Grund, warum es keinen gibt.`);
    }
    const byId = new Map(entries.map((e) => [e.id, e]));
    warn('transfer-dates', books.transfers.filter((t) => t.date_note === null && byId.has(t.out_entry_id) && byId.has(t.in_entry_id) && byId.get(t.out_entry_id)!.booked_on !== byId.get(t.in_entry_id)!.booked_on).map((t) => t.out_entry_id), 'Eine Umbuchung hat auf beiden Konten verschiedene Tage und keine Notiz dazu.', (n) => `${n} Umbuchungen haben auf beiden Konten verschiedene Tage und keine Notiz dazu.`);
    const loose = unlinkedTransfers(books, range);
    warn('transfer-unlinked', [...loose.pairs.flatMap((p) => [p.outId, p.inId]), ...loose.singles].filter((id) => byId.has(id)), 'Eine Buchung sieht nach einer Umbuchung zwischen eigenen Konten aus, ist aber nicht verknüpft.', (n) => `${n} Buchungen sehen nach Umbuchungen zwischen eigenen Konten aus, sind aber nicht verknüpft.`);
    if (!content.withdrawalsDeclared) warn('self-withdrawal', entries.filter((e) => e.self_withdrawn).map((e) => e.id), 'Zu selbst abgehobenem Geld fehlt die Erklärung der betreuten Person.', (n) => `Zu ${n} Abhebungen der betreuten Person fehlt ihre Erklärung.`);
    if (g.pocket_money_cents !== null && g.pocket_money_agreed_on === null) add('warning', 'pocket-money', 'Beim pauschalen Taschengeld fehlt der Tag, an dem das Gericht zugestimmt hat.');

    const seen = new Map<string, string[]>();
    for (const e of entries) {
      const k = [e.account_id, e.booked_on, e.amount_cents, e.counterparty, e.purpose].join('\n').toLowerCase();
      seen.set(k, [...(seen.get(k) ?? []), e.id]);
    }
    warn('duplicates', [...seen.values()].filter((l) => l.length > 1).flat(), '', (n) => `${n} Buchungen sehen doppelt aus: gleicher Tag, Betrag und Zweck.`);
    for (const t of figures.inTransit) add('warning', 'in-transit', `Eine Umbuchung über ${euro(t.amountCents)} ist über den Stichtag unterwegs: ab ${formatDate(t.outOn)}, an ${formatDate(t.inOn)}.`, { amountCents: t.amountCents });
  }

  // ---- A year is twelve months unless the court says otherwise (§§ 1863 (3), 1865 (2) BGB).
  if ((kind === 'account' || kind === 'annual_report') && range.to > yearEnd(range.from)) {
    const p = await tx.selectFrom('reporting_period').select('set_by').where('guardianship_id', '=', g.id).where('ends_on', '=', range.to).executeTakeFirst();
    if (p?.set_by !== 'court') add('warning', 'period-too-long', 'Der Zeitraum ist länger als zwölf Monate, und das Gericht hat ihn nicht so festgelegt.');
  }
  return out.sort((a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning'));
}
