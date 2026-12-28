import { afterAll, beforeEach } from 'vitest';
import { reset, testApp } from '../../helpers.ts';
import { betreuungOrg } from '../fixtures.ts';

/** One organisation per test; `api()` speaks for the Betreuer:in with paths below the guardianship. */
export async function ledgerSuite() {
  const ctx = await testApp();
  afterAll(() => ctx.close());
  const s = { ctx, db: ctx.db, o: undefined as unknown as Awaited<ReturnType<typeof betreuungOrg>>, api: (g: { id: string }, who: 'owner' | 'staff' | 'reader' = 'owner') => scoped(s.o.as(who), g.id) };
  beforeEach(async () => {
    await reset(ctx.db);
    s.o = await betreuungOrg(ctx);
  });
  return s;
}

type Client = ReturnType<Awaited<ReturnType<typeof betreuungOrg>>['as']>;
export const scoped = (c: Client, id: string) => ({
  get: (path: string) => c.get(`/guardianships/${id}${path}`),
  post: (path: string, body?: unknown) => c.post(`/guardianships/${id}${path}`, body),
  patch: (path: string, body?: unknown) => c.patch(`/guardianships/${id}${path}`, body),
  del: (path: string) => c.del(`/guardianships/${id}${path}`),
});
/** `409 cash-below-zero`: status and code of a refusal in one word. */
export const refusal = (r: { status: number; body: { type?: string } }) => `${r.status} ${String(r.body?.type).split('/').at(-1)}`;
