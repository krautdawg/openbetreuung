import { laneTexts } from './lane.ts';

/**
 * Server texts of lane L4: receipts, bank statements, assets. `de` and `en` hold the same keys, all starting with `evidence.` (mails, files, job
 * results; read with msg()). `problems` pairs every German title, detail and field message of the lane's routes with its English.
 */
export const evidenceTexts = laneTexts({
  de: {},
  en: {},
  problems: [
    ['Bitte eine Bezeichnung angeben.', 'Please enter a description.'],
    ['Beleg', 'Receipt'],
    ['Buchung', 'Booking'],
    ['Konto', 'Account'],
    ['Kontoauszug', 'Bank statement'],
    ['Zeitraum', 'Period'],
    ['Vermögen', 'Asset'],
    ['Wert', 'Value'],
    ['Posten', 'Item'],
    ['Dieses Bild ist zu groß.', 'This picture is too large.'],
    ['Möglich sind PNG-Bilder bis 50 Megapixel. Speichere es kleiner oder als JPEG oder PDF.', 'PNG pictures may have up to 50 megapixels. Save it smaller, or as JPEG or PDF.'],
    ['Diese Datei können wir nicht lesen.', 'We cannot read this file.'],
    ['Möglich sind PDF, JPEG, PNG und WebP. Es zählt der Inhalt der Datei, nicht ihr Name.', 'PDF, JPEG, PNG and WebP work. What counts is the content of the file, not its name.'],
    ['Ein Kontoauszug muss eine PDF-Datei sein.', 'A bank statement must be a PDF file.'],
    ['Lade die PDF-Datei Deiner Bank hoch. Einen Auszug auf Papier scannst Du als PDF ein.', 'Upload the PDF file from the bank. Scan a statement on paper as a PDF.'],
    ['Diese Buchung ist storniert.', 'This booking is voided.'],
    ['Ordne den Beleg der neuen Buchung zu.', 'Link the receipt to the new booking.'],
    ['Dieser Tag liegt in der Zukunft.', 'This day is in the future.'],
    ['Dieser Bestand stammt aus einer Importdatei.', 'This balance comes from an import file.'],
    ['Er bleibt, wie die Bank ihn geliefert hat. Nimm den Import zurück, wenn er falsch ist.', 'It stays as the bank delivered it. Undo the import if it is wrong.'],
    ['Gezählt wird nur eine Barkasse.', 'Only a cash box is counted.'],
    ['In einer Kasse liegen nie weniger als 0,00 €.', 'A cash box never holds less than €0.00.'],
    ['Der letzte Tag liegt vor dem ersten.', 'The last day is before the first.'],
    ['Eine Barkasse hat keinen Kontoauszug.', 'A cash box has no bank statement.'],
    ['Trag stattdessen ein, was Du gezählt hast.', 'Enter what you counted instead.'],
    ['Nur ein Kontoauszug der Bank deckt einen Zeitraum ab.', 'Only a statement from the bank covers a range of days.'],
    ['Der Anteil kann nicht größer sein als das Ganze.', 'The share cannot be larger than the whole.'],
    ['Dieser Tag liegt vor dem Beginn der Aufzeichnungen. Lass das Feld leer, wenn es schon vorher da war.', 'This day is before the records begin. Leave the field empty if it was there before.'],
    ['Bekannt wurde es frühestens an dem Tag, ab dem es der Person gehört.', 'It cannot have been found before the day it belonged to the person.'],
    ['Dieser Tag liegt vor dem ersten Tag.', 'This day is before the first day.'],
    ['Für diesen Tag gibt es schon einen Wert.', 'There is already a value for this day.'],
    ['Lösch ihn zuerst, wenn er falsch ist.', 'Delete it first if it is wrong.'],
  ],
});
