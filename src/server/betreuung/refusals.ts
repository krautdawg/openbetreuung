import type { Db } from '../db.ts';
import { FILING_LABEL } from '../../shared/betreuung/labels.ts';
import { MONEY_FILINGS } from '../../shared/betreuung/common.ts';
import { Problem } from '../http/problem.ts';

/**
 * Refusals of the triggers in migrations 1001 to 1003 as problem documents. The error handler calls `refusalOf` for every
 * named constraint; a lane throws the same problem itself where it can name the exact paper (lock.ts, requireOpenDay).
 */
export interface LockedPaper { id: string; kind: keyof (typeof FILING_LABEL)['de']; covers_to: string }

const germanDay = (d: string) => d.split('-').reverse().join('.');
/** What the web app needs to offer "Korrektur beginnen" at the right paper. */
const paperExtra = (p: LockedPaper) => ({ filingId: p.id, filingKind: p.kind, coversTo: p.covers_to });

export const guardianshipClosed = () => new Problem(409, 'guardianship-closed', 'Diese Betreuung ist abgeschlossen.', 'Sie lässt sich nur noch lesen. Zum Ändern musst Du sie wieder öffnen.');

export function periodLocked(p: LockedPaper | undefined) {
  if (!p) return new Problem(409, 'period-locked', 'Dieser Zeitraum ist abgeschlossen.', 'Beginne eine Korrektur des Papiers, wenn etwas daran falsch ist.');
  return new Problem(409, 'period-locked', 'Dieser Zeitraum ist abgeschlossen.', `Er steht in diesem Papier: ${FILING_LABEL.de[p.kind]} bis ${germanDay(p.covers_to)}. Beginne eine Korrektur, wenn etwas daran falsch ist.`, paperExtra(p));
}

export function openingLocked(p: LockedPaper | undefined) {
  if (!p) return new Problem(409, 'opening-locked', 'Der Anfangsbestand ist abgeschlossen.', 'Beginne eine Korrektur des Papiers, wenn etwas daran falsch ist.');
  return new Problem(409, 'opening-locked', 'Der Anfangsbestand ist abgeschlossen.', `Er steht in diesem Papier: ${FILING_LABEL.de[p.kind]} zum ${germanDay(p.covers_to)}. Beginne eine Korrektur, wenn etwas daran falsch ist.`, paperExtra(p));
}

const filings = (db: Db, gid: string) => db.selectFrom('filing').select(['id', 'kind', 'covers_to']).where('guardianship_id', '=', gid);

/** The problem for a named constraint, or null when it is none of ours. `gid` comes from the route; without it no paper is named. */
export async function refusalOf(db: Db, constraint: string | undefined, gid: string | undefined): Promise<Problem | null> {
  switch (constraint) {
    case 'period_locked':
      return periodLocked(gid ? await filings(db, gid).where('kind', 'in', MONEY_FILINGS).where('status', '<>', 'draft').orderBy('covers_to', 'desc').orderBy('version', 'desc').executeTakeFirst() : undefined);
    case 'opening_locked':
      // The inventory carries the opening; without one the first money paper does.
      return openingLocked(gid
        ? (await filings(db, gid).where('kind', '=', 'inventory').where('status', '<>', 'draft').orderBy('covers_to').orderBy('version', 'desc').executeTakeFirst()) ??
          (await filings(db, gid).where('kind', 'in', MONEY_FILINGS).where('status', '<>', 'draft').orderBy('covers_to').orderBy('version', 'desc').executeTakeFirst())
        : undefined);
    case 'correction_open': {
      const p = gid ? await filings(db, gid).where('kind', 'in', MONEY_FILINGS).where('status', '=', 'draft').where('version', '>', 1).orderBy('covers_to').executeTakeFirst() : undefined;
      if (!p) return new Problem(409, 'correction-open', 'Es ist noch eine Korrektur offen.', 'Schließe sie zuerst ab.');
      return new Problem(409, 'correction-open', 'Es ist noch eine Korrektur offen.', `Schließe sie zuerst ab: ${FILING_LABEL.de[p.kind]} bis ${germanDay(p.covers_to)}.`, paperExtra(p));
    }
    case 'later_paper':
      return new Problem(409, 'later-paper', 'Ein späteres Papier baut auf diesem auf.', 'Öffne zuerst das spätere Papier wieder.');
    case 'filing_fixed':
      return new Problem(409, 'paper-fixed', 'Dieses Papier ist abgeschlossen und bleibt, wie es ist.', 'Eine Korrektur legt eine neue Fassung an.');
    case 'entry_fixed':
    case 'entry_confirmed':
    case 'entry_status':
      return new Problem(409, 'entry-fixed', 'Diese Buchung bleibt, wie sie ist.', 'Eine eigene Buchung kannst Du mit Begründung stornieren oder korrigieren. Bei einer Bankzeile kannst Du Erklärung, Kategorie und Beleg ergänzen.');
    case 'entry_outside_account':
      return new Problem(409, 'entry-outside-account', 'Für dieses Konto werden an diesem Tag keine Buchungen geführt.', 'Lass die Buchungen früher beginnen oder prüfe, ob das Konto schon geschlossen ist.');
    case 'account_before_books':
      return new Problem(409, 'account-before-books', 'Das Konto beginnt vor dem ersten Tag, den Du hier führst.', 'Wähle einen späteren Tag oder ändere den Beginn in den Angaben zur Betreuung.');
    case 'transfer_halves':
    case 'transfer_fixed':
      return new Problem(409, 'transfer-mismatch', 'Diese beiden Buchungen sind keine Umbuchung.', 'Eine Umbuchung besteht aus einer Ausgabe und einer gleich hohen Einnahme auf zwei verschiedenen eigenen Konten.');
    case 'guardianship_closed':
      return guardianshipClosed();
    case 'guardianship_delete':
      return new Problem(409, 'use-deletion', 'Eine Betreuung wird nur über „Betreuung löschen“ entfernt.');
    default:
      return null;
  }
}
