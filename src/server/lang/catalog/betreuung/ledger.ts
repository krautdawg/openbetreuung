import { laneTexts } from './lane.ts';

/**
 * Server texts of lane L2: accounts, bookings, cut-offs. `de` and `en` hold the same keys, all starting with `ledger.` (mails, files, job
 * results; read with msg()). `problems` pairs every German title, detail and field message of the lane's routes with its English.
 */
export const ledgerTexts = laneTexts({
  de: {},
  en: {},
  problems: [
    ['Bitte einen Namen für das Konto angeben.', 'Please give the account a name.'],
    ['Diese IBAN ist nicht vollständig.', 'This IBAN is not complete.'],
    ['Bitte einen Betrag angeben.', 'Please enter an amount.'],
    ['Bitte kurz begründen.', 'Please give a short reason.'],
    ['Konto', 'Account'],
    ['Buchung', 'Booking'],
    ['Umbuchung', 'Transfer'],
    ['Zeitraum', 'Period'],
    // Accounts
    ['Eine Barkasse hat keine IBAN.', 'A cash box has no IBAN.'],
    ['In einer Barkasse kann nicht weniger als nichts sein.', 'A cash box cannot hold less than nothing.'],
    ['Für das Barbetragskonto der Einrichtung werden nur Bestände geführt.', 'For the pocket money account at the care home only balances are kept.'],
    ['Ein Konto, das die Person allein verwaltet, wird genannt, aber ohne Buchungen geführt.', 'An account the person manages alone is listed, but kept without bookings.'],
    ['Buchungen können erst beginnen, wenn das Konto hier geführt wird.', 'Bookings can start only once the account is kept here.'],
    ['Das Konto kann nicht enden, bevor es hier beginnt.', 'The account cannot end before it starts here.'],
    ['Der Anteil kann nicht größer sein als das Ganze.', 'The share cannot be larger than the whole.'],
    ['Ein offenes Konto mit dieser IBAN gibt es schon.', 'There is already an open account with this IBAN.'],
    ['Schließe zuerst das alte Konto, wenn ein neues an seine Stelle tritt.', 'Close the old account first if a new one takes its place.'],
    ['Es fehlt noch der Tag, ab dem Du hier Buch führst.', 'The first day of your books is still missing.'],
    ['Trag ihn zuerst in den Angaben zur Betreuung ein.', 'Enter it first in the details of the guardianship.'],
    ['Zu diesem Konto gibt es schon Buchungen oder Kontoauszüge.', 'This account already has bookings or bank statements.'],
    ['Schließe es zum letzten Tag, statt es zu löschen.', 'Close it on its last day instead of deleting it.'],
    // Bookings and transfers
    ['Bitte kurz sagen, warum es keinen Beleg gibt.', 'Please say briefly why there is no receipt.'],
    ['Diese Seite der Liste gibt es nicht.', 'This page of the list does not exist.'],
    ['So viel Geld war nicht in der Barkasse.', 'There was not that much money in the cash box.'],
    ['Am {day} würden {euro} € fehlen. Trag zuerst die Abhebung nach, mit der das Geld in die Kasse kam.', 'On {day}, €{euro} would be missing. First enter the withdrawal that brought the money into the cash box.'],
    ['Eine Zeile der Bank bleibt, wie sie ist.', 'A row from the bank stays as it is.'],
    ['Ergänze eine Erklärung. Ist sie doppelt, storniere eine von beiden mit Begründung.', 'Add an explanation. If it is there twice, void one of the two with a reason.'],
    ['Eine der beiden Buchungen gehört schon zu einer Umbuchung.', 'One of the two bookings already belongs to a transfer.'],
    ['Löse zuerst die alte Verbindung.', 'Undo the old link first.'],
    ['Das ist keine Barauszahlung.', 'This is not a cash payment.'],
    ['Eine Quittung gibt es für Geld, das aus der Barkasse ausgezahlt wurde.', 'There is a receipt for money paid out of the cash box.'],
    ['Der letzte Tag liegt vor dem ersten.', 'The last day is before the first.'],
    ['In diesen Tagen ist keine Abhebung der Person eingetragen.', 'No withdrawal by the person is entered for these days.'],
    ['Kreuze bei der Buchung an, dass die Person das Geld selbst abgehoben hat.', 'Tick on the booking that the person withdrew the money personally.'],
    // Cut-off days
    ['Der Stichtag liegt vor dem ersten Tag, den Du hier führst.', 'The cut-off day is before the first day of your books.'],
    ['Diesen Stichtag gibt es schon.', 'This cut-off day already exists.'],
    ['An diesem Tag endet Deine Betreuung.', 'Your guardianship ends on this day.'],
    ['Ändere das Ende in den Angaben zur Betreuung.', 'Change the end in the details of the guardianship.'],
    ['Zu diesem Stichtag gibt es schon ein Papier.', 'There is already a paper for this cut-off day.'],
    ['Lösche zuerst den Entwurf.', 'Delete the draft first.'],
  ],
});
