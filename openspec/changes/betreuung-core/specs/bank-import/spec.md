## ADDED Requirements

### Requirement: Neun Formate
Das System MUSS (SHALL) Umsatzdateien von Sparkasse (CSV-CAMT V8), Volksbank, DKB, ING, Postbank und Deutscher Bank, Commerzbank, comdirect, Tomorrow sowie CAMT.053 in den Fassungen 02 und 08 lesen, das Format am Inhalt erkennen und UTF-8 und Windows-1252 verstehen.

#### Scenario: Derselbe Monat in neun Formaten
- **WHEN** die Beispieldateien der neun Formate mit Anfangsbestand 1.200,00 € importiert werden
- **THEN** entstehen jeweils dieselben sechs Buchungen und der Endbestand 1.192,75 €

### Requirement: Tabellen als Bankdatei
Das System MUSS (SHALL) XLSX und ODS wie CSV annehmen: Das erste Blatt mit einer bekannten Kopfzeile, sonst das erste mit irgendeiner Kopfzeile, wird zu denselben Zeilen, mit derselben Zuordnung, Prüfung, Erkennung von Doppelten und Ablage des Originals. Tage aus Zahlen (ab 1900 und ab 1904) und Datumszellen MÜSSEN stimmen, Beträge auf den Cent. Formeln zählen nur mit ihrem gespeicherten Wert. Dateien mit Passwort, im alten Format XLS, mit mehr als 10 MB entpackt, 20.000 Zeilen oder 200 Spalten MUSS es mit einer verständlichen Meldung ablehnen. Aus PDF DARF es keine Buchungen lesen; die Importseite MUSS das sagen.

#### Scenario: Dieselben Umsätze als Tabelle
- **WHEN** ein Monat als CSV eingetragen ist und derselbe Monat als XLSX oder ODS geladen wird
- **THEN** sind alle Zeilen bekannt, und nichts wird doppelt gebucht

#### Scenario: Wiederholte Zeile in ODS
- **WHEN** eine ODS-Datei zwei gleiche Buchungen als eine wiederholte Zeile speichert
- **THEN** werden beide gebucht

#### Scenario: ZIP-Bombe
- **WHEN** eine kleine Tabelle sich auf mehr als 10 MB entpackt
- **THEN** bricht das Lesen an dieser Grenze ab, und die Meldung sagt, dass die Tabelle zu groß ist

#### Scenario: Tabelle mit Passwort
- **WHEN** eine XLSX- oder ODS-Datei mit Passwort oder eine XLS-Datei geladen wird
- **THEN** sagt das System auf Deutsch oder Englisch, wie die Person sie neu speichert, und bucht nichts

### Requirement: Vorschau vor jeder Buchung
Das System MUSS (SHALL) vor dem Buchen zeigen, welche Zeilen neu, bekannt, ähnlich oder ausgelassen sind (vorgemerkt, Null-Beträge), welche Tage seit dem letzten Import fehlen und welcher Endbestand sich ergibt. Vor der Bestätigung DARF NICHTS gebucht werden.

#### Scenario: Vorgemerkte Zeile
- **WHEN** eine Datei eine vorgemerkte Zeile enthält
- **THEN** wird sie nicht gebucht, und die Vorschau sagt „1 vorgemerkte ausgelassen“

### Requirement: Doppelte erkennen, echte Gleiche behalten
Das System MUSS (SHALL) Zeilen über die Bankreferenz oder über Tag, Betrag, Gegenkonto und bereinigten Zweck mit der Anzahl des Vorkommens in der Datei vergleichen. Ähnliche Zeilen MUSS es nebeneinander zur Entscheidung vorlegen und nie still verwerfen.

#### Scenario: Zwei gleiche Abhebungen
- **WHEN** eine Datei zwei gleiche Abhebungen zu 50,00 € am selben Tag enthält
- **THEN** werden beide gebucht

#### Scenario: Bank ohne eigene Referenz
- **WHEN** eine Bank bei jeder Buchung dieselbe Referenz schreibt, etwa `NONREF`, und die Datei des Folgemonats eingelesen wird
- **THEN** sind alle Buchungen des Folgemonats neu

#### Scenario: Überlappende Datei
- **WHEN** eine zweite Datei denselben Monat und den folgenden enthält
- **THEN** werden nur Buchungen des folgenden Monats angelegt

### Requirement: Rechnerische Prüfung
Das System MUSS (SHALL) prüfen, dass Anfangsbestand plus Zeilen den Endbestand der Datei ergibt, und eine Datei, die nicht aufgeht, eine unlesbare Zeile enthält oder zu einem anderen Konto gehört, als Ganzes ablehnen. Enthält die Datei keinen Bestand, MUSS es nach dem letzten Tag und dem Bestand auf dem Kontoauszug fragen. Es MUSS die Bestände an jedem Monatsende und Stichtag innerhalb der Datei allein aus der Datei berechnen und für die Bestandsprüfung speichern.

#### Scenario: Unlesbare Zeile
- **WHEN** in Zeile 14 kein Betrag lesbar ist
- **THEN** wird nichts gebucht, und die Meldung nennt Zeile 14

#### Scenario: Stichtag mitten in der Datei
- **WHEN** eine Datei vom 1.1. bis 31.12. importiert wird und der Zeitraum am 31.10. endet
- **THEN** liegt für den 31.10. ein Bestand aus der Datei vor

#### Scenario: Sparkasse ohne Bestand
- **WHEN** eine Sparkassen-Datei importiert wird
- **THEN** fragt die Vorschau nach dem Bestand vom letzten Kontoauszug

### Requirement: Unbekannte Dateien zuordnen
Das System MUSS (SHALL) ein unbekanntes Format ablehnen, ohne zu raten, und eine Zuordnung der Spalten anbieten, die für Dateien mit gleicher Kopfzeile gemerkt werden kann.

#### Scenario: Andere Bank
- **WHEN** eine Datei einer nicht unterstützten Bank geladen wird
- **THEN** sagt das System „Diese Datei kennt die App nicht“, bucht nichts und zeigt die Spalten zur Zuordnung

### Requirement: Import zurücknehmen
Das System MUSS (SHALL) einen Import als Ganzes zurücknehmen können, solange keine seiner Buchungen in einem gesperrten Zeitraum liegt.

#### Scenario: Falsches Konto
- **WHEN** ein Import zurückgenommen wird
- **THEN** sind seine Buchungen und sein Bestand weg, und die Datei lässt sich erneut importieren
