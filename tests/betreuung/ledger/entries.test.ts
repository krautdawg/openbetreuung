import { describe, expect, it } from 'vitest';
import { isVague } from '../../../src/shared/betreuung/entries.ts';
import { client } from '../../helpers.ts';
import { addAccount, addEntry, addFile, addGuardianship, addPeriod, addReceipt, agentTokens, correctPaper, eur, filePaper, HANDBOOK, handbookYear, secondYear, setAgents, workedYear, YEAR_1, YEAR_2, type G } from '../fixtures.ts';
import { ledgerSuite, refusal, scoped } from './setup.ts';

const s = await ledgerSuite();

async function purse(openingCents = 2500) {
  const g = await addGuardianship(s.db, s.o.organizationId);
  await addPeriod(s.db, g, YEAR_1.to);
  const giro = await addAccount(s.db, g, 'current', 'Girokonto', eur(1000));
  const cash = await addAccount(s.db, g, 'cash', 'Barkasse', openingCents);
  return { g, giro, cash };
}
/** A row as an import writes it. */
async function bankRow(g: G, accountId: string, bookedOn: string, amountCents: number, purpose: string) {
  const file = await addFile(s.db, g, 'import', 'umsaetze.csv');
  const run = await s.db.insertInto('import_run').values({ organization_id: g.organizationId, guardianship_id: g.id, account_id: accountId, file_id: file.id, format: 'dkb', status: 'committed', counts: '{}' }).returning('id').executeTakeFirstOrThrow();
  return addEntry(s.db, g, accountId, bookedOn, amountCents, purpose, { source: 'import', import_run_id: run.id, raw: JSON.stringify({ Buchungstag: bookedOn, Betrag: amountCents }) });
}

describe('bookings', () => {
  it('lists them in order with running balance, share and receipt number, page by page', async () => {
    const { g } = await purse();
    const joint = await addAccount(s.db, g, 'savings', 'Sparbuch', eur(1300), { share_den: 2 });
    await addEntry(s.db, g, joint, '2026-02-10', eur(22), 'Zinsen');
    const row = (await s.api(g).get(`/entries?accountId=${joint}`)).body.items[0];
    expect(row).toMatchObject({ amountCents: 2200, shareCents: 1100, balanceAfterCents: 132_200, receiptNumber: 1, status: 'confirmed', locked: false });

    const many = await addAccount(s.db, g, 'other', 'Viele', 0);
    await s.db.insertInto('ledger_entry').values(Array.from({ length: 1000 }, () => ({ organization_id: g.organizationId, guardianship_id: g.id, account_id: many, booked_on: '2026-01-02', amount_cents: 10, purpose: 'Pfand' }))).execute();
    const seen: string[] = [];
    let last = 0;
    for (let cursor: string | null = ''; cursor !== null;) {
      const page = (await s.api(g).get(`/entries?accountId=${many}${cursor ? `&cursor=${cursor}` : ''}`)).body as { items: { id: string; balanceAfterCents: number }[]; nextCursor: string | null };
      seen.push(...page.items.map((i) => i.id));
      last = page.items.at(-1)!.balanceAfterCents;
      cursor = page.nextCursor;
    }
    expect(new Set(seen).size).toBe(1000);
    // A thousand times ten cents.
    expect(last).toBe(10_000);
  });

  it('starts the numbers again in every period', async () => {
    const { g, giro } = await purse();
    await addEntry(s.db, g, giro, '2026-10-30', -100, 'Porto');
    await addEntry(s.db, g, giro, '2026-11-02', -200, 'Porto');
    await addEntry(s.db, g, giro, '2026-03-02', -300, 'Porto');
    expect((await s.api(g).get('/entries')).body.items.map((e: { bookedOn: string; receiptNumber: number }) => [e.bookedOn, e.receiptNumber])).toEqual([['2026-03-02', 1], ['2026-10-30', 2], ['2026-11-02', 1]]);
  });

  it('finds by words and by amount, and what still needs an answer', async () => {
    const { g, giro } = await purse();
    const vague = await addEntry(s.db, g, giro, '2026-01-02', eur(-12.5), 'SEPA-Überweisung 4711', { receipt_mode: 'statement' });
    const clear = await addEntry(s.db, g, giro, '2026-01-03', eur(-30), 'Schuhe', { counterparty: 'Schuhhaus 100%' });
    const proven = await addEntry(s.db, g, giro, '2026-01-04', eur(-40), 'Apotheke');
    await addReceipt(s.db, g, 'Kassenbon', [proven]);
    const ids = async (query: string) => (await s.api(g).get(`/entries?${query}`)).body.items.map((e: { id: string }) => e.id);
    expect(await ids('q=12,50')).toEqual([vague]);
    expect(await ids('q=100%25')).toEqual([clear]);
    expect(await ids('q=%25')).toEqual([clear]);
    expect(await ids('open=purpose')).toEqual([vague]);
    expect(await ids('open=receipt')).toEqual([clear]);
    expect(await ids('open=receipt,purpose')).toEqual([vague, clear]);
    await s.api(g).patch(`/entries/${vague}`, { explanation: 'Taxi zum Augenarzt' });
    expect(await ids('open=purpose')).toEqual([]);
    expect((await s.api(g).get('/entries?open=nichts')).status).toBe(400);
    expect((await s.api(g).get('/entries?cursor=quatsch')).status).toBe(400);
  });

  it('knows words that say nothing', () => {
    expect([null, '', 'Überweisung', 'SEPA Lastschrift', 'Rechnung 4711', '0815'].filter((w) => !isVague(w))).toEqual([]);
    expect(['Miete', 'Rechnung Schuhhaus', 'Überweisung Miete Mai'].filter(isVague)).toEqual([]);
  });

  it('answers a missing receipt with a reason, never with silence', async () => {
    const { g, giro } = await purse();
    const e = await addEntry(s.db, g, giro, '2026-01-02', -200, 'Briefmarken');
    expect((await s.api(g).patch(`/entries/${e}`, { receiptMode: 'none' })).body.errors[0].field).toBe('noReceiptReason');
    expect((await s.api(g).patch(`/entries/${e}`, { receiptMode: 'none', noReceiptReason: 'Automat gibt keine Quittung' })).body).toMatchObject({ receiptMode: 'none', noReceiptReason: 'Automat gibt keine Quittung' });
    expect((await s.api(g).patch(`/entries/${e}`, { receiptMode: 'statement' })).body).toMatchObject({ receiptMode: 'statement', noReceiptReason: null });
  });

  it('is written once per key, needs a day inside the ledger and an account of this guardianship', async () => {
    const { g, giro } = await purse();
    const other = await purse();
    const send = (key: string) => s.ctx.app.inject({ method: 'POST', url: `/api/v1/guardianships/${g.id}/entries`, headers: { cookie: s.o.cookies.owner, 'idempotency-key': key }, payload: { accountId: giro, bookedOn: '2026-01-02', amountCents: -100, purpose: 'Porto' } });
    const [a, b] = [await send('schluessel-1'), await send('schluessel-1')];
    expect(b.json().id).toBe(a.json().id);
    expect((await s.api(g).get('/entries')).body.items).toHaveLength(1);
    expect(refusal(await s.api(g).post('/entries', { accountId: giro, bookedOn: '2025-10-31', amountCents: -100 }))).toBe('409 entry-outside-account');
    expect((await s.api(g).post('/entries', { accountId: other.giro, bookedOn: '2026-01-02', amountCents: -100 })).status).toBe(404);
    expect((await s.api(g).post('/entries', { accountId: giro, bookedOn: '2026-01-02', amountCents: 0 })).status).toBe(400);
    expect((await s.api(g, 'reader').post('/entries', { accountId: giro, bookedOn: '2026-01-02', amountCents: -1 })).status).toBe(403);
  });
});

describe('cash box', () => {
  it('names the 15.00 that are missing, on the day itself and on a past day', async () => {
    const { g, cash } = await purse();
    const pay = (bookedOn: string, amountCents: number) => s.api(g).post('/entries', { accountId: cash, bookedOn, amountCents, purpose: 'Friseurin' });
    const r = await pay('2026-05-10', -4000);
    expect(refusal(r)).toBe('409 cash-below-zero');
    expect(r.body).toMatchObject({ missingCents: 1500, day: '2026-05-10', accountId: cash });
    expect(r.body.detail).toContain('15,00 €');
    expect((await s.api(g).get('/entries')).body.items).toEqual([]);

    expect((await pay('2026-05-10', -2000)).status).toBe(201);
    // Enough on the day itself, but not any more on the tenth.
    expect((await pay('2026-05-01', -1000)).body).toMatchObject({ missingCents: 500, day: '2026-05-10' });
    // Money that comes in and goes out on one day is fine, whatever the order.
    expect((await s.api(g).post('/entries', { accountId: cash, bookedOn: '2026-05-10', amountCents: 5000, purpose: 'Abhebung' })).status).toBe(201);
  });

  it('holds for confirming, voiding, correcting and changing the opening', async () => {
    const { g, cash } = await purse(0);
    const into = await addEntry(s.db, g, cash, '2026-05-01', 5000, 'Abhebung');
    await addEntry(s.db, g, cash, '2026-05-02', -4000, 'Friseurin');
    const proposal = await addEntry(s.db, g, cash, '2026-05-03', -2000, 'Kino', { status: 'proposed' });
    expect((await s.api(g).post('/entries/confirm', { ids: [proposal] })).body).toMatchObject({ missingCents: 1000 });
    expect(refusal(await s.api(g).post(`/entries/${into}/void`, { reason: 'Falsch' }))).toBe('409 cash-below-zero');
    expect(refusal(await s.api(g).post(`/entries/${into}/correct`, { bookedOn: '2026-05-03', amountCents: 5000, reason: 'Falscher Tag' }))).toBe('409 cash-below-zero');
    expect((await s.db.selectFrom('ledger_entry').select('status').where('id', '=', into).executeTakeFirstOrThrow()).status).toBe('confirmed');
    const box = await addAccount(s.db, g, 'cash', 'Zweite Kasse', 1000);
    await addEntry(s.db, g, box, '2026-05-02', -1000, 'Kino');
    expect(refusal(await s.api(g).patch(`/accounts/${box}`, { openingCents: 500 }))).toBe('409 cash-below-zero');
  });

  it('two payments at the same moment cannot both spend the last money', async () => {
    const { g, cash } = await purse();
    const answers = await Promise.all([1, 2].map(() => s.api(g).post('/entries', { accountId: cash, bookedOn: '2026-05-10', amountCents: -2000, purpose: 'Friseurin' })));
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
  });
});

describe('what is written stays', () => {
  it('a bank row keeps day, amount and words; explanation and category may follow', async () => {
    const { g, giro } = await purse();
    const e = await bankRow(g, giro, '2026-01-05', eur(-67.2), 'RG 4711');
    for (const change of [{ amountCents: -6000 }, { bookedOn: '2026-01-06' }, { purpose: 'Strom' }, { counterparty: 'Stadtwerke' }]) expect(refusal(await s.api(g).patch(`/entries/${e}`, change))).toBe('409 entry-fixed');
    expect((await s.api(g).patch(`/entries/${e}`, { explanation: 'Strom Januar', category: 'utilities' })).body).toMatchObject({ purpose: 'RG 4711', explanation: 'Strom Januar', category: 'utilities' });
    expect(refusal(await s.api(g).post(`/entries/${e}/correct`, { bookedOn: '2026-01-05', amountCents: -6000, reason: 'Anderer Betrag' }))).toBe('409 bank-entry');
    expect(refusal(await s.api(g).del(`/entries/${e}`))).toBe('409 entry-fixed');
    expect((await s.api(g).get(`/entries/${e}`)).body.raw).toEqual({ Buchungstag: '2026-01-05', Betrag: '-6720' });
    expect((await s.api(g).post(`/entries/${e}/void`, { reason: 'Doppelt importiert' })).body).toMatchObject({ status: 'voided', balanceAfterCents: null });
  });

  it('corrects 45.00 to 54.00 and again: only the last one counts, all of them stay with their reason', async () => {
    const { g, giro } = await purse();
    const receipt = await s.api(g).post('/entries', { accountId: giro, bookedOn: '2026-07-20', amountCents: -4500, purpose: 'Apotheke', category: 'health' });
    const first = receipt.body.id as string;
    await s.db.insertInto('entry_receipt').values({ organization_id: g.organizationId, guardianship_id: g.id, entry_id: first, receipt_id: (await addReceipt(s.db, g, 'Kassenbon')).id }).execute();
    const second = await s.api(g).post(`/entries/${first}/correct`, { bookedOn: '2026-07-20', amountCents: -5400, reason: 'Zahlendreher' });
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ amountCents: -5400, purpose: 'Apotheke', category: 'health', receiptCount: 1, replacesId: first, balanceAfterCents: 94_600, unlinkedTransfer: null });
    const third = await s.api(g).post(`/entries/${second.body.id}/correct`, { bookedOn: '2026-07-21', amountCents: -5400, purpose: 'Apotheke am Markt', reason: 'Falscher Tag' });
    const detail = (await s.api(g).get(`/entries/${third.body.id}`)).body;
    expect(detail.history.map((h: { action: string }) => h.action)).toEqual(['entry.created', 'entry.voided', 'entry.corrected', 'entry.voided', 'entry.corrected']);
    expect(detail.receipts).toHaveLength(1);
    const old = (await s.api(g).get(`/entries/${first}`)).body;
    expect(old).toMatchObject({ status: 'voided', voidReason: 'Zahlendreher', replacedById: second.body.id });
    expect((await s.api(g).get('/accounts')).body[0].balanceCents).toBe(94_600);
    // The replaced one is history: no second correction, no change, no void.
    for (const r of [await s.api(g).post(`/entries/${first}/correct`, { bookedOn: '2026-07-20', amountCents: -1, reason: 'Noch einmal' }), await s.api(g).patch(`/entries/${first}`, { explanation: 'x' }), await s.api(g).post(`/entries/${first}/void`, { reason: 'Noch einmal' })]) expect(refusal(r)).toBe('409 entry-fixed');
    expect((await s.api(g).post(`/entries/${third.body.id}/void`, {})).status).toBe(400);
  });

  it('names the paper a day stands in, and lets a correction open only its own year', async () => {
    const w = await workedYear(s.db, s.o.organizationId);
    const second = await secondYear(s.db, w);
    const one = await filePaper(s.db, w.g, 'account', YEAR_1, '2026-11-20');
    await filePaper(s.db, w.g, 'account', YEAR_2, '2027-11-20');
    const book = (bookedOn: string) => s.api(w.g).post('/entries', { accountId: w.accounts.current, bookedOn, amountCents: -100, purpose: 'Porto' });
    const r = await book('2026-05-05');
    expect(refusal(r)).toBe('409 period-locked');
    expect(r.body).toMatchObject({ filingId: one, coversTo: YEAR_1.to });
    // Money on its way over the cut-off can still not be linked: both years are closed.
    expect(refusal(await s.api(w.g).post('/transfers', { outEntryId: w.entries.lateOut, inEntryId: second.lateIn }))).toBe('409 period-locked');
    await correctPaper(s.db, w.g, one);
    expect((await s.api(w.g).post(`/entries/${w.entries.pharmacy}/correct`, { bookedOn: '2026-07-20', amountCents: eur(-54), reason: 'Zahlendreher' })).status).toBe(201);
    expect(refusal(await book('2026-12-05'))).toBe('409 period-locked');
    // A correction cannot carry a booking into the closed year either.
    expect(refusal(await s.api(w.g).post(`/entries/${w.entries.shoes}/correct`, { bookedOn: '2026-12-05', amountCents: -100, reason: 'Anderes Jahr' }))).toBe('409 period-locked');
  });
});

describe('transfers', () => {
  it('raises income and expenses alike, and the whole stays the same', async () => {
    const { g, giro } = await purse();
    const book = await addAccount(s.db, g, 'savings', 'Sparbuch', 0);
    const [p] = (await s.api(g).get('/periods')).body;
    const e = await s.api(g).post('/entries', { accountId: giro, bookedOn: '2026-02-01', amountCents: -235_00, purpose: 'Auf das Sparbuch' });
    const t = await s.api(g).post('/transfers', { entryId: e.body.id, otherAccountId: book });
    expect(t.body).toMatchObject({ amountCents: 23_500, outOn: '2026-02-01', inOn: '2026-02-01', dateNote: null });
    expect((await s.api(g).get('/periods')).body[0].sums).toMatchObject({ incomeCents: 23_500, expensesCents: 23_500, closingCents: p.sums.closingCents });
    const half = (await s.api(g).get(`/entries/${t.body.inEntryId}`)).body;
    expect(half).toMatchObject({ category: 'transfer', purpose: 'Umbuchung von: Girokonto', transfer: { otherEntryId: e.body.id, otherAccountId: giro } });
    // Each booking belongs to one pair.
    expect(refusal(await s.api(g).post('/transfers', { entryId: e.body.id, otherAccountId: book }))).toBe('409 transfer-exists');
    expect((await s.api(g).get(`/entries?accountId=${book}`)).body.items).toHaveLength(1);
    expect((await s.api(g).del(`/transfers/${t.body.id}`)).status).toBe(204);
    expect((await s.api(g).get('/transfers/suggestions')).body.pairs).toHaveLength(1);
  });

  it('refuses halves that do not fit', async () => {
    const { g, giro, cash } = await purse();
    const out = await addEntry(s.db, g, giro, '2026-02-01', -5000, 'Abhebung');
    const wrong = await addEntry(s.db, g, cash, '2026-02-01', 4000, 'Abhebung');
    expect(refusal(await s.api(g).post('/transfers', { outEntryId: out, inEntryId: wrong }))).toBe('409 transfer-mismatch');
    expect(refusal(await s.api(g).post('/transfers', { entryId: out, otherAccountId: giro }))).toBe('409 transfer-mismatch');
    // A payment out of the empty box is no way to bring money to the bank.
    const deposit = await addEntry(s.db, g, giro, '2026-01-01', 90_000, 'Einzahlung');
    expect(refusal(await s.api(g).post('/transfers', { entryId: deposit, otherAccountId: cash }))).toBe('409 cash-below-zero');
    const locked = await addAccount(s.db, g, 'savings', 'Nur Bestände', 0, { ledger_from: null });
    expect(refusal(await s.api(g).post('/transfers', { entryId: out, otherAccountId: locked }))).toBe('409 entry-outside-account');
  });

  it('suggests pairs within ten days and halves without a partner, not what the person withdrew alone', async () => {
    const { g, giro, cash } = await purse();
    const out = await addEntry(s.db, g, giro, '2026-03-02', -5000, 'Geldautomat Marktplatz');
    const near = await addEntry(s.db, g, cash, '2026-03-04', 5000, 'Vom Konto');
    await addEntry(s.db, g, cash, '2026-03-11', 5000, 'Geschenk', { category: 'other_income' });
    const alone = await addEntry(s.db, g, giro, '2026-05-02', -7000, 'Geldautomat Marktplatz');
    await addEntry(s.db, g, giro, '2026-06-02', -3000, 'Geldautomat Marktplatz', { self_withdrawn: true });
    await addEntry(s.db, g, giro, '2026-06-03', -3300, 'Schuhe', { category: 'living' });
    const r = (await s.api(g).get('/transfers/suggestions')).body;
    expect(r.pairs.map((p: { out: { id: string }; in: { id: string } }) => [p.out.id, p.in.id])).toEqual([[out, near]]);
    expect(r.singles.map((e: { id: string }) => e.id)).toEqual([alone]);
    expect((await s.api(g).get('/entries?open=transfer')).body.items.map((e: { id: string }) => e.id)).toEqual([out, near, alone]);
  });

  it('keeps a word on two different days, and links money on its way over a closed year', async () => {
    const h = await handbookYear(s.db, s.o.organizationId);
    const w3 = (await s.api(h.g).get(`/entries?accountId=${h.accounts.current}&from=2024-07-01&to=2024-07-01`)).body.items[0];
    expect(w3).toMatchObject({ bookedOn: '2024-07-01', transfer: { otherBookedOn: '2024-05-20', dateNote: null } });
    const pair = { outEntryId: w3.id, inEntryId: w3.transfer.otherEntryId };
    expect((await s.api(h.g).post('/transfers', { ...pair, dateNote: 'Geld ausgelegt und später abgehoben' })).body).toMatchObject({ id: h.transfers.w3, dateNote: 'Geld ausgelegt und später abgehoben' });
    await filePaper(s.db, h.g, 'account', HANDBOOK, '2024-11-20');
    expect(refusal(await s.api(h.g).post('/transfers', { ...pair, dateNote: 'Anders' }))).toBe('409 period-locked');

    const w = await workedYear(s.db, s.o.organizationId);
    await filePaper(s.db, w.g, 'account', YEAR_1, '2026-11-10');
    const lateIn = (await secondYear(s.db, w)).lateIn;
    expect((await s.api(w.g).get('/transfers/suggestions')).body.pairs).toHaveLength(1);
    expect((await s.api(w.g).post('/transfers', { outEntryId: w.entries.lateOut, inEntryId: lateIn })).status).toBe(201);
  });

  it('names the pair a correction took apart', async () => {
    const w = await workedYear(s.db, s.o.organizationId);
    const r = await s.api(w.g).post(`/entries/${w.entries.toSavings}/correct`, { bookedOn: '2026-06-10', amountCents: eur(-350), reason: 'Betrag falsch gelesen' });
    expect(r.body.unlinkedTransfer).toMatchObject({ id: w.transfers.savings, otherEntryId: w.entries.intoSavings, otherAccountId: w.accounts.savings });
    expect((await s.api(w.g).get(`/entries/${w.entries.intoSavings}`)).body).toMatchObject({ status: 'confirmed', transfer: null });
    expect((await s.api(w.g).post(`/entries/${w.entries.toCash}/void`, { reason: 'Gab es nicht' })).body.transfer).toBeNull();
  });
});

describe('agents', () => {
  it('write proposals only, and touch nothing else', async () => {
    const { g, giro } = await purse();
    await setAgents(s.db, s.o.organizationId, true);
    const mine = await addEntry(s.db, g, giro, '2026-01-01', -100, 'Eigene');
    const waiting = await addEntry(s.db, g, giro, '2026-01-01', -100, 'Eigener Vorschlag', { status: 'proposed' });
    const tokens = await agentTokens(s.o);
    for (const token of [tokens.agent, tokens.apiKey]) {
      const agent = scoped(client(s.ctx.app, { token }), g.id);
      const p = await agent.post('/entries', { accountId: giro, bookedOn: '2026-01-05', amountCents: -1200, purpose: 'Zeitschriften' });
      expect(p.body).toMatchObject({ status: 'proposed', viaAgent: true, balanceAfterCents: null, receiptNumber: null, createdBy: expect.stringMatching(/\S/) });
      const label = (await s.db.selectFrom('audit_event').select('actor_label').where('entity_id', '=', p.body.id as string).executeTakeFirstOrThrow()).actor_label;
      expect(p.body.createdBy).toBe(label.replace(/^API: /, ''));
      expect((await agent.patch(`/entries/${p.body.id}`, { amountCents: -1300, category: 'leisure' })).body).toMatchObject({ amountCents: -1300 });
      for (const id of [mine, waiting]) expect(refusal(await agent.patch(`/entries/${id}`, { explanation: 'Neu' }))).toBe('403 person-required');
      expect(refusal(await agent.del(`/entries/${waiting}`))).toBe('403 person-required');
      // A confirmed booking is deleted by nobody, so asking the person would not help.
      expect(refusal(await agent.del(`/entries/${mine}`))).toBe('409 entry-fixed');
      expect(refusal(await agent.post('/entries/confirm', { ids: [p.body.id] }))).toBe('403 person-required');
      expect((await s.api(g).post('/entries/confirm', { ids: [p.body.id] })).body).toEqual({ confirmed: 1 });
      // Confirmed: out of reach for the agent, and the balance counts it.
      expect(refusal(await agent.patch(`/entries/${p.body.id}`, { explanation: 'Neu' }))).toBe('403 person-required');
    }
    expect((await s.api(g).get('/accounts')).body[0].balanceCents).toBe(100_000 - 100 - 2600);
    expect((await s.api(g).del(`/entries/${waiting}`)).status).toBe(204);
    expect((await s.api(g).post('/entries/confirm', { ids: ['00000000-0000-4000-8000-000000000001'] })).status).toBe(404);
  });
});

describe('papers for cash', () => {
  it('prints a receipt to sign for cash that was paid out, and nothing for a bank transfer', async () => {
    const { g, giro, cash } = await purse(10_000);
    const paid = await addEntry(s.db, g, cash, '2026-05-10', -5000, 'Taschengeld Mai');
    const r = await s.api(g, 'reader').get(`/entries/${paid}/cash-receipt.pdf`);
    expect(r.status).toBe(200);
    expect(r.headers).toMatchObject({ 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="Quittung-2026-05-10.pdf"' });
    expect(String(r.body).startsWith('%PDF')).toBe(true);
    const bank = await addEntry(s.db, g, giro, '2026-05-10', -5000, 'Miete');
    expect(refusal(await s.api(g).get(`/entries/${bank}/cash-receipt.pdf`))).toBe('409 no-cash-payment');
  });

  it('prints the declaration for money the person withdrew alone', async () => {
    const { g, giro } = await purse();
    expect(refusal(await s.api(g).get('/self-withdrawals.pdf?from=2026-01-01&to=2026-12-31'))).toBe('409 nothing-withdrawn');
    await addEntry(s.db, g, giro, '2026-06-02', -3000, 'Geldautomat', { self_withdrawn: true });
    expect((await s.api(g).get('/self-withdrawals.pdf?from=2026-01-01&to=2026-12-31')).status).toBe(200);
    expect((await s.api(g).get('/self-withdrawals.pdf?from=2026-12-31&to=2026-01-01')).status).toBe(400);
  });
});

describe('English', () => {
  it('answers the refusals in English and keeps the codes', async () => {
    const { g, cash } = await purse();
    const r = await s.ctx.app.inject({ method: 'POST', url: `/api/v1/guardianships/${g.id}/entries`, headers: { cookie: `${s.o.cookies.owner}; ui_lang=en`, 'idempotency-key': 'english-1' }, payload: { accountId: cash, bookedOn: '2026-05-10', amountCents: -4000 } });
    expect(r.json()).toMatchObject({ title: 'There was not that much money in the cash box.', detail: 'On 10.05.2026, €15,00 would be missing. First enter the withdrawal that brought the money into the cash box.' });
    expect(r.json().type).toMatch(/cash-below-zero$/);
    const e = await addEntry(s.db, g, cash, '2026-05-10', -100, 'Porto');
    const v = await s.ctx.app.inject({ method: 'POST', url: `/api/v1/guardianships/${g.id}/entries/${e}/void`, headers: { cookie: `${s.o.cookies.owner}; ui_lang=en` }, payload: { reason: 'x' } });
    expect(v.json().errors[0].message).toBe('Please give a short reason.');
  });
});
