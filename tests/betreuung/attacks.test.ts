import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../../src/server/config.ts';
import { AGENT_WRITES, PRODUCT_TAGS } from '../../src/server/policy.ts';
import { names } from '../agents/helpers.ts';
import { client, enrollTotp, reset, testApp, userWithRole } from '../helpers.ts';
import { addEntry, addReceipt, agentTokens, betreuungOrg, draftPaper, setAgents, workedYear, YEAR_1 } from './fixtures.ts';

/**
 * Attack suite of the guardianship routes: every route of the OpenAPI document with a valid request, as another
 * organisation, as a role without the right, as a reader, and as an agent with the switch off and on. A new route that
 * takes a body needs a line in BODIES, or the first test fails.
 */
config.rateLimitPerMinute = 1_000_000;
const ctx = await testApp();
afterAll(() => ctx.close());

const ID = '00000000-0000-4000-8000-000000000001';
const DAY = '2026-11-20';
/** A valid body per operation; operations without a line get `{}`. */
const BODIES: Record<string, unknown> = {
  postGuardianships: { person: { firstName: 'Ada', lastName: 'Angriff' } },
  patchGuardianshipsId: { land: 'NI' },
  postGuardianshipsIdEnd: { reason: 'death', endOn: DAY },
  postGuardianshipsIdReopen: { reason: 'Angriff' },
  putGuardianshipsIdDutiesRuleKeyOccurrence: { courtDueOn: DAY, courtLetterOn: null, note: null, doneOn: null, notNeededReason: null },
  postGuardianshipsIdDuties: { title: 'Angriff', dueOn: DAY },
  patchBetreuungSettings: { agentsEnabled: true },
  postGuardianshipsIdContacts: { happenedOn: DAY, kind: 'visit' },
  patchGuardianshipsIdContactsContactId: { note: 'Angriff' },
  postGuardianshipsIdContactsConfirm: { ids: [ID] },
  postGuardianshipsIdAccounts: { kind: 'cash', label: 'Angriff', openingCents: 0 },
  patchGuardianshipsIdAccountsAccountId: { label: 'Angriff' },
  postGuardianshipsIdEntries: { accountId: ID, bookedOn: DAY, amountCents: -100 },
  patchGuardianshipsIdEntriesEntryId: { explanation: 'Angriff' },
  postGuardianshipsIdEntriesConfirm: { ids: [ID] },
  postGuardianshipsIdEntriesEntryIdVoid: { reason: 'Angriff' },
  postGuardianshipsIdEntriesEntryIdCorrect: { bookedOn: DAY, amountCents: -100, reason: 'Angriff' },
  postGuardianshipsIdTransfers: { outEntryId: ID, inEntryId: ID },
  postGuardianshipsIdPeriods: { endsOn: DAY },
  patchGuardianshipsIdPeriodsPeriodId: { endsOn: DAY },
  postGuardianshipsIdImportsImportIdMapping: { columns: { bookedOn: 0, amount: 1 }, dateFormat: 'dd.mm.yyyy', decimal: ',' },
  postGuardianshipsIdDelete: { confirmName: 'Helga Brinkmann' },
  patchGuardianshipsIdReceiptsReceiptId: { label: 'Angriff' },
  putGuardianshipsIdEntriesEntryIdReceipts: { receiptIds: [ID] },
  postGuardianshipsIdStatements: { accountId: ID, on: DAY, closingCents: 0 },
  patchGuardianshipsIdStatementsStatementId: { closingCents: 0 },
  postGuardianshipsIdAssets: { kind: 'other', label: 'Angriff', value: { valuedOn: DAY, valueCents: 1, basis: 'estimate' } },
  patchGuardianshipsIdAssetsAssetId: { label: 'Angriff' },
  postGuardianshipsIdAssetsAssetIdValues: { valuedOn: DAY, valueCents: 1, basis: 'estimate' },
  postGuardianshipsIdRegularItems: { direction: 'income', category: 'pension', label: 'Angriff', amountCents: 1, intervalMonths: 1, validFrom: DAY },
  patchGuardianshipsIdRegularItemsItemId: { label: 'Angriff' },
  postGuardianshipsIdFilings: { kind: 'annual_report' },
  patchGuardianshipsIdFilingsFilingId: { content: {} },
  postGuardianshipsIdFilingsFilingIdSubmit: { submittedOn: DAY, via: 'post' },
  postGuardianshipsIdFilingsFilingIdCorrect: { reason: 'Angriff' },
};
const QUERY: Record<string, string> = { getGuardianshipsIdSelfWithdrawalsPdf: `?from=${DAY}&to=${DAY}`, postGuardianshipsIdAccountsAccountIdStatements: `?coversFrom=${DAY}&coversTo=${DAY}&closingCents=0` };

interface Route { op: string; method: string; path: string; raw: boolean }
let routes: Route[];
let paths: Record<string, string>;
let o: Awaited<ReturnType<typeof betreuungOrg>>;
let tokens: { agent: string; apiKey: string };

beforeAll(async () => {
  await reset(ctx.db);
  o = await betreuungOrg(ctx);
  const w = await workedYear(ctx.db, o.organizationId);
  paths = { id: w.g.id, accountId: w.accounts.current, entryId: await addEntry(ctx.db, w.g, w.accounts.current, YEAR_1.to, -100, 'Vorschlag', { status: 'proposed', via_agent: true }), receiptId: (await addReceipt(ctx.db, w.g, 'Quittung')).id, filingId: await draftPaper(ctx.db, w.g, 'account', YEAR_1), ruleKey: 'review', occurrence: 'once' };
  tokens = await agentTokens(o);
  const doc = ctx.app.swagger() as unknown as { paths: Record<string, Record<string, { operationId: string; tags?: string[]; requestBody?: { content?: Record<string, unknown> }; consumes?: string[] }>> };
  routes = Object.entries(doc.paths).flatMap(([path, ops]) => Object.entries(ops).filter(([, op]) => PRODUCT_TAGS.some((t) => op.tags?.includes(t))).map(([method, op]) => ({ op: op.operationId, method: method.toUpperCase(), path, raw: /\/(imports|receipts|statements|proof)$/.test(path) && method === 'post' && !BODIES[op.operationId] })));
});

async function hit(r: Route, auth: Record<string, string>) {
  const url = r.path.replace(/\{(\w+)\}/g, (_, p: string) => paths[p] ?? ID) + (QUERY[r.op] ?? '');
  const reads = r.method === 'GET';
  const res = await ctx.app.inject({
    method: r.method as 'POST',
    url,
    headers: { ...auth, 'if-match': '*', ...(r.method === 'POST' ? { 'idempotency-key': crypto.randomUUID() } : {}), ...(r.raw ? { 'content-type': 'application/octet-stream', 'x-file-name': 'angriff.pdf' } : {}) },
    ...(reads ? {} : { payload: r.raw ? Buffer.from('%PDF-1.4 angriff') : ((BODIES[r.op] ?? {}) as object) }),
  });
  return { status: res.statusCode, type: res.statusCode >= 400 ? String(res.json().type).split('/').at(-1)! : '', body: res.body };
}
/** `operation → status type` for every route whose answer is not the expected one. */
async function unexpected(auth: Record<string, string> | (() => Promise<Record<string, string>>), ok: (r: Route, a: Awaited<ReturnType<typeof hit>>) => boolean, only: (r: Route) => boolean = () => true) {
  const out: string[] = [];
  for (const r of routes.filter(only)) {
    const a = await hit(r, typeof auth === 'function' ? await auth() : auth);
    if (!ok(r, a)) out.push(`${r.op} → ${a.status} ${a.type}`);
  }
  return out;
}
const inCase = (r: Route) => r.path.includes('{id}');
const writes = (r: Route) => r.method !== 'GET';

describe('attacks on a guardianship', () => {
  it('knows every route: about ninety operations, none left as a stub', async () => {
    expect(await unexpected({ cookie: o.cookies.owner }, (_, a) => a.status !== 501, (r) => !writes(r))).toEqual([]);
    expect(routes.length).toBeGreaterThan(80);
    expect(AGENT_WRITES.filter((op) => !routes.some((r) => r.op === op))).toEqual([]);
    expect([...Object.keys(BODIES), ...Object.keys(QUERY)].filter((op) => !routes.some((r) => r.op === op))).toEqual([]);
  });

  it('another organisation finds nothing, whatever its rights', async () => {
    const { createOrganization } = await import('../../src/server/routes/auth.ts');
    const { hashPassword } = await import('../../src/server/auth/password.ts');
    const passwordHash = await hashPassword('ein-sehr-langes-passwort');
    await ctx.db.transaction().execute((tx) => createOrganization(tx, { name: 'Andere Organisation', isDemo: false, hostname: null, admin: { email: 'fremd@example.org', name: 'Fremde Betreuerin', passwordHash } }));
    const login = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'fremd@example.org', password: 'ein-sehr-langes-passwort' } });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    await enrollTotp(ctx.app, cookie);
    // 404 on each: a 400 would mean the request never reached the check, so BODIES needs a line.
    expect(await unexpected({ cookie }, (_, a) => a.status === 404, inCase)).toEqual([]);
    expect((await client(ctx.app, { cookie }).get('/guardianships')).body).toEqual([]);
    expect((await client(ctx.app, { cookie }).get(`/overview/counts?guardianshipId=${paths.id}`)).status).toBe(404);
  });

  it('a role without these modules reaches no route, a reader changes nothing', async () => {
    await o.as('owner').post('/roles', { name: 'Ablage', permissions: { persons: 'write', documents: 'write' } });
    const cookie = await userWithRole(ctx.app, o.cookies.owner, 'Ablage', 'ablage@example.org');
    expect(await unexpected({ cookie }, (_, a) => a.status === 403)).toEqual([]);
    expect(await unexpected({ cookie: o.cookies.reader }, (_, a) => a.status === 403, writes)).toEqual([]);
  });

  it('only the role Betreuer:in deletes a guardianship', async () => {
    const r = routes.find((x) => x.op === 'postGuardianshipsIdDelete')!;
    expect((await hit(r, { cookie: o.cookies.staff })).status).toBe(403);
  });
});

describe('agents and API keys', () => {
  const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
  let calls = 0;
  /** A personal token takes a limited number of calls a minute, and that stays so here: a fresh one every 40 calls. */
  const agent = async () => {
    if (++calls % 40 === 0) tokens = await agentTokens(o);
    return bearer(tokens.agent);
  };
  const both = () => [agent, async () => bearer(tokens.apiKey)];

  it('switched off: every route of the product and the person behind it are closed', async () => {
    await setAgents(ctx.db, o.organizationId, false);
    for (const auth of both()) {
      expect(await unexpected(auth, (_, a) => a.type === 'agents-disabled')).toEqual([]);
      for (const url of ['/persons', '/audit-events', `/overview/counts?guardianshipId=${paths.id}`]) expect((await ctx.app.inject({ url: `/api/v1${url}`, headers: await auth() })).json().type, url).toMatch(/agents-disabled$/);
      expect((await ctx.app.inject({ method: 'PATCH', url: '/api/v1/organization', headers: { ...(await auth()), 'if-match': '*' }, payload: {} })).json().type).toMatch(/agents-disabled$/);
    }
  });

  it('switched on: reads and the seven proposals pass, everything else needs the person', async () => {
    await setAgents(ctx.db, o.organizationId, true);
    for (const auth of both()) {
      expect(await unexpected(auth, (_, a) => a.type === 'person-required', (r) => writes(r) && !AGENT_WRITES.includes(r.op))).toEqual([]);
      // Fetching a finished export is a read that still needs the person.
      expect(await unexpected(auth, (r, a) => (a.status === 403) === (r.op === 'getGuardianshipsIdExportFileId'), (r) => !writes(r) || AGENT_WRITES.includes(r.op))).toEqual([]);
      expect((await ctx.app.inject({ method: 'PATCH', url: '/api/v1/organization', headers: { ...(await auth()), 'if-match': '*' }, payload: {} })).json().type).toMatch(/person-required$/);
      expect((await ctx.app.inject({ url: '/api/v1/organization', headers: await auth() })).statusCode).toBe(200);
    }
  });

  it('an agent is offered no tool it could not use', async () => {
    tokens = await agentTokens(o);
    const tools = await names(ctx.app, tokens.agent);
    const product = tools.filter((t) => routes.some((r) => r.op === t));
    expect(product.filter((t) => writes(routes.find((r) => r.op === t)!)).sort()).toEqual([...AGENT_WRITES].sort());
    expect(product).toContain('getGuardianshipsIdOverview');
    // Beyond the product routes too: nothing that hands out everything about a person, or erases it.
    expect(tools.filter((t) => /Export|Anonymise|Content$/.test(t))).toEqual([]);
    expect(product.filter((t) => /Pdf|File$|Xlsx|Ics|Pack|Export/.test(t))).toEqual([]);
  });
});
