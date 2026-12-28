import type { Db } from '../db.ts';
import type { DeletionCheck } from '../../shared/betreuung/data.ts';
import { personBlockers } from '../gdpr/service.ts';
import { guardianshipBlockers } from './purge.ts';

/** Exports live 7 days, like the full export: the list and the download both refuse older ones, not only the sweep. */
export const EXPORT_DAYS = 7;
export const liveExports = (db: Db, guardianshipId: string) =>
  db.selectFrom('file').select(['id', 'name', 'sha256', 'size_bytes', 'created_at']).where('guardianship_id', '=', guardianshipId).where('purpose', '=', 'export').where('created_at', '>', new Date(Date.now() - EXPORT_DAYS * 86_400_000)).orderBy('created_at', 'desc');

/**
 * What a deletion takes away and what still stands against it (design.md §3.9). The deletion itself is anonymise() in
 * ../gdpr/service.ts: the one function the erasure log repeats after a restore. It takes every guardianship of the
 * person, so a second one stops it here.
 */
export async function deletionCheckOf(tx: Db, guardianshipId: string): Promise<DeletionCheck> {
  const g = await tx.selectFrom('guardianship as g').innerJoin('person as p', 'p.id', 'g.person_id').select(['g.organization_id', 'g.person_id', 'g.delete_after', 'p.first_name', 'p.last_name']).where('g.id', '=', guardianshipId).executeTakeFirstOrThrow();
  const blockers = [...(await personBlockers(tx, g.organization_id, g.person_id)), ...(await guardianshipBlockers(tx, g.organization_id, g.person_id))];
  const others = await tx.selectFrom('guardianship').select('id').where('person_id', '=', g.person_id).where('id', '<>', guardianshipId).execute();
  if (others.length) blockers.push('Für diese Person gibt es noch eine zweite Betreuung. Die Löschung würde beide entfernen.');
  const count = async (table: 'money_account' | 'ledger_entry' | 'receipt' | 'account_statement' | 'asset' | 'contact_note' | 'filing' | 'file') =>
    Number((await tx.selectFrom(table).select((eb) => eb.fn.countAll().as('n')).where('guardianship_id', '=', guardianshipId).executeTakeFirstOrThrow()).n);
  const last = await liveExports(tx, guardianshipId).executeTakeFirst();
  return {
    personName: [g.first_name, g.last_name].filter(Boolean).join(' '),
    blockers,
    counts: {
      accounts: await count('money_account'), entries: await count('ledger_entry'), receipts: await count('receipt'), statements: await count('account_statement'),
      assets: await count('asset'), contacts: await count('contact_note'), papers: await count('filing'), files: await count('file'),
    },
    lastExport: last ? { fileId: last.id, createdAt: last.created_at.toISOString(), expiresAt: new Date(last.created_at.getTime() + EXPORT_DAYS * 86_400_000).toISOString(), sizeBytes: last.size_bytes } : null,
    deleteAfter: g.delete_after,
  };
}
