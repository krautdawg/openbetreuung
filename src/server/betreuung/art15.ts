import { sql } from 'kysely';
import type { Db } from '../db.ts';

/** Tables of a guardianship in the Art. 15 export, with their German heading. A test compares the list with the schema. */
export const ART15_CASE = [
  { table: 'money_account', heading: 'Konten' },
  { table: 'ledger_entry', heading: 'Buchungen' },
  { table: 'transfer', heading: 'Umbuchungen' },
  { table: 'account_statement', heading: 'Kontoauszüge und Bestände' },
  { table: 'import_run', heading: 'Bankdateien' },
  { table: 'receipt', heading: 'Belege' },
  { table: 'entry_receipt', heading: 'Belege je Buchung' },
  { table: 'asset', heading: 'Vermögen und Schulden' },
  { table: 'asset_value', heading: 'Vermögenswerte' },
  { table: 'regular_item', heading: 'Regelmäßige Einnahmen und Ausgaben' },
  { table: 'contact_note', heading: 'Kontakte' },
  { table: 'reporting_period', heading: 'Stichtage' },
  { table: 'filing', heading: 'Papiere für das Gericht' },
  { table: 'duty_mark', heading: 'Fristen' },
  { table: 'duty_reminder', heading: 'Verschickte Erinnerungen' },
] as const;

/** Who works in the app and to whom it belongs is not data about the person. The ids stay: they connect the lists. */
const LEFT_OUT = new Set(['organization_id', 'person_id', 'created_by', 'confirmed_by', 'finalised_by', 'user_id']);
const rowsOut = (rows: Record<string, unknown>[]) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !LEFT_OUT.has(k))));

/** One section per table. Column names stay as stored: daten.json is the machine-readable copy, amounts are in cents. */
export async function caseSections(db: Db, gids: string[]): Promise<[string, Record<string, unknown>[]][]> {
  if (!gids.length) return [];
  const of = async (table: string, column: string) => rowsOut((await sql<Record<string, unknown>>`select * from ${sql.table(table)} where ${sql.ref(column)} = any(${gids}::uuid[]) order by created_at`.execute(db)).rows);
  const out: [string, Record<string, unknown>[]][] = [['Betreuungen', await of('guardianship', 'id')]];
  for (const { table, heading } of ART15_CASE) out.push([heading, table === 'duty_reminder' ? rowsOut((await sql<Record<string, unknown>>`select * from duty_reminder where guardianship_id = any(${gids}::uuid[]) order by sent_at`.execute(db)).rows) : await of(table, 'guardianship_id')]);
  return out;
}
