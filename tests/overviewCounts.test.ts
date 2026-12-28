import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { addAccount, addEntry, addGuardianship, addReceipt, addTransfer, draftPaper, filePaper, YEAR_1, YEAR_2 } from './betreuung/fixtures.ts';
import { client, reset, setupOrganization, testApp, userWithRole } from './helpers.ts';

const ctx = await testApp();
afterAll(() => ctx.close());
beforeEach(() => reset(ctx.db));

describe('GET /overview/counts', () => {
  it('counts waiting work, set-up gaps and only this organisation', async () => {
    const { cookie } = await setupOrganization(ctx.app);
    const admin = client(ctx.app, { cookie });
    let c = (await admin.get('/overview/counts')).body;
    expect(c).toEqual({ persons: 0, myTasks: 0, openTasks: 0, dueSoon: null, openEntries: null, proposals: null, openPapers: null, setup: { mfa: true, orgDetails: false, persons: false, users: false } });

    await admin.patch('/organization', { street: 'Lindenweg 1', postalCode: '14542', city: 'Werder', email: 'info@example.org' });
    await admin.post('/persons', { lastName: 'Hoffmann', firstName: 'Clara' });
    const gone = (await admin.post('/persons', { lastName: 'Archiv' })).body;
    await admin.post(`/persons/${gone.id}/archive`, {});
    await admin.post('/tasks', { title: 'Schlüssel abholen', assigneeUserId: (await admin.get('/auth/me')).body.id });
    await admin.post('/tasks', { title: 'Offen für alle' });

    // Another organisation's rows must not count here.
    const other = await sql<{ id: string }>`insert into organization (name) values ('Andere Organisation') returning id`.execute(ctx.db);
    await sql`insert into person (organization_id, last_name) values (${other.rows[0]!.id}, 'Fremd')`.execute(ctx.db);

    c = (await admin.get('/overview/counts')).body;
    expect(c).toMatchObject({ persons: 1, myTasks: 1, openTasks: 2 });
    expect(c.setup).toEqual({ mfa: true, orgDetails: true, persons: true, users: false });
  });

  it('gives a user without settings or person rights null for those counts', async () => {
    const { cookie } = await setupOrganization(ctx.app);
    const admin = client(ctx.app, { cookie });
    await admin.post('/roles', { name: 'Nur Aufgaben', permissions: { persons: 'none' } });
    const helper = client(ctx.app, { cookie: await userWithRole(ctx.app, cookie, 'Nur Aufgaben', 'helfer@example.org') });
    const r = await helper.get('/overview/counts');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ persons: null, myTasks: 0, setup: { mfa: false, persons: null, users: null } });
  });

  it('counts the open work of one guardianship, by module right and only in open periods', async () => {
    const { cookie } = await setupOrganization(ctx.app);
    const admin = client(ctx.app, { cookie });
    const org = (await ctx.db.selectFrom('organization').select('id').executeTakeFirstOrThrow()).id;
    const g = await addGuardianship(ctx.db, org);
    const giro = await addAccount(ctx.db, g, 'current', 'Girokonto', 100_000);
    const cash = await addAccount(ctx.db, g, 'cash', 'Barkasse', 0);
    // Year 1 is filed with a booking that never got a receipt: nobody can settle that any more.
    await addEntry(ctx.db, g, giro, '2026-01-05', -1_000, 'Alt, ohne Beleg');
    await filePaper(ctx.db, g, 'account', YEAR_1, '2026-11-20');
    // Year 2: no receipt; receipt but no word on what it was for; settled; a transfer needs neither; a proposal counts apart.
    await addEntry(ctx.db, g, giro, '2026-11-03', -2_000, 'Apotheke');
    await addReceipt(ctx.db, g, 'Quittung', [await addEntry(ctx.db, g, giro, '2026-11-04', -3_000, '', { purpose: null }), await addEntry(ctx.db, g, giro, '2026-11-05', -4_000, 'Schuhe')]);
    await addTransfer(ctx.db, g, await addEntry(ctx.db, g, giro, '2026-11-06', -5_000, 'Bargeld'), await addEntry(ctx.db, g, cash, '2026-11-06', 5_000, 'Bargeld'));
    await addEntry(ctx.db, g, giro, '2026-11-07', -500, 'Vorschlag', { status: 'proposed' });
    await ctx.db.insertInto('contact_note').values({ organization_id: org, guardianship_id: g.id, happened_on: '2026-11-08', kind: 'visit', status: 'proposed' }).execute();
    await draftPaper(ctx.db, g, 'annual_report', YEAR_2);

    // The one deadline that waits is the inventory of the first day, which was never handed in.
    const url = `/overview/counts?guardianshipId=${g.id}`;

    expect((await admin.get(url)).body).toMatchObject({ dueSoon: 1, openEntries: 2, proposals: 2, openPapers: 1 });

    await admin.post('/roles', { name: 'Nur Kontakte', permissions: { guardianships: 'read' } });
    const helper = client(ctx.app, { cookie: await userWithRole(ctx.app, cookie, 'Nur Kontakte', 'kontakte@example.org') });
    expect((await helper.get(url)).body).toMatchObject({ dueSoon: 1, openEntries: null, proposals: 1, openPapers: null });
    expect((await admin.get('/overview/counts?guardianshipId=00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });
});
