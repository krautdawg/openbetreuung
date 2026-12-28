import { sql } from 'kysely';
import type { Db } from '../../db.ts';

/** Hourly housekeeping: previews older than 24 hours lose their rows. Returns their number. The stored file stays, so the preview can be read again. */
export async function dropOldPreviews(db: Db): Promise<number> {
  return db.transaction().execute(async (tx) => {
    // Also in a guardianship that was closed meanwhile: nothing legal changes, only a copy of the file goes.
    await sql`select set_config('ov.scrub', 'on', true)`.execute(tx);
    const { numUpdatedRows } = await tx.updateTable('import_run').set({ rows: null }).where('status', '=', 'preview').where('rows', 'is not', null).where('created_at', '<', new Date(Date.now() - 24 * 3_600_000)).executeTakeFirstOrThrow();
    await sql`select set_config('ov.scrub', 'off', true)`.execute(tx);
    return Number(numUpdatedRows);
  });
}
