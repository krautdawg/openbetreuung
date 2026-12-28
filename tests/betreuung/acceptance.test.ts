import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, reset, setupOrganization, testApp } from '../helpers.ts';
import { ASSET_KINDS } from '../../src/shared/betreuung/common.ts';
import type { AccountCheck } from '../../src/shared/betreuung/figures.ts';
import type { FilingDetail } from '../../src/shared/betreuung/filings.ts';
import { eur, HANDBOOK, HANDBOOK_TOTALS } from './fixtures.ts';
import { pdfPages, pdfText } from './papers/read.ts';

/**
 * Acceptance (design.md §8): the worked example of the Lower Saxony handbook for volunteer guardians, pp. 57 to 96, from
 * the setup to the finished Rechnungslegung, only through the public API. The figures are the handbook's, the words ours.
 */
const ctx = await testApp();
afterAll(() => ctx.close());
let api: ReturnType<typeof client>;
let cookie: string;
let id: string;
const accounts: Record<'cash' | 'current' | 'savingsB' | 'savingsC', string> = { cash: '', current: '', savingsB: '', savingsC: '' };
beforeAll(async () => {
  await reset(ctx.db);
  ({ cookie } = await setupOrganization(ctx.app));
  api = client(ctx.app, { cookie });
});

/** The answer of a call that has to work. */
async function ok<T = { id: string }>(call: Promise<{ status: number; body: unknown }>): Promise<T> {
  const r = await call;
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body as T;
}
const post = <T = { id: string }>(path: string, body: object = {}) => ok<T>(api.post(`/guardianships/${id}${path}`, body));
const pdf = async (filingId: string, name: string) => (await ctx.app.inject({ url: `/api/v1/guardianships/${id}/filings/${filingId}/${name}`, headers: { cookie } })).rawPayload;
const check = async (account: string) => (await ok<{ accounts: AccountCheck[] }>(api.get(`/guardianships/${id}/balance-check?on=${HANDBOOK.to}`))).accounts.find((a) => a.accountId === account)!;
const problem = (r: { body: { type: string } }) => r.body.type.split('/').at(-1);

describe('the handbook year of a nephew, from the setup to the paper', () => {
  it('sets up the case: a nephew owes the yearly account', async () => {
    id = (await ok(api.post('/guardianships', { person: { firstName: 'Frieda', lastName: 'Mustermann', birthDate: '1938-04-02', street: 'Beispielweg 1', postalCode: '30159', city: 'Hannover' } }))).id;
    await ok(api.patch(`/guardianships/${id}`, {
      relationship: 'other_family', includesAssets: true, courtOrdersAnswered: true, courtName: 'Amtsgericht Musterstadt', fileNumber: '12 XVII 100/23', land: 'NI',
      effectiveOn: HANDBOOK.from, booksFrom: HANDBOOK.from, guardianName: 'Max Beispiel', guardianStreet: 'Beispielweg 9', guardianPostalCode: '30159', guardianCity: 'Hannover',
    }));
    const g = await post<{ status: string; exempt: boolean; owed: { key: string }[] }>('/activate');
    expect(g).toMatchObject({ status: 'active', exempt: false });
    expect(g.owed.map((p) => p.key)).toEqual(expect.arrayContaining(['inventory', 'account', 'annual_report']));
    expect(g.owed.map((p) => p.key)).not.toContain('initial_report');
  });

  it('opens with 113,975.00: accounts by share, and everything that is no account', async () => {
    const half = { shareNum: 1, shareDen: 2 };
    const ledger = { ledgerFrom: HANDBOOK.from };
    accounts.cash = (await post('/accounts', { kind: 'cash', label: 'Barkasse', openingCents: eur(25), ...ledger })).id;
    accounts.current = (await post('/accounts', { kind: 'current', label: 'Girokonto', openingCents: eur(3000), ...ledger })).id;
    accounts.savingsB = (await post('/accounts', { kind: 'savings', label: 'Sparbuch B', openingCents: eur(7000), ...ledger })).id;
    accounts.savingsC = (await post('/accounts', { kind: 'savings', label: 'Sparbuch C', openingCents: eur(1300), ...half, ...ledger })).id;
    const asset = (kind: string, label: string, value: number, over: object = {}) => post('/assets', { kind, label, value: { valuedOn: HANDBOOK.from, valueCents: eur(value), basis: 'estimate' }, ...over });
    await asset('life_insurance', 'Lebensversicherung', 12_700);
    await asset('real_estate', 'Einfamilienhaus', 170_000, half);
    await asset('household', 'Hausrat', 1000, half);
    await asset('valuables', 'Ring', 5000);
    await asset('valuables', 'Ehering', 100);

    const f = await post<FilingDetail>('/filings', { kind: 'inventory' });
    const none = [...ASSET_KINDS.filter((k) => !['life_insurance', 'real_estate', 'household', 'valuables'].includes(k)), 'income', 'expenses'];
    await ok(api.patch(`/guardianships/${id}/filings/${f.id}`, { content: { none } }));
    const done = await post<FilingDetail>(`/filings/${f.id}/finalise`, { confirmedChecks: [] });
    expect(done).toMatchObject({ status: 'final', figures: { totals: { closingCents: HANDBOOK_TOTALS.openingCents } } });
    expect(pdfText(await pdf(f.id, 'file'))).toContain('113.975,00');
  });

  it('keeps the year: every booking, and the transfers between the own accounts', async () => {
    const book = async (account: string, bookedOn: string, amount: number, explanation: string, category: string | null = null) =>
      (await post('/entries', { accountId: account, bookedOn, amountCents: eur(amount), explanation, category, receiptMode: 'statement' })).id;
    const move = async (from: string, outOn: string, to: string, inOn: string, amount: number, dateNote?: string) =>
      post('/transfers', { outEntryId: await book(from, outOn, -amount, 'Umbuchung', 'transfer'), inEntryId: await book(to, inOn, amount, 'Umbuchung', 'transfer'), ...(dateNote && { dateNote }) });
    const { cash, current, savingsB, savingsC } = accounts;
    await book(current, '2023-11-03', 975, 'Altersrente', 'pension');
    await move(current, '2023-11-03', cash, '2023-11-03', 200);
    await book(cash, '2023-11-03', -200, 'Haushaltsgeld', 'living');
    await book(current, '2023-11-04', -30, 'Strom', 'utilities');
    await book(current, '2023-11-05', -60, 'Wasser', 'utilities');
    await book(current, '2023-11-10', -33, 'Telefon', 'utilities');
    await move(current, '2023-11-20', savingsB, '2023-11-20', 2350);
    await move(current, '2023-12-01', cash, '2023-12-01', 200);
    await book(cash, '2023-12-03', -200, 'Haushaltsgeld', 'living');
    await book(savingsB, '2024-02-01', 73, 'Zinsen', 'interest');
    await book(savingsC, '2024-02-10', 22, 'Zinsen', 'interest');
    await move(savingsB, '2024-05-15', current, '2024-05-15', 100);
    // The first slip of the handbook: 1 July on the account, 20 May in the cash book. It goes in as printed.
    await move(current, '2024-07-01', cash, '2024-05-20', 100);
    await book(cash, '2024-05-20', -100, 'Zuzahlung Rollstuhl', 'health');
  });

  it('finds the balance the handbook prints wrongly: 1,002.00 instead of 1,102.00', async () => {
    const say = (accountId: string, amount: number, source = 'typed') => post('/statements', { accountId, on: HANDBOOK.to, closingCents: eur(amount), source });
    const wrong = await say(accounts.current, 1002);
    await say(accounts.cash, 25, 'count');
    await say(accounts.savingsB, 9323);
    await say(accounts.savingsC, 1322);
    expect(await check(accounts.current)).toMatchObject({ state: 'differs', computedCents: eur(1102), declaredCents: eur(1002), differenceCents: eur(-100) });

    const period = (await ok<{ id: string; endsOn: string }[]>(api.get(`/guardianships/${id}/periods`))).find((p) => p.endsOn === HANDBOOK.to)!;
    const f = await post<FilingDetail>('/filings', { kind: 'account', periodId: period.id });
    const refused = await api.post(`/guardianships/${id}/filings/${f.id}/finalise`, { confirmedChecks: [] });
    expect(problem(refused)).toBe('paper-blocked');
    expect(refused.body.detail).toContain('Girokonto weicht am 31.10.2024 um 100,00 € ab.');

    await ok(api.patch(`/guardianships/${id}/statements/${wrong.id}`, { closingCents: eur(1102) }));
    for (const a of Object.values(accounts)) expect((await check(a)).state).toBe('match');
  });

  it('points at the withdrawal with two dates, and closes with 114,411.00 to the cent', async () => {
    const f = (await ok<FilingDetail[]>(api.get(`/guardianships/${id}/filings`))).find((x) => x.kind === 'account')!;
    const { checks } = await ok<FilingDetail>(api.get(`/guardianships/${id}/filings/${f.id}`));
    expect(checks.filter((c) => c.severity === 'blocker')).toEqual([]);
    const dates = checks.find((c) => c.key === 'transfer-dates')!;
    expect(dates.entryIds).toHaveLength(1);
    expect((await ok<{ bookedOn: string; transfer: { otherBookedOn: string } }>(api.get(`/guardianships/${id}/entries/${dates.entryIds![0]}`)))).toMatchObject({ bookedOn: '2024-07-01', transfer: { otherBookedOn: '2024-05-20' } });
    expect(problem(await api.post(`/guardianships/${id}/filings/${f.id}/finalise`, { confirmedChecks: [] }))).toBe('warnings-open');

    const done = await post<FilingDetail>(`/filings/${f.id}/finalise`, { confirmedChecks: checks.map((c) => c.key) });
    expect(done.figures!.totals).toMatchObject({ ...HANDBOOK_TOTALS, addedCents: 0, revaluedCents: 0, removedCents: 0 });
    const share = Object.fromEntries(done.figures!.accounts.map((a) => [a.label, a.share.closingCents]));
    expect(share).toEqual({ Barkasse: eur(25), Girokonto: eur(1102), 'Sparbuch B': eur(9323), 'Sparbuch C': eur(661) });

    const pages = pdfPages(await pdf(f.id, 'file'));
    for (const amount of ['113.975,00 €', '+ 4.009,00 €', '− 3.573,00 €', '114.411,00 €']) expect(pages[0]).toContain(amount);
    const all = pages.join(' ').replace(/\s+/g, ' ');
    expect(all).toContain('Kontrollrechnung: 113.975,00 + 4.009,00 − 3.573,00 = 114.411,00 €');
    expect(all).not.toContain('ENTWURF');
  });
});
