## ADDED Requirements

### Requirement: Belege an Buchungen
Das System MUSS (SHALL) Fotos und PDF als Belege aufnehmen, mit einer oder mehreren Buchungen verbinden und ohne Beleg eine Begründung oder „Kontoauszug genügt“ festhalten. Ein Beleg kann für das ganze Jahr gelten.

#### Scenario: Mietvertrag für zwölf Mieten
- **WHEN** ein Mietvertrag als Jahresbeleg mit zwölf Mietzahlungen verbunden wird
- **THEN** gilt keine der zwölf Buchungen als ohne Beleg, und das Verzeichnis verweist elfmal auf die erste Nummer

#### Scenario: Kein Beleg
- **WHEN** zu einer Buchung „Automat gibt keine Quittung“ als Grund eingetragen wird
- **THEN** steht der Grund im Belegverzeichnis

### Requirement: Automatische Nummern
Das System MUSS (SHALL) Belege je Konto und Zeitraum in der Reihenfolge der Buchungen nummerieren; Belegnummer und laufende Nummer der Buchung sind gleich. Im Konto steht „Beleg 7“, in Papieren und Mappe mit der Nummer des Kontos „1-07“. Bis zum Abschluss sind Nummern vorläufig, danach fest.

#### Scenario: Nachgetragene Buchung
- **WHEN** vor dem Abschluss eine frühere Buchung hinzukommt
- **THEN** rücken die Nummern dahinter um eins, und die Oberfläche nennt sie vorläufig

### Requirement: Original-Kontoauszüge
Das System MUSS (SHALL) Kontoauszüge der Bank als PDF je Konto mit Zeitraum und Endbestand unverändert speichern und Byte für Byte ausgeben. Es MUSS deutlich sagen, dass die eigene Liste kein Beleg ist und Kontoauszüge nicht ersetzt.

#### Scenario: Unverändert in der Mappe
- **WHEN** ein Kontoauszug hochgeladen und die Mappe erstellt wird
- **THEN** hat die Datei in der Mappe denselben SHA-256 wie die hochgeladene

### Requirement: Lücken in Kontoauszügen
Das System MUSS (SHALL) je Konto prüfen, ob die Kontoauszüge den Zeitraum abdecken, und fehlende Tage nennen; Lücken sind eine Warnung und sperren nicht.

#### Scenario: März fehlt
- **WHEN** für ein Jahr alle Auszüge außer dem März vorliegen
- **THEN** nennt das System „Es fehlt 1.3. bis 31.3.“, und der Abschluss bleibt nach Bestätigung möglich
