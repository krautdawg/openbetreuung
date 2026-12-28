## ADDED Requirements

### Requirement: Trennung der Betreuungen
Das System MUSS (SHALL) auf Datenbankebene verhindern, dass Buchungen, Belege, Bestände, Werte oder Papiere einer Betreuung auf Daten einer anderen verweisen.

#### Scenario: Fremdes Konto
- **WHEN** eine Buchung der einen Betreuung ein Konto der anderen nennt
- **THEN** lehnt die Datenbank ab, und die API antwortet mit 404

### Requirement: Information der betreuten Person
Das System MUSS (SHALL) festhalten lassen, wann die betreute Person über die Verarbeitung ihrer Daten informiert wurde oder warum das nicht möglich war, und bis dahin daran erinnern.

#### Scenario: Nicht möglich
- **WHEN** „kann die Information nicht verstehen“ eingetragen wird
- **THEN** ist der Punkt erledigt, und der Grund ist gespeichert

### Requirement: Export einer Betreuung
Das System MUSS (SHALL) alle Papiere, Dateien und Daten einer Betreuung als ZIP mit lesbaren und maschinenlesbaren Dateien ausgeben, nur für Betreuer:innen mit frischer Bestätigung (Step-up).

#### Scenario: Vollständig
- **WHEN** der Export fertig ist
- **THEN** enthält er jede hochgeladene Datei mit unverändertem Hash, jede Fassung jedes Papiers und alle Buchungen

### Requirement: Löschung nach dem Abschluss
Das System MUSS (SHALL) nach dem Abschluss an die Löschung erinnern, voreingestellt zehn Jahre nach dem Ende und änderbar, und die Frist als eigene Einschätzung ohne gesetzliche Vorgabe kennzeichnen. Die Tabelle der Aufbewahrung in den Einstellungen MUSS dasselbe sagen und DARF für die Unterlagen einer Betreuung KEINE steuerliche Aufbewahrungsfrist nennen: § 147 AO bindet, wer für die Besteuerung Bücher führen muss, nicht ehrenamtliche Betreuer:innen. Gelöscht wird nur von Hand mit frischer Bestätigung (Step-up) und eingetipptem Namen; danach MÜSSEN alle Zeilen, Dateien und Werte im Audit-Protokoll weg sein, auch nach dem Zurückspielen einer älteren Sicherung.

#### Scenario: Sicherung zurückgespielt
- **WHEN** nach einer Löschung eine ältere Datenbank eingespielt wird und der Server startet
- **THEN** ist die Betreuung gelöscht, bevor die erste Anfrage beantwortet wird

#### Scenario: Tabelle der Aufbewahrung
- **WHEN** jemand Einstellungen → Datenschutz öffnet
- **THEN** steht bei den Unterlagen einer Betreuung „Keine gesetzliche Frist, eigene Einschätzung“, und acht Jahre nach § 147 AO stehen nur bei Dokumenten, die jemand selbst als Beleg eingestuft hat

#### Scenario: Noch nicht abgeschlossen
- **WHEN** eine laufende Betreuung mit eingereichten Papieren gelöscht werden soll
- **THEN** antwortet die API mit 409 und nennt den Grund

### Requirement: Keine Falldaten in Protokollen und E-Mails
Das System DARF Namen, Beträge, Aktenzeichen, Verwendungszwecke oder Dateinamen NICHT (SHALL NOT) in Server-Protokolle oder Erinnerungen schreiben.

#### Scenario: Fehlerhafter Import
- **WHEN** ein Import an Zeile 14 scheitert
- **THEN** nennt das Server-Protokoll Format und Zeilennummer, aber keinen Inhalt der Zeile

### Requirement: Ordnen und erinnern statt beraten
Das System MUSS (SHALL) bei jeder Rechtsregel Paragraf, Link und Stand nennen und auf das Betreuungsgericht verweisen. Es DARF NICHT im Einzelfall beurteilen, ob ein Geschäft erlaubt ist, und nicht behaupten, Ausdrucke seien gerichtsfest, vom Gericht anerkannt oder amtlich.

#### Scenario: Fußzeile
- **WHEN** eine beliebige Seite der App geöffnet wird
- **THEN** steht dort, dass OpenBetreuung nicht im Einzelfall berät und wo es kostenlose Beratung gibt
