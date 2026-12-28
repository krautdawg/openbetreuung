import type { Selectable } from 'kysely';
import type { Db, GuardianshipTable } from '../db.ts';
import { notFound } from '../http/problem.ts';
import { requirePermission, type Actor, type Module } from '../policy.ts';
import { guardianshipClosed } from './refusals.ts';

export type Guardianship = Selectable<GuardianshipTable>;

/**
 * The first line of every route under /guardianships/:id: module right, tenant (404 for foreign ids) and, for a write,
 * "not closed". `lock` takes the row `for update`: finalising, ending, closing and deleting need it, because the lock
 * triggers of migration 1001 read the same row `for share` and wait. The agent switch and the allowlist run before any
 * route (agentGate.ts).
 */
export async function openGuardianship(tx: Db, actor: Actor, id: string, module: Module, need: 'read' | 'write', opts: { lock?: boolean; closedOk?: boolean } = {}): Promise<Guardianship> {
  requirePermission(actor, module, need);
  const g = await tx
    .selectFrom('guardianship')
    .selectAll()
    .where('id', '=', id)
    .where('organization_id', '=', actor.organizationId)
    .$if(!!opts.lock, (q) => q.forUpdate())
    .executeTakeFirst();
  if (!g) throw notFound('Betreuung');
  if (need === 'write' && g.status === 'closed' && !opts.closedOk) throw guardianshipClosed();
  return g;
}
