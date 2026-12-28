import { ASSET_KINDS, type AssetKind } from '../../shared/betreuung/common.ts';
import type { FilingContent, FilingDetail } from '../../shared/betreuung/filings.ts';
import type { ImportPreview } from '../../shared/betreuung/imports.ts';
import { addDays, addMonthsKeepDay, formatDate } from '../../shared/dates.ts';
import { renderLetter } from '../pdf/letter.ts';

/** The public API of the demo's own app, signed in as the guardian: JSON, or raw bytes with a file name. */
export type Call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object, fileName?: string) => Promise<unknown>;
type Row = { on: string; who: string; what: string; cents: number; category: string; pending?: true };

const GIRO_IBAN = 'DE09000000000000000001';
const BANK = { name: 'Musterbank', street: 'Marktplatz 1', postalCode: '12345', city: 'Musterstadt', email: null };
const GUARDIAN = { guardianName: 'Miriam Albrecht', guardianStreet: 'Lindenallee 12', guardianPostalCode: '12345', guardianCity: 'Musterstadt' };
const COURT = { courtName: 'Amtsgericht Musterstadt', courtStreet: 'Gerichtsweg 3', courtPostalCode: '12345', courtCity: 'Musterstadt' };
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const euro = (c: number) => `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)},${String(Math.abs(c) % 100).padStart(2, '0')}`;
const sum = (rows: Row[]) => rows.reduce((n, r) => n + r.cents, 0);
const short = (day: string) => `${day.slice(8)}.${day.slice(5, 7)}.${day.slice(2, 4)}`;

/** A file as the bank exports it, made up here: `closing` is what the bank says on its last day. */
const bankFile = (rows: Row[], closingOn: string, closing: number) => Buffer.from([
  `"Girokonto";"${GIRO_IBAN}"`, '', `"Kontostand vom ${formatDate(closingOn)}:";"${euro(closing)} €"`, '""',
  '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"',
  ...rows.toReversed().map((r) => [short(r.on), short(r.on), r.pending ? 'Vorgemerkt' : 'Gebucht', r.cents > 0 ? r.who : 'Helga Brinkmann', r.cents > 0 ? 'Helga Brinkmann' : r.who, r.what, r.cents > 0 ? 'Eingang' : 'Ausgang', '', euro(r.cents), '', '', ''].map((c) => `"${c}"`).join(';')),
].join('\r\n'));

const paperOf = (subject: string, body: string, from = BANK, date = '') => renderLetter({ org: from, recipientLines: ['Helga Brinkmann', 'Gartenstraße 8', '12345 Musterstadt'], date, subject, body, demo: true });

/** The current account of one month: the pension at its end pays rent, care, help in the house and the cash box. */
function monthOf(first: string, i: number): { giro: Row[]; cash: Row[] } {
  const last = addDays(addMonthsKeepDay(first, 1), -1);
  const name = MONTHS[Number(first.slice(5, 7)) - 1]!;
  const on = (d: number) => `${first.slice(0, 8)}${String(d).padStart(2, '0')}`;
  const giro: Row[] = [
    { on: on(1), who: 'Hausverwaltung Lindner', what: `Miete ${name}, Gartenstraße 8`, cents: -67_200, category: 'housing' },
    { on: on(3), who: 'Stadtwerke Musterstadt', what: `Strom, Abschlag ${name}`, cents: -6_200, category: 'utilities' },
    ...(i === 1 ? [{ on: on(8), who: 'Musterversicherung', what: 'Haftpflicht, Jahresbeitrag', cents: -5_890, category: 'insurance' }] : []),
    ...(i === 5 ? [{ on: on(11), who: 'Optik Weber', what: 'Neue Lesebrille, Rechnung 2217', cents: -21_400, category: 'health' }] : []),
    { on: on(12), who: 'Pflegedienst Sonnenhof', what: `Eigenanteil Pflege ${name}`, cents: -[17_840, 18_680, 17_840, 17_000][i % 4]!, category: 'care' },
    ...(i === 6 ? [{ on: on(14), who: 'Musterkasse', what: 'Erstattung Zuzahlungen', cents: 8_640, category: 'refunds' }] : []),
    ...(i % 3 === 2 ? [{ on: on(15), who: 'Beitragsservice', what: 'Rundfunkbeitrag, drei Monate', cents: -5_508, category: 'fees' }] : []),
    { on: on(16), who: 'Musterkom', what: `Telefon ${name}`, cents: -2_495, category: 'utilities' },
    { on: on(17), who: 'Geldautomat Marktplatz', what: 'Abhebung für die Barkasse', cents: -10_000, category: 'transfer' },
    { on: on(20), who: 'Haushaltshilfe K. Roth', what: `Putzen und Einkaufen, ${name}`, cents: -24_000, category: 'care' },
    ...(i === 3 || i === 9 ? [{ on: on(24), who: 'Sparbuch Helga Brinkmann', what: 'Umbuchung auf das Sparbuch', cents: -10_000, category: 'transfer' }] : []),
    { on: addDays(last, -1), who: 'Rentenversicherung', what: `Altersrente ${name}`, cents: 118_732, category: 'pension' },
    { on: addDays(last, -1), who: 'Textilwerke Nord', what: `Betriebsrente ${name}`, cents: 14_350, category: 'pension' },
  ];
  return { giro, cash: [
    { on: on(17), who: 'Girokonto', what: 'Vom Girokonto', cents: 10_000, category: 'transfer' },
    { on: on(18), who: 'Helga Brinkmann', what: 'Taschengeld, mit Quittung', cents: -6_000, category: 'pocket_money' },
    { on: on(22), who: 'Friseur, Bäcker, Blumen', what: 'Kleine Einkäufe', cents: -[3_815, 4_120, 3_790, 3_960][i % 4]!, category: 'living' },
  ] };
}

const REPORT: FilingContent = {
  situation: 'Frau Brinkmann wohnt weiter in ihrer eigenen Wohnung. Morgens kommt der Pflegedienst, donnerstags die Haushaltshilfe.',
  impression: 'Sie ist wach und gut gelaunt. Termine und Geldbeträge verwechselt sie, Menschen erkennt sie sicher.',
  goals: 'Sie soll in ihrer Wohnung bleiben können. Der Pflegedienst kommt seit dem Frühjahr täglich. Geplant ist ein Hausnotruf.',
  againstWill: 'Keine.',
  need: 'Post, Bank und Verträge kann sie nicht allein regeln. Die Betreuung ist weiter nötig.',
  view: 'Sie ist mit der Betreuung einverstanden und möchte, dass es so bleibt.',
  outlook: 'continue', residence: 'own_home', allowance: 'claim',
};

/** Begins a paper, answers it, finishes it with every open point confirmed and, with a day, hands it in. */
async function paper(call: Call, id: string, body: object, content: (f: FilingDetail) => FilingContent, submittedOn?: string) {
  const f = (await call('POST', `/guardianships/${id}/filings`, body)) as FilingDetail;
  const filled = (await call('PATCH', `/guardianships/${id}/filings/${f.id}`, { content: { ...f.content, ...content(f) } })) as FilingDetail;
  await call('POST', `/guardianships/${id}/filings/${f.id}/finalise`, { confirmedChecks: [...new Set(filled.checks.map((c) => c.key))] });
  if (submittedOn) await call('POST', `/guardianships/${id}/filings/${f.id}/submit`, { submittedOn, via: 'post' });
}
const nothingElse = (f: FilingDetail): FilingContent => ({ none: (['bank', 'cash', ...ASSET_KINDS, 'income', 'expenses'] as const).filter((g) => !f.facts.filledGroups.includes(g)) });
const periodOn = async (call: Call, id: string, endsOn: string) => ((await call('GET', `/guardianships/${id}/periods`)) as { id: string; endsOn: string }[]).find((p) => p.endsOn === endsOn)!.id;

/**
 * Helga Brinkmann, aunt of the guardian: a yearly account is owed. Twelve months are handed in. In the running year the
 * bank says 12.50 € less than the ledger at the last month end: the pharmacy was still pending in that bank file. It is
 * booked in the next one, which waits as a preview.
 */
export async function helga(call: Call, today: string) {
  const thisMonth = `${today.slice(0, 8)}01`;
  const running = addMonthsKeepDay(thisMonth, -3);
  const start = addMonthsKeepDay(running, -12);
  const [yearEnd, monthEnd] = [addDays(running, -1), addDays(thisMonth, -1)];
  const { id } = (await call('POST', '/guardianships', { person: { firstName: 'Helga', lastName: 'Brinkmann', birthDate: '1941-03-09', street: 'Gartenstraße 8', postalCode: '12345', city: 'Musterstadt' } })) as { id: string };
  const at = `/guardianships/${id}`;
  await call('PATCH', at, { ...GUARDIAN, ...COURT, relationship: 'other_family', includesAssets: true, courtOrdersAnswered: true, fileNumber: '12 XVII 345', effectiveOn: start, booksFrom: start, taskAreas: ['Vermögenssorge', 'Gesundheitssorge', 'Wohnungsangelegenheiten'], allowanceMode: 'flat' });
  await call('POST', `${at}/activate`);

  const account = async (kind: string, label: string, openingCents: number, more: object = {}) => ((await call('POST', `${at}/accounts`, { kind, label, openingCents, ledgerFrom: start, ...more })) as { id: string }).id;
  const giro = await account('current', 'Girokonto', 321_840, { bankName: 'Musterbank', iban: GIRO_IBAN });
  const cash = await account('cash', 'Barkasse', 3_500);
  const savings = await account('savings', 'Sparbuch', 648_000, { bankName: 'Musterbank', number: '300 471' });
  const value = (kind: AssetKind, label: string, valueCents: number) => call('POST', `${at}/assets`, { kind, label, value: { valuedOn: start, valueCents, basis: 'estimate' } });
  await value('household', 'Hausrat', 150_000);
  await value('valuables', 'Schmuck', 40_000);
  const regular = (direction: string, category: string, label: string, amountCents: number) => call('POST', `${at}/regular-items`, { direction, category, label, amountCents, intervalMonths: 1, validFrom: start });
  await regular('income', 'pension', 'Altersrente', 118_732);
  await regular('income', 'pension', 'Betriebsrente Textilwerke Nord', 14_350);
  await regular('expense', 'housing', 'Miete', 67_200);
  await regular('expense', 'care', 'Haushaltshilfe', 24_000);
  await paper(call, id, { kind: 'inventory' }, nothingElse, addDays(start, 40));

  // The bank's files: the year that is over, two months, a third with a pending row, and the running month as a preview.
  // The third is a file of its own: the app works out earlier month ends from the closing balance of a file.
  const months = Array.from({ length: 16 }, (_, i) => monthOf(addMonthsKeepDay(start, i), i));
  const pharmacy: Row = { on: monthEnd, who: 'Apotheke am Markt', what: 'Zuzahlung Medikamente', cents: -1_250, category: 'health' };
  const giroRows = months.map((m) => m.giro);
  const year = giroRows.slice(0, 12).flat();
  const two = giroRows.slice(12, 14).flat();
  const third = giroRows[14]!;
  const now = [pharmacy, ...giroRows[15]!.filter((r) => r.on <= today)];
  const [afterYear, afterTwo, afterThird] = [321_840 + sum(year), 321_840 + sum(year) + sum(two), 321_840 + sum(year) + sum(two) + sum(third)];
  const upload = async (rows: Row[], closingOn: string, closing: number) => ((await call('POST', `${at}/accounts/${giro}/imports`, bankFile(rows, closingOn, closing), 'umsaetze.csv')) as ImportPreview).id;
  const commit = async (rows: Row[], closingOn: string, closing: number) => call('POST', `${at}/imports/${await upload(rows, closingOn, closing)}/commit`, {});
  await commit(year, yearEnd, afterYear);
  await commit(two, addDays(addMonthsKeepDay(thisMonth, -1), -1), afterTwo);
  await commit([...third, { ...pharmacy, pending: true }], monthEnd, afterThird + pharmacy.cents);

  // What a bank file cannot know: the cash box, the savings book, and what each booking was for.
  const book = async (accountId: string, r: Row) => ((await call('POST', `${at}/entries`, { accountId, bookedOn: r.on, amountCents: r.cents, counterparty: r.who, explanation: r.what, category: r.category, receiptMode: 'statement' })) as { id: string }).id;
  const ids = new Map<Row, string>();
  for (const [i, m] of months.slice(0, 15).entries()) {
    for (const r of m.cash) ids.set(r, await book(cash, r));
    const across = m.giro.find((r) => r.what.startsWith('Umbuchung'));
    if (across) ids.set(across, await book(savings, { ...across, who: 'Girokonto', what: 'Umbuchung vom Girokonto', cents: -across.cents }));
    const december = addDays(addMonthsKeepDay(start, i + 1), -1);
    if (december.endsWith('-12-31')) await book(savings, { on: december, who: 'Musterbank', what: 'Zinsen', cents: 4_860, category: 'interest' });
  }
  const entries: { id: string; bookedOn: string; amountCents: number; purpose: string }[] = [];
  for (let cursor = ''; ;) {
    const page = (await call('GET', `${at}/entries?accountId=${giro}${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)) as { items: typeof entries; nextCursor: string | null };
    entries.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  const idOf = (r: Row) => entries.find((e) => e.bookedOn === r.on && e.amountCents === r.cents && e.purpose === r.what)!.id;
  for (const m of months.slice(0, 15)) {
    for (const r of m.giro) {
      if (r.category !== 'transfer') continue;
      const inside = r.what.startsWith('Umbuchung') ? r : m.cash[0]!;
      await call('POST', `${at}/transfers`, { outEntryId: idOf(r), inEntryId: ids.get(inside)! });
    }
  }
  // In the last full month nobody has looked at the receipts yet.
  for (const r of giroRows.slice(0, 14).flat()) if (r.category !== 'transfer') await call('PATCH', `${at}/entries/${idOf(r)}`, { category: r.category, receiptMode: 'statement' });

  // Paper: the statements of the bank and two invoices.
  const statement = async (accountId: string, label: string, from: string, to: string, closing: number) =>
    call('POST', `${at}/accounts/${accountId}/statements?coversFrom=${from}&coversTo=${to}&closingCents=${closing}`, await paperOf(`Kontoauszug ${label}`, `Zeitraum ${formatDate(from)} bis ${formatDate(to)}\n\nBestand am ${formatDate(to)}: ${euro(closing)} €`, BANK, formatDate(to)), `Kontoauszug-${label}.pdf`);
  const cashAt = (n: number) => 3_500 + sum(months.slice(0, n).flatMap((m) => m.cash));
  const savingsAt = async (on: string) => ((await call('GET', `${at}/accounts?on=${on}`)) as { id: string; balanceCents: number }[]).find((a) => a.id === savings)!.balanceCents;
  await statement(giro, 'Girokonto', start, yearEnd, afterYear);
  await statement(savings, 'Sparbuch', start, yearEnd, await savingsAt(yearEnd));
  await call('POST', `${at}/statements`, { accountId: cash, on: yearEnd, closingCents: cashAt(12), source: 'count' });
  await call('POST', `${at}/statements`, { accountId: cash, on: monthEnd, closingCents: cashAt(15), source: 'count' });
  await call('POST', `${at}/statements`, { accountId: savings, on: monthEnd, closingCents: await savingsAt(monthEnd) });
  const receipt = async (r: Row, name: string) =>
    call('POST', `${at}/receipts?entryId=${idOf(r)}`, await paperOf(r.what, `${r.who}\n\nBetrag: ${euro(-r.cents)} €\nBezahlt am ${formatDate(r.on)}`, { ...BANK, name: r.who }, formatDate(r.on)), name);
  await receipt(giroRows[5]!.find((r) => r.who === 'Optik Weber')!, 'Rechnung Optik Weber.pdf');
  await receipt(giroRows[1]!.find((r) => r.who === 'Musterversicherung')!, 'Haftpflicht.pdf');

  for (let i = 0; i < 16; i++) {
    const on = `${addMonthsKeepDay(start, i).slice(0, 8)}08`;
    if (on <= today) await call('POST', `${at}/contacts`, i % 4 === 3 ? { happenedOn: on, kind: 'phone', minutes: 20 } : { happenedOn: on, kind: 'visit', place: 'zu Hause', minutes: 90 });
  }

  const handedIn = addDays(yearEnd, 24);
  await paper(call, id, { kind: 'account', periodId: await periodOn(call, id, yearEnd) }, () => ({}), handedIn);
  const { situation: _, ...report } = REPORT;
  await paper(call, id, { kind: 'annual_report', periodId: await periodOn(call, id, yearEnd) }, () => ({ ...report, discussedOn: addDays(yearEnd, 14) }), handedIn);
  await upload(now, today, afterThird + sum(now));
  return id;
}

/** Werner Albrecht, father of the guardian: exempt from the yearly account, so an overview of the assets is enough. */
export async function werner(call: Call, today: string) {
  const start = addMonthsKeepDay(`${today.slice(0, 8)}01`, -18);
  const yearEnd = addDays(addMonthsKeepDay(start, 12), -1);
  const { id } = (await call('POST', '/guardianships', { person: { firstName: 'Werner', lastName: 'Albrecht', birthDate: '1938-11-21', street: 'Am Mühlbach 5', postalCode: '12345', city: 'Musterstadt' } })) as { id: string };
  const at = `/guardianships/${id}`;
  await call('PATCH', at, { ...GUARDIAN, ...COURT, relationship: 'child', includesAssets: true, courtOrdersAnswered: true, fileNumber: '12 XVII 101', effectiveOn: start, booksFrom: start, taskAreas: ['Vermögenssorge', 'Gesundheitssorge'], allowanceMode: 'flat' });
  await call('POST', `${at}/activate`);
  const account = async (kind: string, label: string, openingCents: number) => ((await call('POST', `${at}/accounts`, { kind, label, openingCents, bankName: 'Musterbank' })) as { id: string }).id;
  const giro = await account('current', 'Girokonto', 284_015);
  const savings = await account('savings', 'Sparkonto', 1_250_000);
  await call('POST', `${at}/assets`, { kind: 'real_estate', label: 'Reihenhaus, Am Mühlbach 5', value: { valuedOn: start, valueCents: 21_000_000, basis: 'estimate' } });
  await call('POST', `${at}/regular-items`, { direction: 'income', category: 'pension', label: 'Altersrente', amountCents: 164_300, intervalMonths: 1, validFrom: start });
  await call('POST', `${at}/regular-items`, { direction: 'expense', category: 'utilities', label: 'Nebenkosten des Hauses', amountCents: 38_500, intervalMonths: 1, validFrom: start });
  await paper(call, id, { kind: 'inventory' }, nothingElse, addDays(start, 30));
  await call('POST', `${at}/statements`, { accountId: giro, on: yearEnd, closingCents: 311_260 });
  await call('POST', `${at}/statements`, { accountId: savings, on: yearEnd, closingCents: 1_268_750 });
  for (const n of [2, 6, 10, 14]) await call('POST', `${at}/contacts`, { happenedOn: addDays(addMonthsKeepDay(start, n), 10), kind: 'visit', place: 'zu Hause', minutes: 120 });
  const period = await periodOn(call, id, yearEnd);
  const handedIn = addDays(yearEnd, 30);
  await paper(call, id, { kind: 'overview', periodId: period }, () => ({}), handedIn);
  await paper(call, id, { kind: 'annual_report', periodId: period }, () => ({
    impression: 'Mein Vater ist zufrieden und bewegt sich sicher im Haus.', goals: 'Er soll im eigenen Haus bleiben. Das Bad ist umgebaut.', againstWill: 'Keine.',
    need: 'Verträge und Bankgeschäfte überblickt er nicht mehr. Die Betreuung ist weiter nötig.', view: 'Er möchte, dass seine Tochter die Betreuung weiterführt.', outlook: 'continue', discussedOn: addDays(yearEnd, 20), allowance: 'claim',
  }), handedIn);
  return id;
}
