import { sql } from 'kysely';
import type { Db } from '../db.ts';

/** Tables whose rows belong to a guardianship (the audit log only names it), read from the schema so that a new table can never be forgotten in an erasure. */
export async function guardianshipTables(tx: Db) {
  const { rows } = await sql<{ t: string }>`
    select t.table_name as t
    from information_schema.tables t join information_schema.columns c using (table_schema, table_name)
    where t.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.column_name = 'guardianship_id' and t.table_name <> 'audit_event' order by 1`.execute(tx);
  return rows;
}

export const guardianshipIds = async (tx: Db, organizationId: string, personId: string) =>
  (await tx.selectFrom('guardianship').select('id').where('organization_id', '=', organizationId).where('person_id', '=', personId).execute()).map((g) => g.id);

/**
 * Deletes a person's guardianships with every row and file, and empties what the audit log says about them, rows deleted
 * earlier included. Called by anonymise(), the one function the erasure log repeats after a restore. The bytes go with
 * the next file sweep.
 */
export async function purgeGuardianships(tx: Db, organizationId: string, personId: string) {
  const gids = await guardianshipIds(tx, organizationId, personId);
  if (!gids.length) return;
  await sql`select set_config('ov.scrub', 'on', true)`.execute(tx);
  await tx.deleteFrom('guardianship').where('id', 'in', gids).execute();
  await tx.updateTable('audit_event').set({ diff: null }).where('organization_id', '=', organizationId).where('guardianship_id', 'in', gids).where('diff', 'is not', null).execute();
  await sql`select set_config('ov.scrub', 'off', true)`.execute(tx);
}

/** Why a person cannot be erased yet: a guardianship that runs, or ended without being closed, with a paper already finished. */
export async function guardianshipBlockers(tx: Db, organizationId: string, personId: string) {
  const open = await tx.selectFrom('guardianship as g').select('g.file_number').where('g.organization_id', '=', organizationId).where('g.person_id', '=', personId).where('g.status', 'in', ['active', 'ended'])
    .where((eb) => eb.exists(eb.selectFrom('filing as f').select('f.id').whereRef('f.guardianship_id', '=', 'g.id').where('f.status', '<>', 'draft'))).execute();
  return open.map((g) => `Betreuung ist nicht abgeschlossen${g.file_number ? ` (Aktenzeichen ${g.file_number})` : ''}.`);
}
