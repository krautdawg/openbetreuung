import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { addDays, todayIn } from '../../../src/shared/dates.ts';
import { client, reset, testApp } from '../../helpers.ts';
import { addGuardianship, agentTokens, betreuungOrg, setAgents } from '../fixtures.ts';

let ctx: Awaited<ReturnType<typeof testApp>>;
let o: Awaited<ReturnType<typeof betreuungOrg>>;
let url: string;
beforeAll(async () => { ctx = await testApp(); });
beforeEach(async () => {
  await reset(ctx.db);
  o = await betreuungOrg(ctx);
  url = `/guardianships/${(await addGuardianship(ctx.db, o.organizationId)).id}/contacts`;
});
afterAll(() => ctx.close());
const visit = { happenedOn: '2026-03-04', kind: 'visit', place: 'Haus Ulmenhof', minutes: 90, note: 'Fotos angesehen' };

it('keeps a contact, changes, filters and deletes it; the log holds no note', async () => {
  const c = await o.as('staff').post(url, visit);
  expect(c, JSON.stringify(c.body)).toMatchObject({ status: 201, body: { ...visit, status: 'confirmed', viaAgent: false } });
  await o.as('owner').post(url, { happenedOn: '2026-05-01', kind: 'phone' });
  expect((await o.as('reader').get(`${url}?from=2026-04-01`)).body).toHaveLength(1);
  expect((await o.as('reader').get(url)).body.map((x: { kind: string }) => x.kind)).toEqual(['phone', 'visit']);
  expect((await o.as('owner').patch(`${url}/${c.body.id}`, { note: 'Lange geredet' })).body.note).toBe('Lange geredet');
  expect((await ctx.app.inject({ method: 'PATCH', url: `/api/v1${url}/${c.body.id}`, headers: { cookie: o.cookies.owner, 'if-match': `"${c.body.version}"` }, payload: { minutes: 5 } })).statusCode).toBe(412);
  expect((await o.as('owner').post(url, { ...visit, happenedOn: addDays(todayIn('Europe/Berlin'), 1) })).status).toBe(400);
  expect((await o.as('reader').post(url, visit)).status).toBe(403);
  expect(JSON.stringify(await ctx.db.selectFrom('audit_event').select('diff').execute())).not.toMatch(/Fotos|Lange geredet/);
  expect((await o.as('owner').del(`${url}/${c.body.id}`)).status).toBe(204);
  expect((await o.as('owner').get(url)).body).toHaveLength(1);
});

it('an agent proposes, a person confirms; after that the agent cannot change it', async () => {
  await setAgents(ctx.db, o.organizationId, true);
  const agent = client(ctx.app, { token: (await agentTokens(o)).agent });
  const p = await agent.post(url, visit);
  expect(p, JSON.stringify(p.body)).toMatchObject({ status: 201, body: { status: 'proposed', viaAgent: true } });
  expect((await agent.patch(`${url}/${p.body.id}`, { minutes: 60 })).body).toMatchObject({ minutes: 60, status: 'proposed' });
  expect((await agent.post(`${url}/confirm`, { ids: [p.body.id] })).status).toBe(403);
  expect((await o.as('owner').get(`${url}?status=confirmed`)).body).toEqual([]);
  expect((await o.as('owner').get(`${url}?status=proposed`)).body).toHaveLength(1);
  expect((await o.as('owner').post(`${url}/confirm`, { ids: [p.body.id] })).body).toEqual({ confirmed: 1 });
  expect((await o.as('owner').post(`${url}/confirm`, { ids: [p.body.id] })).body).toEqual({ confirmed: 0 });
  expect((await agent.patch(`${url}/${p.body.id}`, { minutes: 5 })).status).toBe(403);
  expect((await agent.del(`${url}/${p.body.id}`)).status).toBe(403);
});
