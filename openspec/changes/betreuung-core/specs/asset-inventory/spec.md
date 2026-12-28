## ADDED Requirements

### Requirement: Vermögen zum Stichtag
Das System MUSS (SHALL) Vermögen und Schulden in den Gruppen des Vermögensverzeichnisses (§ 1835 BGB) mit Bezeichnung, Wert, Wertgrundlage (Nachweis oder Schätzung), Nachweis und Anteil führen; Konten und Barkasse kommen aus dem Kassenbuch und werden nicht doppelt erfasst. Zu jeder Gruppe ohne Eintrag MUSS es im Vermögensverzeichnis eine ausdrückliche Angabe „nicht vorhanden“ verlangen.

#### Scenario: Haus zur Hälfte
- **WHEN** ein Haus mit 170.000,00 € und dem Anteil 1/2 erfasst wird
- **THEN** steht es mit 85.000,00 € in der Summe, und voller Wert und Anteil sind sichtbar

### Requirement: Werte im Zeitverlauf
Das System MUSS (SHALL) je Gegenstand Werte mit Datum speichern und zu einem Stichtag den jüngsten Wert davor verwenden; unveränderte Gruppen MÜSSEN in der Vermögensübersicht als „unverändert“ erkennbar sein.

#### Scenario: Neuer Rückkaufswert
- **WHEN** für eine Lebensversicherung ein Wert zum 31.12. eingetragen wird
- **THEN** gilt er für Papiere ab diesem Tag, und das frühere Vermögensverzeichnis bleibt gleich

### Requirement: Später Entdecktes
Das System MUSS (SHALL) Konten und Gegenstände, die erst später bekannt werden, mit dem Tag des Fundes aufnehmen und in Papieren als eigene Zeile „neu hinzugekommen“ ausweisen, statt den Anfangsbestand zu ändern.

#### Scenario: Vergessenes Sparbuch
- **WHEN** nach eingereichter Rechnung ein Sparbuch mit 812,40 € gefunden wird
- **THEN** bleibt der Anfangsbestand gleich dem letzten Endbestand, und 812,40 € stehen in der eigenen Zeile
- **AND** erscheint die Ergänzung des Vermögensverzeichnisses (§ 1835 Abs. 1 S. 3 BGB) unter den Fristen

### Requirement: Regelmäßige Einnahmen und Ausgaben
Das System MUSS (SHALL) regelmäßige Einnahmen und Ausgaben mit auszahlender oder empfangender Stelle, Betrag, Abstand und Gültigkeit führen und je Monat summieren.

#### Scenario: Vierteljährlicher Beitrag
- **WHEN** ein Beitrag von 55,08 € alle drei Monate erfasst wird
- **THEN** zählt er mit 18,36 € je Monat

### Requirement: Was als Vermögen zählt
Das System MUSS (SHALL) je Betreuung einstellen lassen, ob die Rechnung das gesamte Vermögen oder nur Geld und Konten umfasst, und nach dem Land eine Voreinstellung vorschlagen, wo eine belegte Vorgabe vorliegt. Umfasst sie nur Geld und Konten, MUSS das übrige Vermögen mit den Schulden außerhalb der Summe mit Anfangs- und Endwert genannt bleiben, denn die Rechnung soll über Ab- und Zugang des verwalteten Vermögens Auskunft geben (§ 1865 Abs. 3 BGB).

#### Scenario: Nordrhein-Westfalen
- **WHEN** als Land Nordrhein-Westfalen gewählt wird
- **THEN** ist „nur Geld und Konten“ vorgeschlagen und lässt sich ändern
