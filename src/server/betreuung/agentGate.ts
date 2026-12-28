import type { FastifyRequest } from 'fastify';
import type { Db } from '../db.ts';
import { Problem } from '../http/problem.ts';
import { AGENT_WRITES, PRODUCT_TAGS, requirePerson, type Actor } from '../policy.ts';

/** An agent's personal token or an organisation's API key: not the person at the keyboard. */
export const isAgent = (actor: Actor) => actor.kind === 'token' || actor.via === 'token';

export const agentsEnabled = async (db: Db, organizationId: string) =>
  !!(await db.selectFrom('betreuung_settings').select('organization_id').where('organization_id', '=', organizationId).where('agents_enabled_at', 'is not', null).executeTakeFirst());

/** Routes that never touch a guardianship: sign-in, tokens, health; the organisation's own data only to read. */
const NEUTRAL = /^\/api\/v1\/(auth|public|language|health|config|setup|personal-tokens|oauth|operator|unsubscribe|openapi\.json)(\/|$)/;

/**
 * Runs before every API route (app.ts), so no route can forget it: agents and API keys reach the product only while the
 * switch is on, and write only what AGENT_WRITES lists. The chassis routes hold the same person, the audit values and the
 * full export; they follow the same rule as soon as the organisation has a guardianship.
 */
export async function guardAgents(db: Db, req: FastifyRequest) {
  const actor = req.actor;
  const url = req.routeOptions.url;
  const reads = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (!actor || !url || !isAgent(actor) || NEUTRAL.test(url) || (reads && url === '/api/v1/organization')) return;
  const schema = req.routeOptions.schema as { tags?: string[]; operationId?: string } | undefined;
  const product = PRODUCT_TAGS.some((t) => schema?.tags?.includes(t));
  if (!product && !(await db.selectFrom('guardianship').select('id').where('organization_id', '=', actor.organizationId).limit(1).executeTakeFirst())) return;
  if (!(await agentsEnabled(db, actor.organizationId))) {
    throw new Problem(403, 'agents-disabled', 'Der Zugriff für Agenten ist ausgeschaltet.', 'Eine Betreuer:in kann ihn in den Einstellungen einschalten.');
  }
  if (!reads && !(product && AGENT_WRITES.includes(schema?.operationId ?? ''))) requirePerson(actor);
}
