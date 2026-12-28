import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadBooks, periodFigures } from '../../../src/server/betreuung/balance.ts';
import { config } from '../../../src/server/config.ts';
import { reset, testApp } from '../../helpers.ts';
import { addAccount, addEntry, addGuardianship, addPeriod, addReceipt, addStatement, betreuungOrg, correctPaper, eur, filePaper, workedYear, YEAR_1, YEAR_2, type Worked } from '../fixtures.ts';

config.filesDir = await mkdtemp(join(tmpdir(), 'ob-evidence-'));
const ctx = await testApp();
afterAll(() => ctx.close());

let o: Awaited<ReturnType<typeof betreuungOrg>>;
let w: Worked;
let other: { id: string; account: string; entry: string; receipt: string; statement: string };
let api: ReturnType<typeof o.as>;
let g: string;

beforeAll(async () => {
  await reset(ctx.db);
  o = await betreuungOrg(ctx);
  const og = await addGuardianship(ctx.db, o.organizationId, { person: { first_name: 'Werner', last_name: 'Albrecht' } });
  const account = await addAccount(ctx.db, og, 'current', 'Girokonto', 0);
  const entry = await addEntry(ctx.db, og, account, '2025-11-10', -500, 'Blumen');
  other = { id: og.id, account, entry, receipt: (await addReceipt(ctx.db, og, 'Fremder Beleg', [entry])).id, statement: await addStatement(ctx.db, og, account, '2025-11-30', -500, 'statement', '2025-11-01') };
});
beforeEach(async () => {
  // A fresh worked year for a new person each time; the organisation stays.
  w = await workedYear(ctx.db, o.organizationId);
  g = w.g.id;
  api = o.as('owner');
});

const PDF = Buffer.from('%PDF-1.4 Kontoauszug \u0000\u00ff', 'latin1');
async function upload(path: string, bytes: Buffer, name = 'Quittung Apotheke.pdf', who: 'owner' | 'staff' | 'reader' = 'owner') {
  const r = await ctx.app.inject({ method: 'POST', url: `/api/v1/guardianships/${path}`, headers: { cookie: o.cookies[who], 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, payload: bytes });
  return { status: r.statusCode, body: r.json() };
}
const raw = (path: string) => ctx.app.inject({ url: `/api/v1/guardianships/${path}`, headers: { cookie: o.cookies.owner } });
const type = (r: { body: { type: string } }) => r.body.type.split('/').at(-1);
const field = (r: { body: { errors: { field: string }[] } }) => r.body.errors[0]!.field;
const fileYear1 = () => filePaper(ctx.db, w.g, 'account', YEAR_1, '2026-11-20');
const audits = async (id: string) => (await ctx.db.selectFrom('audit_event').select('action').where('entity_id', '=', id).orderBy('at').execute()).map((a) => a.action);

describe('receipts', () => {
  it('takes a photo to a booking and gives the same bytes back', async () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('foto')]);
    const r = await upload(`${g}/receipts?entryId=${w.entries.pharmacy}`, jpeg, 'Zuzahlung Müller.jpg');
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ label: 'Zuzahlung Müller', fileName: 'Zuzahlung Müller.jpg', mimeType: 'image/jpeg', sizeBytes: 8, wholeYear: false, locked: false, entries: [{ id: w.entries.pharmacy, amountCents: -4500, purpose: 'Apotheke' }] });
    const file = await raw(`${g}/receipts/${r.body.id}/file?inline=true`);
    expect(file.rawPayload.equals(jpeg)).toBe(true);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(await audits(r.body.id)).toEqual(['receipt.created']);
    // The generic file routes never serve it.
    const { file_id } = await ctx.db.selectFrom('receipt').select('file_id').where('id', '=', r.body.id).executeTakeFirstOrThrow();
    expect((await api.get(`/files/${file_id}/content`)).status).toBe(404);
  });

  it('refuses a disguised file and keeps nothing of it', async () => {
    const r = await upload(`${g}/receipts`, Buffer.from('<html><script>alert(1)</script>'), 'rechnung.pdf');
    expect([r.status, type(r)]).toEqual([415, 'file-type']);
    expect((await api.get(`/guardianships/${g}/receipts`)).body).toEqual([]);
  });

  it('lists what waits for a booking, and the receipts of a range', async () => {
    const loose = (await upload(`${g}/receipts`, PDF)).body;
    await api.patch(`/guardianships/${g}/receipts/${loose.id}`, { datedOn: '2026-08-01', amountCents: 1999, label: 'Baumarkt' });
    const linked = (await upload(`${g}/receipts?entryId=${w.entries.shoes}`, PDF)).body;
    const ids = async (q: string) => (await api.get(`/guardianships/${g}/receipts${q}`)).body.map((r: { id: string }) => r.id).sort();
    expect(await ids('')).toEqual([loose.id, linked.id].sort());
    expect(await ids('?unlinked=true')).toEqual([loose.id]);
    expect(await ids('?unlinked=false')).toEqual([linked.id]);
    expect(await ids('?from=2026-05-01&to=2026-05-31')).toEqual([linked.id]);
    expect(await ids('?from=2026-08-01')).toEqual([loose.id]);
  });

  it('one contract serves twelve payments; a voided booking is no link any more', async () => {
    const contract = (await upload(`${g}/receipts`, PDF, 'Heimvertrag.pdf')).body;
    expect((await api.patch(`/guardianships/${g}/receipts/${contract.id}`, { wholeYear: true })).body.wholeYear).toBe(true);
    const rents = await ctx.db.selectFrom('ledger_entry').select('id').where('guardianship_id', '=', g).where('amount_cents', '=', -98_000).execute();
    for (const e of rents) expect((await api.put(`/guardianships/${g}/entries/${e.id}/receipts`, { receiptIds: [contract.id] })).status).toBe(200);
    const of = async () => (await api.get(`/guardianships/${g}/receipts`)).body[0].entries.length;
    expect(await of()).toBe(12);
    await ctx.db.updateTable('ledger_entry').set({ status: 'voided', void_reason: 'Doppelt', voided_at: new Date() }).where('id', '=', rents[0]!.id).execute();
    expect(await of()).toBe(11);
    expect(type(await api.put(`/guardianships/${g}/entries/${rents[0]!.id}/receipts`, { receiptIds: [] }))).toBe('entry-voided');
  });

  it('sets the receipts of a booking as a whole; a receipt replaces the reason for none', async () => {
    const [a, b] = [(await addReceipt(ctx.db, w.g, 'A', [w.entries.shoes])).id, (await addReceipt(ctx.db, w.g, 'B')).id];
    await ctx.db.updateTable('ledger_entry').set({ receipt_mode: 'none', no_receipt_reason: 'Automat gibt keine Quittung' }).where('id', '=', w.entries.shoes).execute();
    const url = `/guardianships/${g}/entries/${w.entries.shoes}/receipts`;
    const mode = () => ctx.db.selectFrom('ledger_entry').select(['receipt_mode', 'no_receipt_reason']).where('id', '=', w.entries.shoes).executeTakeFirstOrThrow();
    // Taking one away brings no receipt, so the reason stays.
    expect((await api.put(url, { receiptIds: [] })).body).toEqual([]);
    expect((await mode()).receipt_mode).toBe('none');
    expect((await api.put(url, { receiptIds: [b, a, b] })).body).toHaveLength(2);
    expect(await mode()).toEqual({ receipt_mode: 'open', no_receipt_reason: null });
    expect(await audits(w.entries.shoes)).toEqual(['receipt.linked', 'receipt.linked']);
  });

  it('never crosses into another guardianship', async () => {
    expect((await api.put(`/guardianships/${g}/entries/${w.entries.shoes}/receipts`, { receiptIds: [other.receipt] })).status).toBe(404);
    expect((await api.put(`/guardianships/${g}/entries/${other.entry}/receipts`, { receiptIds: [] })).status).toBe(404);
    expect((await upload(`${g}/receipts?entryId=${other.entry}`, PDF)).status).toBe(404);
    expect((await raw(`${g}/receipts/${other.receipt}/file`)).statusCode).toBe(404);
    expect((await api.del(`/guardianships/${g}/receipts/${other.receipt}`)).status).toBe(404);
    expect((await api.get(`/guardianships/${other.id}/receipts`)).body).toHaveLength(1);
  });

  it('a closed period keeps its receipts; a correction opens it', async () => {
    const r = (await upload(`${g}/receipts?entryId=${w.entries.shoes}`, PDF)).body;
    const paper = await fileYear1();
    expect((await api.get(`/guardianships/${g}/receipts`)).body[0].locked).toBe(true);
    const tries = async () => [
      await api.patch(`/guardianships/${g}/receipts/${r.id}`, { label: 'Anders' }),
      await api.put(`/guardianships/${g}/entries/${w.entries.shoes}/receipts`, { receiptIds: [] }),
      await upload(`${g}/receipts?entryId=${w.entries.pharmacy}`, PDF),
      await api.del(`/guardianships/${g}/receipts/${r.id}`),
    ];
    expect((await tries()).map(type)).toEqual(Array(4).fill('period-locked'));
    expect((await api.get(`/guardianships/${g}/receipts`)).body).toHaveLength(1);
    await correctPaper(ctx.db, w.g, paper);
    expect((await tries()).map((x) => x.status)).toEqual([200, 200, 201, 204]);
    expect(await ctx.db.selectFrom('file').select('id').where('guardianship_id', '=', g).where('purpose', '=', 'receipt').execute()).toHaveLength(1);
  });

  it('needs If-Match, and the rights of the role', async () => {
    const r = (await upload(`${g}/receipts`, PDF, 'x.pdf', 'staff')).body;
    const patch = (h: object) => ctx.app.inject({ method: 'PATCH', url: `/api/v1/guardianships/${g}/receipts/${r.id}`, headers: { cookie: o.cookies.owner, ...h }, payload: { label: 'Neu' } });
    expect((await patch({})).statusCode).toBe(428);
    expect((await patch({ 'if-match': '"alt"' })).statusCode).toBe(412);
    expect((await patch({ 'if-match': `"${r.version}"` })).statusCode).toBe(200);
    expect((await upload(`${g}/receipts`, PDF, 'x.pdf', 'reader')).status).toBe(403);
    expect((await o.as('reader').get(`/guardianships/${g}/receipts`)).status).toBe(200);
  });
});

describe('bank statements and counts', () => {
  const put = (q: string, bytes = PDF, account = w.accounts.current) => upload(`${g}/accounts/${account}/statements?${q}`, bytes, 'Auszug 11.pdf');
  const RANGE = 'coversFrom=2025-11-01&coversTo=2025-11-30&closingCents=-1250';

  it('gives the PDF back byte for byte', async () => {
    const s = await put(RANGE);
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body).toMatchObject({ source: 'statement', coversFrom: '2025-11-01', coversTo: '2025-11-30', closingCents: -1250, fileName: 'Auszug 11.pdf', locked: false });
    const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
    expect(sha((await raw(`${g}/statements/${s.body.id}/file`)).rawPayload)).toBe(sha(PDF));
    expect((await raw(`${g}/statements/${other.statement}/file`)).statusCode).toBe(404);
  });

  it('refuses what is no statement: a photo, days in the wrong order or ahead, a cash box, a foreign account', async () => {
    expect(type(await put(RANGE, Buffer.from([0xff, 0xd8, 0xff, 0xe0])))).toBe('file-type');
    expect(field(await put('coversFrom=2025-12-01&coversTo=2025-11-30&closingCents=0'))).toBe('coversTo');
    expect(field(await put('coversFrom=2099-01-01&coversTo=2099-01-31&closingCents=0'))).toBe('coversTo');
    expect(type(await put(RANGE, PDF, w.accounts.cash))).toBe('no-bank');
    expect((await put(RANGE, PDF, other.account)).status).toBe(404);
  });

  it('takes a typed balance and a count, each where it belongs', async () => {
    const add = (body: object) => api.post(`/guardianships/${g}/statements`, body);
    expect((await add({ accountId: w.accounts.savings, on: '2026-06-30', closingCents: 530_000 })).body).toMatchObject({ source: 'typed', coversFrom: null, fileName: null });
    expect((await add({ accountId: w.accounts.cash, on: '2026-06-30', closingCents: 19_990, source: 'count' })).body.source).toBe('count');
    expect(field(await add({ accountId: w.accounts.savings, on: '2026-06-30', closingCents: 1, source: 'count' }))).toBe('source');
    expect(field(await add({ accountId: w.accounts.cash, on: '2026-06-30', closingCents: -1, source: 'count' }))).toBe('closingCents');
    expect((await add({ accountId: other.account, on: '2026-06-30', closingCents: 1 })).status).toBe(404);
  });

  it('keeps the cash rule when the balance that opens a cash box changes', async () => {
    const box = await addAccount(ctx.db, w.g, 'cash', 'Zweite Kasse', 0, { ledger_from: '2026-07-01' });
    const eve = await addStatement(ctx.db, w.g, box, '2026-06-30', 1000, 'count');
    await addEntry(ctx.db, w.g, box, '2026-07-02', -800, 'Kiosk');
    expect(type(await api.patch(`/guardianships/${g}/statements/${eve}`, { closingCents: 700 }))).toBe('cash-below-zero');
    expect((await api.patch(`/guardianships/${g}/statements/${eve}`, { closingCents: 900 })).status).toBe(200);
  });

  it('changes and deletes in an open period only, and never what an import read', async () => {
    const s = (await put(RANGE)).body;
    expect((await api.patch(`/guardianships/${g}/statements/${s.id}`, { closingCents: 900, coversTo: '2025-12-31' })).body).toMatchObject({ closingCents: 900, coversTo: '2025-12-31' });
    expect(field(await api.patch(`/guardianships/${g}/statements/${s.id}`, { coversFrom: '2026-02-01' }))).toBe('coversTo');
    const typed = await addStatement(ctx.db, w.g, w.accounts.savings, '2026-03-31', 1);
    expect(field(await api.patch(`/guardianships/${g}/statements/${typed}`, { coversFrom: '2026-03-01' }))).toBe('coversFrom');
    const imported = await addStatement(ctx.db, w.g, w.accounts.current, '2026-03-31', 1, 'import');
    expect(type(await api.patch(`/guardianships/${g}/statements/${imported}`, { closingCents: 2 }))).toBe('from-import');
    expect(type(await api.del(`/guardianships/${g}/statements/${imported}`))).toBe('from-import');
    expect((await api.del(`/guardianships/${g}/statements/${typed}`)).status).toBe(204);
    await fileYear1();
    for (const r of [await put(RANGE), await api.patch(`/guardianships/${g}/statements/${s.id}`, { closingCents: 1 }), await api.del(`/guardianships/${g}/statements/${s.id}`), await api.post(`/guardianships/${g}/statements`, { accountId: w.accounts.savings, on: '2026-03-31', closingCents: 1 })]) expect(type(r)).toBe('period-locked');
  });

  it('names the missing March; a gap only warns', async () => {
    const [first] = w.periods;
    await ctx.db.deleteFrom('account_statement').where('account_id', '=', w.accounts.current).execute();
    await put('coversFrom=2025-11-01&coversTo=2026-02-28&closingCents=1');
    await put('coversFrom=2026-04-01&coversTo=2026-10-31&closingCents=583550');
    const cover = async (q = '') => (await api.get(`/guardianships/${g}/statements/coverage${q}`)).body;
    const c = await cover(`?periodId=${first}`);
    expect(c).toMatchObject({ from: YEAR_1.from, to: YEAR_1.to });
    expect(c.accounts.find((a: { accountId: string }) => a.accountId === w.accounts.current)).toEqual({ accountId: w.accounts.current, complete: false, missing: [{ from: '2026-03-01', to: '2026-03-31' }] });
    expect(c.accounts.map((a: { accountId: string }) => a.accountId)).not.toContain(w.accounts.cash);
    // Without a choice: the oldest open period; once that is filed, the next one, up to the last month that is over.
    expect((await cover()).from).toBe(YEAR_1.from);
    await fileYear1();
    const next = await cover();
    expect(next.from).toBe(YEAR_2.from);
    expect(next.to < YEAR_2.to).toBe(true);
    expect((await api.get(`/guardianships/${g}/statements/coverage?periodId=${other.id}`)).status).toBe(404);
  });

  it('has nothing to miss before the first month is over', async () => {
    const fresh = await addGuardianship(ctx.db, o.organizationId, { effective_on: '2099-01-01', books_from: '2099-01-01', person: { last_name: 'Neu' } });
    await addPeriod(ctx.db, fresh, '2099-12-31');
    await addAccount(ctx.db, fresh, 'current', 'Girokonto', 0);
    expect((await api.get(`/guardianships/${fresh.id}/statements/coverage`)).body.accounts).toEqual([]);
  });
});

describe('assets and debts', () => {
  const value = (valueCents: number, valuedOn: string = YEAR_1.from) => ({ valuedOn, valueCents, basis: 'estimate' });
  const list = async (q = '') => (await api.get(`/guardianships/${g}/assets${q}`)).body;

  it('half a house counts half, debts are subtracted, in the order of the inventory', async () => {
    const r = await api.post(`/guardianships/${g}/assets`, { kind: 'real_estate', label: 'Haus Gartenstraße', shareNum: 1, shareDen: 2, value: value(eur(170_000)) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ side: 'asset', heldFrom: YEAR_1.from, valueCents: 17_000_000, shareCents: 8_500_000 });
    const l = await list(`?on=${YEAR_1.from}`);
    expect(l.items.map((i: { kind: string }) => i.kind)).toEqual(['securities', 'real_estate', 'other_debt']);
    expect(l.totalCents).toBe(eur(85_000 + 3000 - 600));
    expect(l.booksFrom).toBe(YEAR_1.from);
  });

  it('uses the last value on or before the day; without one the total is unknown', async () => {
    expect((await list('?on=2026-10-30')).items[0].valueCents).toBe(eur(3000));
    expect((await list(`?on=${YEAR_1.to}`)).items[0].valueCents).toBe(eur(3180));
    await api.post(`/guardianships/${g}/assets`, { kind: 'life_insurance', label: 'Versicherung', value: value(100, '2026-10-31') });
    expect(await list('?on=2026-10-30')).toMatchObject({ totalCents: null });
    expect((await list(`?on=${YEAR_1.to}`)).totalCents).toBe(eur(3180 - 480) + 100);
  });

  it('found later leaves the opening alone and adds up with the figures of the period', async () => {
    const before = periodFigures(await loadBooks(ctx.db, g), YEAR_1).totals;
    await fileYear1();
    const late = { kind: 'life_insurance', label: 'Vergessene Versicherung', value: value(81_240, '2026-11-15') };
    expect(type(await api.post(`/guardianships/${g}/assets`, late))).toBe('opening-locked');
    const r = await api.post(`/guardianships/${g}/assets`, { ...late, foundOn: '2026-11-15' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const books = await loadBooks(ctx.db, g);
    expect(periodFigures(books, YEAR_1).totals).toEqual(before);
    const [y1, y2] = [periodFigures(books, YEAR_1).totals, periodFigures(books, YEAR_2).totals];
    expect(y2.openingCents).toBe(y1.closingCents);
    expect(y2.addedCents).toBe(81_240);
    expect((await list('?on=2026-11-14')).items).toHaveLength(2);
    expect((await list('?on=2026-11-15')).items).toHaveLength(3);
  });

  it('a closed period keeps values, share and existence; a new value goes to the open one', async () => {
    await fileYear1();
    const fund = (await list()).items[0];
    expect(fund.values.map((v: { locked: boolean }) => v.locked)).toEqual([true, true]);
    const url = `/guardianships/${g}/assets/${fund.id}`;
    expect(type(await api.del(`${url}/values/${fund.values[0].id}`))).toBe('period-locked');
    expect(type(await api.post(`${url}/values`, value(1, '2026-05-01')))).toBe('period-locked');
    expect(type(await api.patch(url, { shareDen: 2 }))).toBe('opening-locked');
    expect(type(await api.patch(url, { heldUntil: '2026-10-01' }))).toBe('period-locked');
    expect((await api.del(url)).status).toBe(409);
    expect((await api.patch(url, { details: 'Depot 4711' })).body.details).toBe('Depot 4711');
    const r = await api.post(`${url}/values`, value(eur(3300), '2026-11-30'));
    expect(r.body.values).toHaveLength(3);
    expect(type(await api.post(`${url}/values`, value(1, '2026-11-30')))).toBe('value-exists');
    expect((await api.del(`${url}/values/${r.body.values[2].id}`)).status).toBe(204);
  });

  it('says which day or share is wrong', async () => {
    const add = async (over: object) => field(await api.post(`/guardianships/${g}/assets`, { kind: 'vehicle', label: 'Auto', value: value(1), ...over }));
    expect(await add({ shareNum: 3, shareDen: 2 })).toBe('shareNum');
    expect(await add({ heldFrom: '2020-01-01' })).toBe('heldFrom');
    expect(await add({ heldFrom: '2026-05-01', foundOn: '2026-04-01' })).toBe('foundOn');
    expect(await add({ value: value(1, '2099-01-01') })).toBe('valuedOn');
    expect((await list()).items).toHaveLength(2);
  });

  it('is out of the sum from the day it went; the entry can go while nothing is closed', async () => {
    const url = `/guardianships/${g}/assets/${w.assets.fund}`;
    await api.patch(url, { heldUntil: '2026-08-31' });
    expect((await list('?on=2026-08-31')).totalCents).toBe(-eur(600));
    expect((await list()).items[0].heldUntil).toBe('2026-08-31');
    expect((await api.del(url)).status).toBe(204);
    expect((await api.patch(`/guardianships/${other.id}/assets/${w.assets.debt}`, { label: 'Fremd' })).status).toBe(404);
  });
});

describe('regular income and expenses', () => {
  it('adds up per month, whatever the interval', async () => {
    const add = (body: object) => api.post(`/guardianships/${g}/regular-items`, { direction: 'expense', category: 'utilities', label: 'Rundfunkbeitrag', amountCents: 5508, intervalMonths: 3, validFrom: '2025-11-01', ...body });
    const fee = await add({});
    expect(fee.body.monthlyCents).toBe(1836);
    await add({ label: 'Versicherung', category: 'insurance', amountCents: 10_000, intervalMonths: 12, validUntil: '2026-01-31' });
    await add({ direction: 'income', category: 'pension', label: 'Altersrente', counterparty: 'Rentenkasse', amountCents: 145_000, intervalMonths: 1 });
    const at = async (q: string) => (await api.get(`/guardianships/${g}/regular-items${q}`)).body;
    expect(await at('?on=2026-01-31')).toMatchObject({ monthlyIncomeCents: 145_000, monthlyExpensesCents: 1836 + 833 });
    expect(await at('?on=2026-02-01')).toMatchObject({ monthlyExpensesCents: 1836, items: { length: 2 } });
    // Without a day every entry comes back, the ended one too.
    expect((await at('')).items).toHaveLength(3);
    const url = `/guardianships/${g}/regular-items/${fee.body.id}`;
    expect((await api.patch(url, { amountCents: 6000 })).body.monthlyCents).toBe(2000);
    expect(field(await api.patch(url, { validUntil: '2025-10-01' }))).toBe('validUntil');
    expect((await api.del(`/guardianships/${other.id}/regular-items/${fee.body.id}`)).status).toBe(404);
    expect((await api.del(url)).status).toBe(204);
    expect(await audits(fee.body.id)).toEqual(['regular_item.created', 'regular_item.updated', 'regular_item.deleted']);
  });
});
