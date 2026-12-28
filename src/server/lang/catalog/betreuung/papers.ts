import { laneTexts } from './lane.ts';

/**
 * Server texts of lane L5: papers for the court. `de` and `en` hold the same keys, all starting with `papers.` (mails, files, job
 * results; read with msg()). `problems` pairs every German title, detail and field message of the lane's routes with its English.
 */
export const papersTexts = laneTexts({
  de: {},
  en: {},
  problems: [
    ['Zeitraum', 'Period'],
    ['Papier', 'Paper'],
    ['Kontenblatt', 'Account sheet'],
    ['Mappe', 'Folder'],
    ['Papiere enthalten das Geburtsdatum, das Deine Rolle nicht sehen darf.', 'Papers contain the birth date, which your role may not see.'],
    ['Bitte eine Betreuer:in, Dir das Papier zu geben.', 'Ask a guardian to give you the paper.'],
    ['Dieses Papier ist noch ein Entwurf.', 'This paper is still a draft.'],
    ['Schließ es zuerst ab.', 'Finish it first.'],
    ['Die Übersicht für diesen Tag ist schon eingereicht, nennt aber das Ende noch nicht.', 'The overview for this day has been handed in already, but does not name the end yet.'],
    ['Öffne sie und beginne eine Korrektur. Dann stehen das Ende und die regelmäßigen Einnahmen und Ausgaben darin.', 'Open it and begin a correction. Then it holds the end and the regular income and expenses.'],
    ['Dieses Papier gibt es schon.', 'This paper exists already.'],
    ['Öffne es in der Liste der Papiere.', 'Open it in the list of papers.'],
    ['Nach Deinen Angaben musst Du dieses Papier nicht einreichen.', 'By your answers you do not have to hand in this paper.'],
    ['Hat das Gericht etwas anderes geschrieben, kannst Du es trotzdem beginnen.', 'If the court wrote something else, you can begin it anyway.'],
    ['Diese Felder gehören nicht zu diesem Papier.', 'These fields do not belong to this paper.'],
    ['Dieses Feld gibt es in diesem Papier nicht.', 'This paper has no such field.'],
    ['Dieses Feld hat schon ein Mensch ausgefüllt.', 'A person has filled in this field already.'],
    ['Ein Agent ändert nur leere Felder und solche, die er selbst geschrieben hat.', 'An agent changes only empty fields and those it wrote itself.'],
    ['Dieses Papier ist noch nicht fertig.', 'This paper is not ready yet.'],
    ['Noch offen: {points}', 'Still open: {points}'],
    ['Bitte bestätige zuerst die offenen Hinweise.', 'Please confirm the open notes first.'],
    ['Noch nicht bestätigt: {points}', 'Not confirmed yet: {points}'],
    ['Dieser Tag liegt noch in der Zukunft.', 'This day is still in the future.'],
    ['Dieses Papier ist noch nicht eingereicht.', 'This paper has not been handed in yet.'],
    ['Solange es nicht eingereicht ist, kannst Du es wieder öffnen und ändern.', 'As long as it has not been handed in, you can open it again and change it.'],
    ['Es gibt schon eine neuere Fassung.', 'There is a newer version already.'],
    ['Beginne die Korrektur dort.', 'Begin the correction there.'],
    ['Die Zahlen weichen schon von der eingereichten Fassung ab.', 'The figures already differ from the version you handed in.'],
    ['Mach die Änderungen rückgängig oder schließ die Korrektur ab.', 'Undo the changes or finish the correction.'],
    ['Dafür fehlt noch ein Datum in den Angaben zur Betreuung.', 'A date is still missing in the details of the guardianship.'],
    ['Trag den Beginn der Betreuung ein und, für die Papiere zum Schluss, den letzten Tag.', 'Enter the day the guardianship began and, for the closing papers, its last day.'],
    ['Eine Ergänzung beginnt nach dem ersten Tag des Vermögensverzeichnisses.', 'A supplement begins after the first day of the list of assets.'],
    ['Bitte den Zeitraum wählen.', 'Please choose the period.'],
  ],
});
