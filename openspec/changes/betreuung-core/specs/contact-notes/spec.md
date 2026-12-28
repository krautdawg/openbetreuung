## ADDED Requirements

### Requirement: Kontakte festhalten
Das System MUSS (SHALL) Kontakte mit der betreuten Person mit Tag, Art, Ort, Dauer und Notiz speichern und dem Jahresbericht des Zeitraums als Aufstellung bereitstellen (§ 1863 Abs. 3 Nr. 1 BGB).

#### Scenario: Im Jahresbericht
- **WHEN** im Zeitraum elf Besuche und vier Telefonate festgehalten sind
- **THEN** nennt der Entwurf des Jahresberichts elf Besuche und vier Telefonate mit erstem und letztem Tag, und der Text bleibt änderbar

### Requirement: Vorschläge bestätigen
Das System MUSS (SHALL) von Agenten angelegte Kontakte als Vorschlag kennzeichnen und erst nach Bestätigung durch eine Person mitzählen.

#### Scenario: Unbestätigter Besuch
- **WHEN** ein Agent einen Besuch einträgt und niemand ihn bestätigt
- **THEN** fehlt der Besuch im Jahresbericht und steht unter „Zu bestätigen“
