import type { Selectable } from 'kysely';
import type { Db, RegularItemTable } from '../../db.ts';
import type { AccountKind, BalanceScope, EndReason, FilingKind, PaperTotals } from '../../../shared/betreuung/common.ts';
import type { CheckState, Figures, ItemFigures } from '../../../shared/betreuung/figures.ts';
import { GROUPS, storedContent, type FilingContent, type GroupKey } from '../../../shared/betreuung/filings.ts';
import { ACCOUNT_KIND_LABEL, CATEGORY_LABEL } from '../../../shared/betreuung/labels.ts';
import { formatDate, minDate } from '../../../shared/dates.ts';
import type { Guardianship } from '../access.ts';
import { checkAccount, ledgerLines, loadBooks, type Account, type Asset, type Books } from '../balance.ts';
import { coverageOf } from '../coverage.ts';
import { closingBefore } from '../lock.ts';
import { figuresOf, isSupplement, type FilingRow } from './figures.ts';

/**
 * Everything a paper prints, as plain JSON. A finished paper stores it and the PDF is rendered from nothing else; a draft
 * is printed from one built the same way (design.md §3.8). `totals` is the contract with lock.ts (paperTotals).
 */
export interface Snapshot {
  kind: FilingKind;
  createdOn: string;
  edition: number;
  correctionReason: string | null;
  coversFrom: string;
  coversTo: string;
  supplement: boolean;
  guardian: { name: string | null; lines: string[] };
  court: { name: string | null; lines: string[] };
  fileNumber: string | null;
  person: { name: string; birthDate: string | null };
  effectiveOn: string | null;
  endOn: string | null;
  endReason: EndReason | null;
  includesAssets: boolean;
  consentReservation: string | null;
  balanceScope: BalanceScope;
  content: FilingContent;
  figures: Figures | null;
  totals?: Omit<PaperTotals, 'closingCents'> & { closingCents: number | null };
  /** The paper before counted with or without the other assets, this one the other way: both sums, so that the reader finds the way. */
  scopeBridge?: { coversTo: string; printedCents: number; cents: number };
  accounts: PaperAccount[];
  groups: PaperGroup[];
  /** All groups together, debts taken off, whatever the scope of the account. */
  netCents: number | null;
  receipts: PaperReceipt[];
  attachments: string[];
  /** Warnings the person ticked when finishing. */
  confirmedChecks: string[];
}

export interface PaperRow {
  id: string;
  no: string;
  day: string;
  party: string | null;
  what: string | null;
  category: string | null;
  cents: number;
  shareCents: number | null;
  balanceCents: number | null;
  /** The number a receipt lies under: its own, or the first booking of a receipt for many. */
  receiptNo: string | null;
  receipt: 'file' | 'statement' | 'none' | 'transfer' | 'open';
  reason: string | null;
}
export interface PaperAccount {
  id: string;
  label: string;
  kind: AccountKind;
  /** Bank and number, or who keeps the cash. */
  lines: string[];
  holder: string | null;
  selfManaged: boolean;
  proof: { proof: 'person' | 'guardian'; on: string } | null;
  figures: ItemFigures;
  state: CheckState;
  differenceCents: number | null;
  /** Two strokes: the balance matches and no day of the period lacks its bank statement. */
  proven: boolean;
  /** The day compared: the last of the paper, or the day the account was closed. */
  day: string;
  closedOn: string | null;
  hasLedger: boolean;
  rows: PaperRow[];
}
export interface PaperGroup {
  key: GroupKey;
  items: { id: string; label: string; details: string | null; share: string | null; fullCents: number | null; cents: number | null; basis: 'statement' | 'estimate' | null; valuedOn: string | null; evidence: string | null; counted: boolean }[];
  sumCents: number | null;
  /** Answered with "nicht vorhanden". */
  none: boolean;
  /** Same items with the same values as in the paper before. */
  unchangedSince: 'inventory' | 'overview' | null;
}
export interface PaperReceipt { no: string; receiptId: string; fileId: string; label: string; datedOn: string | null; amountCents: number | null; /** Other bookings it proves. */ alsoFor: string[] }

const address = (street: string | null, postal: string | null, city: string | null) => [street, [postal, city].filter(Boolean).join(' ')].filter((x): x is string => !!x);
const shareText = (a: { share_num: number; share_den: number }) => (a.share_num === a.share_den ? null : `Anteil ${a.share_num}/${a.share_den}`);
/** DE02 1203 0000 … */
const iban = (v: string) => v.replace(/(.{4})(?=.)/g, '$1 ');
const accountLines = (a: Account, guardian: string | null) =>
  [a.bank_name, a.iban ? iban(a.iban) : a.number && `Nr. ${a.number}`, a.kind === 'cash' && guardian ? `geführt von ${guardian}` : null, shareText(a)].filter((x): x is string => !!x);

/** What a booking was for: the guardian's own words first, then the bank's, then the category. */
const whatFor = (e: Books['entries'][number]) => {
  const what = e.explanation ?? e.purpose ?? (e.category && e.category in CATEGORY_LABEL.de ? CATEGORY_LABEL.de[e.category as keyof typeof CATEGORY_LABEL.de] : null);
  return e.self_withdrawn ? [what, 'von der betreuten Person selbst abgehoben'].filter(Boolean).join(', ') : what;
};

async function accountsOf(tx: Db, g: Guardianship, books: Books, figures: Figures, p: FilingRow, content: FilingContent) {
  const range = { from: p.covers_from, to: p.covers_to };
  const linked = await tx.selectFrom('entry_receipt').innerJoin('receipt', 'receipt.id', 'entry_receipt.receipt_id').select(['entry_receipt.entry_id', 'receipt.id', 'receipt.file_id', 'receipt.label', 'receipt.dated_on', 'receipt.amount_cents']).where('entry_receipt.guardianship_id', '=', g.id).orderBy('receipt.created_at').orderBy('receipt.id').execute();
  const transfers = new Set(books.transfers.flatMap((t) => [t.out_entry_id, t.in_entry_id]));
  const coverage = coverageOf(books, range);
  const receipts = new Map<string, PaperReceipt>();
  const accounts: PaperAccount[] = [];
  for (const f of figures.accounts) {
    const a = books.accounts.find((x) => x.id === f.id)!;
    const check = checkAccount(books, a, range);
    const rows = ledgerLines(books, a.id, range).map(({ entry: e, receiptNo: no, shareCents, balanceAfterCents }): PaperRow => {
      const mine = linked.filter((r) => r.entry_id === e.id);
      for (const r of mine) {
        const filed = receipts.get(r.id);
        if (filed) filed.alsoFor.push(no);
        else receipts.set(r.id, { no, receiptId: r.id, fileId: r.file_id, label: r.label, datedOn: r.dated_on, amountCents: r.amount_cents, alsoFor: [] });
      }
      return {
        id: e.id, no, day: e.booked_on, party: e.counterparty, what: whatFor(e), category: e.category, cents: e.amount_cents, shareCents, balanceCents: balanceAfterCents,
        receiptNo: mine[0] ? receipts.get(mine[0].id)!.no : null,
        receipt: mine.length ? 'file' : transfers.has(e.id) ? 'transfer' : e.receipt_mode,
        reason: e.no_receipt_reason,
      };
    });
    accounts.push({
      id: a.id, label: a.label, kind: a.kind, lines: accountLines(a, g.guardian_name), holder: a.holder, selfManaged: a.self_managed, proof: content.selfManaged?.[a.id] ?? null,
      figures: f, state: check.state, differenceCents: check.differenceCents, proven: check.state === 'match' && !coverage.some((c) => c.accountId === a.id && !c.complete), day: check.day, closedOn: a.closed_on, hasLedger: a.ledger_from !== null, rows,
    });
  }
  return { accounts, receipts: [...receipts.values()] };
}

const regularOn = (r: Selectable<RegularItemTable>, on: string) => r.valid_from <= on && (r.valid_until === null || r.valid_until >= on);
const INTERVAL: Record<number, string> = { 1: 'monatlich', 3: 'vierteljährlich', 6: 'halbjährlich', 12: 'jährlich' };

/** The groups of the inventory and the overview, in the order the list prints them. */
function groupsOf(books: Books, figures: Figures, p: FilingRow, content: FilingContent, regular: Selectable<RegularItemTable>[], before: Pick<Snapshot, 'kind' | 'groups'> | null): PaperGroup[] {
  const on = p.covers_to;
  const accountItem = (f: ItemFigures) => {
    const a = books.accounts.find((x) => x.id === f.id)!;
    const details = [ACCOUNT_KIND_LABEL.de[a.kind] !== a.label && ACCOUNT_KIND_LABEL.de[a.kind], a.bank_name, a.iban ? iban(a.iban) : a.number, a.holder && `Inhaber: ${a.holder}`, a.self_managed && 'verwaltet die betreute Person allein, nicht in der Summe'].filter(Boolean).join(', ');
    return { id: a.id, label: a.label, details, share: shareText(a), fullCents: f.full.closingCents, cents: f.share.closingCents, basis: null, valuedOn: null, evidence: a.opening_evidence, counted: f.counted };
  };
  const assetItem = (f: ItemFigures) => {
    const a: Asset = books.assets.find((x) => x.id === f.id)!;
    const v = a.values.filter((x) => x.valued_on <= on).at(-1);
    return { id: a.id, label: a.label, details: a.details, share: shareText(a), fullCents: f.full.closingCents, cents: f.share.closingCents, basis: v?.basis ?? null, valuedOn: v?.valued_on ?? null, evidence: v?.evidence_note ?? null, counted: f.counted };
  };
  const regularItems = (direction: 'income' | 'expense') => regular.filter((r) => r.direction === direction).map((r) => ({
    id: r.id, label: r.label, details: [r.counterparty, INTERVAL[r.interval_months] ?? `alle ${r.interval_months} Monate`].filter(Boolean).join(', '), share: null, fullCents: r.amount_cents, cents: r.amount_cents, basis: null, valuedOn: null, evidence: null, counted: false,
  }));
  return GROUPS.map((key) => {
    const items = key === 'bank' || key === 'cash' ? figures.accounts.filter((f) => (f.kind === 'cash') === (key === 'cash')).map(accountItem)
      : key === 'income' || key === 'expenses' ? regularItems(key === 'income' ? 'income' : 'expense')
      : figures.assets.filter((f) => f.kind === key).map(assetItem);
    // Money the person manages alone stands outside every sum; regular items are flows with different intervals.
    const own = key === 'bank' || key === 'cash' ? items.filter((i) => i.counted) : key === 'income' || key === 'expenses' ? [] : items;
    const sumCents = own.some((i) => i.cents === null) ? null : own.reduce((n, i) => n + i.cents!, 0);
    const was = before?.groups?.find((x) => x.key === key);
    const same = !!was && items.length > 0 && items.length === was.items.length && items.every((i) => was.items.some((o) => o.id === i.id && o.fullCents === i.fullCents));
    return { key, items, sumCents, none: !items.length && !!content.none?.includes(key), unchangedSince: same ? (before!.kind === 'inventory' ? 'inventory' as const : 'overview' as const) : null };
  });
}

export async function buildSnapshot(tx: Db, g: Guardianship, p: FilingRow, today: string, books?: Books): Promise<Snapshot> {
  const person = await tx.selectFrom('person').select(['first_name', 'last_name', 'birth_date']).where('id', '=', g.person_id).executeTakeFirstOrThrow();
  const b = books ?? (await loadBooks(tx, g.id));
  const content = storedContent.parse(p.content);
  const figures = figuresOf(b, p);
  const money = p.kind === 'account' || p.kind === 'final_account';
  const { accounts, receipts } = figures && p.kind !== 'inventory' ? await accountsOf(tx, g, b, figures, p, content) : { accounts: [], receipts: [] };
  // An overview prints balances only.
  if (p.kind === 'overview') {
    for (const a of accounts) a.rows = [];
    receipts.length = 0;
  }

  let groups: PaperGroup[] = [];
  if (figures && !money) {
    const atEnd = p.kind === 'overview' && g.end_on !== null && p.covers_to >= g.end_on;
    const all = p.kind === 'inventory' || atEnd ? await tx.selectFrom('regular_item').selectAll().where('guardianship_id', '=', g.id).orderBy('created_at').orderBy('id').execute() : [];
    // A supplement lists the one new thing, not what comes in every month.
    const regular = isSupplement(b, p) ? [] : all.filter((r) => regularOn(r, minDate(p.covers_to, g.end_on ?? p.covers_to)));
    const before = p.kind === 'overview' ? await tx.selectFrom('filing').select('snapshot').where('guardianship_id', '=', g.id).where('kind', 'in', ['inventory', 'overview']).where('status', '<>', 'draft').where('covers_to', '<', p.covers_to).orderBy('covers_to', 'desc').orderBy('version', 'desc').executeTakeFirst() : undefined;
    groups = groupsOf(b, figures, p, content, regular, (before?.snapshot as Snapshot | undefined) ?? null);
  }
  const prev = money ? await closingBefore(tx, g.id, p.covers_from, g.balance_scope) : undefined;
  const wealth = groups.filter((x) => x.key !== 'income' && x.key !== 'expenses').map((x) => x.sumCents);

  return {
    kind: p.kind, createdOn: today, edition: p.version, correctionReason: p.correction_reason, coversFrom: p.covers_from, coversTo: p.covers_to, supplement: isSupplement(b, p),
    guardian: { name: g.guardian_name, lines: address(g.guardian_street, g.guardian_postal_code, g.guardian_city) },
    court: { name: g.court_name, lines: address(g.court_street, g.court_postal_code, g.court_city) },
    fileNumber: g.file_number,
    person: { name: [person.first_name, person.last_name].filter(Boolean).join(' '), birthDate: person.birth_date },
    effectiveOn: g.effective_on, endOn: g.end_on, endReason: g.end_reason, includesAssets: g.includes_assets === true, consentReservation: g.consent_reservation, balanceScope: g.balance_scope,
    content, figures,
    ...(figures && { totals: { openingCents: money ? figures.totals.openingCents : null, closingCents: figures.totals.closingCents } }),
    ...(prev && prev.printedCents !== null && prev.cents !== null && prev.scope && prev.scope !== g.balance_scope && { scopeBridge: { coversTo: prev.coversTo, printedCents: prev.printedCents, cents: prev.cents } }),
    accounts, groups,
    netCents: wealth.includes(null) ? null : wealth.reduce<number>((n, c) => n + c!, 0),
    receipts,
    attachments: attachmentsOf(p, accounts, receipts, groups),
    confirmedChecks: [],
  };
}

function attachmentsOf(p: FilingRow, accounts: PaperAccount[], receipts: PaperReceipt[], groups: PaperGroup[]) {
  const list: string[] = [];
  const range = `${formatDate(p.covers_from)} bis ${formatDate(p.covers_to)}`;
  if (p.kind === 'account' || p.kind === 'final_account') {
    for (const a of accounts.filter((x) => x.kind !== 'cash' && !x.selfManaged)) list.push(`Kontoauszüge ${a.label}, ${range}`);
    if (receipts.length) list.push(receipts.length === 1 ? '1 Beleg, nummeriert wie im Belegverzeichnis' : `${receipts.length} Belege, nummeriert wie im Belegverzeichnis`);
    for (const a of accounts.filter((x) => x.proof?.proof === 'person')) list.push(`Erklärung der betreuten Person zu ${a.label}`);
    if (storedContent.parse(p.content).withdrawalsDeclared) list.push('Erklärung der betreuten Person über selbst abgehobenes Geld');
  }
  if (p.kind === 'overview') for (const a of accounts.filter((x) => x.kind !== 'cash' && !x.selfManaged)) list.push(`Kontoauszug ${a.label} zum ${formatDate(minDate(a.day, p.covers_to))}`);
  for (const i of groups.flatMap((x) => x.items)) if (i.evidence) list.push(`${i.label}: ${i.evidence}`);
  return list;
}

