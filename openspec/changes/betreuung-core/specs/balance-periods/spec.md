## ADDED Requirements

### Requirement: Die Rechnung geht auf
Das System MUSS (SHALL) für jedes Konto und für die Summe sicherstellen, dass Anfangsbestand plus Einnahmen minus Ausgaben den Endbestand ergibt. Veränderungen ohne Buchung (neu Hinzugekommenes, Wertänderungen, Weggefallenes) stehen in eigenen Zeilen.

#### Scenario: Musterfall des Landes Niedersachsen
- **WHEN** der Musterfall „Frieda Mustermann“ für 1.11.2023 bis 31.10.2024 erfasst ist
- **THEN** lauten die Summen 113.975,00 € + 4.009,00 € − 3.573,00 € = 114.411,00 €

### Requirement: Gemeinschaftskonten nach Anteil
Das System MUSS (SHALL) Gemeinschaftskonten mit den vollen Beträgen der Bank führen und in Summen und Papieren nach Anteil rechnen, so gerundet, dass die Gleichung auf den Cent aufgeht.

#### Scenario: Hälftiges Sparbuch
- **WHEN** ein Sparbuch mit 1.300,00 € und Anteil 1/2 Zinsen von 22,00 € erhält
- **THEN** zählt es mit 650,00 € am Anfang, 11,00 € Einnahme und 661,00 € am Ende, und geprüft wird gegen 1.322,00 €

### Requirement: Bestand gegen den Kontoauszug prüfen
Das System MUSS (SHALL) den errechneten Bestand mit dem Bestand vergleichen, den Kontoauszug, Importdatei oder Kassenzählung für genau diesen Tag nennen, die Abweichung beziffern und wahrscheinliche Ursachen mit einem Weg zur Klärung nennen. Es DARF NICHT den einen Wert aus dem anderen ableiten. Widersprechen sich zwei Nachweise für denselben Tag, gilt das Konto als abweichend.

#### Scenario: Ausgelassene Zeile
- **WHEN** 12,50 € fehlen und eine vorgemerkte Zeile über 12,50 € ausgelassen wurde
- **THEN** nennt das System 12,50 € und diese Zeile als wahrscheinliche Ursache

#### Scenario: Bestand von einem anderen Tag
- **WHEN** nur ein Bestand vom 28.10. vorliegt und der Zeitraum am 31.10. endet
- **THEN** gilt der Bestand als fehlend, und das System nennt den gesuchten Tag

### Requirement: Zeiträume ohne Lücke
Das System MUSS (SHALL) Zeiträume nur über ihren letzten Tag festlegen; jeder beginnt am Tag nach dem vorigen. Für eine laufende Betreuung MUSS immer ein künftiger Stichtag bestehen, als Vorschlag nach je einem Jahr; einen Zeitraum über zwölf Monate ohne Anordnung des Gerichts MUSS es melden (§ 1863 Abs. 3, § 1865 Abs. 2 BGB). Eine Änderung ordnet Buchungen neu zu und verändert oder löscht keine.

#### Scenario: Niemand trägt einen Stichtag ein
- **WHEN** die Buchführung am 1.11.2025 beginnt und kein Stichtag eingetragen wird
- **THEN** besteht der Vorschlag 31.10.2026, und nach diesem Tag kommt der 31.10.2027 dazu

#### Scenario: Gericht verlegt das Rechnungsjahr
- **WHEN** ein Stichtag vom 31.10. auf den 31.12. verschoben wird
- **THEN** gehören Buchungen aus November und Dezember zum früheren Zeitraum, und die Zahl aller Buchungen ist gleich
- **AND** gelten eine Frist des Gerichts und Notizen zu diesem Stichtag am neuen Tag weiter

### Requirement: Übertrag des Endbestands
Das System MUSS (SHALL) den Endbestand eines Zeitraums als Anfangsbestand des nächsten verwenden; der Anfangsbestand des ersten Zeitraums ist der des Vermögensverzeichnisses oder der übernommenen Rechnung.

#### Scenario: Zweites Jahr
- **WHEN** das erste Jahr mit 114.411,00 € endet
- **THEN** beginnt das zweite mit 114.411,00 €, und der Betrag lässt sich dort nicht überschreiben

### Requirement: Abgeschlossenes ist gesperrt
Das System MUSS (SHALL) ab dem Abschluss einer Rechnung oder Vermögensübersicht Buchungen, Umbuchungen, Belegzuordnungen, Bestände, Werte, Anteile, Anfangsbestände und Stichtage bis zu diesem Tag auf Datenbankebene gegen Änderungen sperren. Eine Korrektur MUSS nur den Zeitraum ihres Papiers öffnen, spätere bleiben gesperrt; es gibt höchstens eine offene Korrektur. Anfangsbestände des Vermögensverzeichnisses öffnet nur dessen eigene Korrektur.

#### Scenario: Buchung im eingereichten Jahr
- **WHEN** eine Buchung mit einem Tag im eingereichten Zeitraum angelegt wird
- **THEN** antwortet die API mit 409 `period-locked` und bietet „Korrektur beginnen“ an

#### Scenario: Korrektur des ersten von zwei eingereichten Jahren
- **WHEN** die Rechnung des ersten Jahres korrigiert wird und die des zweiten eingereicht ist
- **THEN** lassen sich Buchungen des ersten Jahres ändern, und eine Buchung im zweiten Jahr wird mit 409 `period-locked` abgelehnt

#### Scenario: Gleichzeitiger Abschluss
- **WHEN** eine Buchung gespeichert wird, während der Abschluss läuft
- **THEN** ist sie entweder in der abgeschlossenen Rechnung enthalten oder wird abgelehnt
