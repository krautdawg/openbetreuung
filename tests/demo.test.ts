import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/server/config.ts';
import { DEMO_LOGIN, DEMO_STAFF_LOGIN } from '../src/server/demo/login.ts';
import { seedDemo, wipe } from '../src/server/demo/seed.ts';
import { migrate } from '../src/server/migrate.ts';
import { addDays, todayIn } from '../src/shared/dates.ts';
import { testDbUrl } from './global-setup.ts';
import { client, reset, setupOrganization, testApp } from './helpers.ts';

const ctx = await testApp();
afterAll(() => ctx.close());
beforeEach(() => reset(ctx.db));

describe('demo mode', () => {
  it('loads the demo organisation, refuses a second load without reset, and never touches real data', async () => {
    const { guardianships } = await seedDemo(ctx.db);
    expect((await ctx.db.selectFrom('organization').select('is_demo').executeTakeFirstOrThrow()).is_demo).toBe(true);
    expect((await ctx.db.selectFrom('task').select('id').execute()).length).toBeGreaterThan(0);
    await expect(seedDemo(ctx.db)).rejects.toThrow(/schon geladen/);
    await seedDemo(ctx.db, { reset: true });
    expect((await ctx.db.selectFrom('guardianship').select('id').execute()).map((g) => g.id)).not.toContain(guardianships[0]);
    // Both public accounts sign in after a reset: the guardian and a relative who helps.
    for (const [login, role] of [[DEMO_LOGIN, 'Betreuer:in'], [DEMO_STAFF_LOGIN, 'Mithilfe']] as const) {
      const me = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: login });
      expect(me.statusCode, me.body).toBe(200);
      expect(me.json().roles).toEqual([role]);
    }

    await reset(ctx.db);
    await setupOrganization(ctx.app);
    await expect(seedDemo(ctx.db, { reset: true })).rejects.toThrow(/echte Daten/);
  }, 120_000);

  // The first day of a month, the last day of a long one, and the last day of February: every date of the demo is relative.
  it.each([null, '2027-03-01T11:00:00Z', '2027-05-31T11:00:00Z', '2028-02-29T11:00:00Z'])('shows both ways through the year on %s: a difference with its reason, a waiting import, papers handed in', async (now) => {
    if (now) vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    try {
      // As the server does it on start: the locks of the demo are for visitors, not for its own seed.
      config.demoMode = true;
      const { guardianships: [helga, werner] } = await seedDemo(ctx.db);
      config.demoMode = false;
      const login = await ctx.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: DEMO_LOGIN });
      const api = client(ctx.app, { cookie: String(login.headers['set-cookie']).split(';')[0]! });
      const today = todayIn('Europe/Berlin');
      const monthEnd = addDays(`${today.slice(0, 8)}01`, -1);
      const at = `/guardianships/${helga}`;

      const check = async () => (await api.get(`${at}/balance-check?on=${monthEnd}`)).body.accounts as { state: string; differenceCents: number | null; causes: { key: string }[] }[];
      expect((await check()).map((a) => [a.state, a.differenceCents])).toEqual([['differs', -1250], ['match', 0], ['match', 0]]);
      expect((await check())[0]!.causes.map((c) => c.key)).toContain('pending_skipped');
      // Only the month with the pending row differs; the months before it match the bank.
      const months = async () => ((await api.get(`${at}/overview`)).body.months as { state: string; day: string }[]).filter((m) => m.day <= monthEnd).map((m) => m.state);
      expect((await months()).filter((state) => state === 'differs')).toHaveLength(1);
      const waiting = ((await api.get(`${at}/imports`)).body as { id: string; status: string }[]).filter((i) => i.status === 'preview');
      expect(waiting).toHaveLength(1);
      // Booking the waiting file is one of the two ways to solve it.
      expect((await api.post(`${at}/imports/${waiting[0]!.id}/commit`, {})).status).toBe(200);
      expect((await check())[0]).toMatchObject({ state: 'match', differenceCents: 0 });
      expect(await months()).not.toContain('differs');

      const papers = async (id: string) => ((await api.get(`/guardianships/${id}/filings`)).body as { kind: string; status: string }[]).map((f) => `${f.kind} ${f.status}`).sort();
      expect(await papers(helga!)).toEqual(['account submitted', 'annual_report submitted', 'inventory submitted']);
      expect(await papers(werner!)).toEqual(['annual_report submitted', 'inventory submitted', 'overview submitted']);
      expect((await api.get(`/guardianships/${werner}`)).body.exempt).toBe(true);
      expect((await api.get('/betreuung-settings')).body.agentsEnabled).toBe(true);
      const overdue = [...(await api.get(`${at}/duties`)).body, ...(await api.get(`/guardianships/${werner}/duties`)).body].filter((d) => d.dueOn < today && !d.doneOn && !d.notNeededReason);
      expect(overdue.map((d) => [d.ruleKey, d.occurrence])).toEqual([]);
    } finally {
      config.demoMode = false;
      vi.useRealTimers();
    }
  }, 60_000);

  it('locks account and upload routes in the public demo', async () => {
    const cookie = (await setupOrganization(ctx.app)).cookie;
    const admin = client(ctx.app, { cookie });
    config.demoMode = true;
    try {
      expect((await admin.post('/api-tokens', { name: 'x', roleId: '01a00000-0000-7000-8000-000000000000' })).status).toBe(403);
      expect((await admin.post('/users', { name: 'X', email: 'x@example.org', grants: [] })).status).toBe(403);
      // The demo password is public: nobody may change it for everyone else.
      expect((await admin.post('/auth/password', { currentPassword: 'x', newPassword: 'ein-ganz-neues-passwort' })).status).toBe(403);
      expect((await admin.get('/users')).status).toBe(200);
      // Every byte upload is locked, whatever its route (Codex review of #11).
      const raw = (url: string) => ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { cookie, 'content-type': 'application/octet-stream', 'x-file-name': 'a.pdf' }, payload: 'x' });
      expect((await raw('/files')).statusCode).toBe(403);
      // So is everything that would take a guardianship away from the next visitor.
      for (const what of ['export', 'delete', 'close', 'reopen']) expect((await admin.post(`/guardianships/01a00000-0000-7000-8000-000000000000/${what}`, {})).status, what).toBe(403);
      expect((await admin.patch('/betreuung-settings', { agentsEnabled: false })).status).toBe(403);
      // Percent-encoded paths route to the same handler and must hit the same lock.
      expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/%75sers', headers: { cookie }, payload: { name: 'X', email: 'x@example.org', grants: [] } })).statusCode).toBe(403);
      // Nobody but the demo seed may run setup on a demo instance.
      await reset(ctx.db);
      expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/setup', payload: { organizationName: 'Fremd', name: 'X Y', email: 'x@example.org', password: 'ein-langes-passwort' } })).statusCode).toBe(403);
    } finally {
      config.demoMode = false;
    }
  });

  it('tells the web app about the demo (both accounts, reset interval) only in demo mode', async () => {
    const off = (await ctx.app.inject({ url: '/api/v1/config' })).json();
    expect(off).toMatchObject({ demo: false, demoLogins: null, demoResetHours: null, language: 'de', languages: ['de', 'en'] });
    config.demoMode = true;
    try {
      const on = (await ctx.app.inject({ url: '/api/v1/config' })).json();
      expect(on.demo).toBe(true);
      expect(on.demoLogins.map((l: { role: string }) => l.role)).toEqual(['Betreuer:in', 'Mithilfe']);
      expect(on.demoResetHours).toBe(config.demoResetHours);
    } finally {
      config.demoMode = false;
    }
  });

  it('keeps the migration ledger when wiping', async () => {
    await wipe(ctx.db);
    await expect(migrate(testDbUrl, () => {})).resolves.not.toThrow();
  });

  it('validates the reset interval and keeps the last reset across restarts', async () => {
    const { demoResetHours } = await import('../src/server/config.ts');
    expect(demoResetHours(undefined)).toBe(24);
    expect(demoResetHours('0')).toBe(0);
    expect(() => demoResetHours('24h')).toThrow(/ganze Zahl/);
    expect(() => demoResetHours('1000')).toThrow();
    const { markDemoReset, resetDemoIfDue } = await import('../src/server/demo/reset.ts');
    await markDemoReset(ctx.db);
    expect(await resetDemoIfDue(ctx.db, 24)).toBe(false);
    expect(await resetDemoIfDue(ctx.db, 0)).toBe(false);
  });
});
