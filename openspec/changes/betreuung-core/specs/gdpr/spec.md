## MODIFIED Requirements

### Requirement: Anonymisierung
Das System MUSS (SHALL) eine Person anonymisieren, indem Name, Anschrift, Kontaktdaten, Notizen, eigene Felder, Einwilligungen, Aufgaben und löschbare Dateien gelöscht oder ersetzt werden; der Personendatensatz behält eine opake ID, und Dateien innerhalb ihrer Aufbewahrungsfrist bleiben bis zu deren Ende. Gehört zu der Person eine Betreuung oder steht sie unter Löschsperre, MUSS die Anonymisierung gesperrt sein: Eine Betreuung löscht nur ihr eigener Weg, durch eine Betreuer:in und mit dem Namen als Bestätigung. Er MUSS auch alle Werte im Audit-Protokoll löschen, die zu früher gelöschten Zeilen dieser Betreuung gehören. Eine Löschsperre DARF nur eine Betreuer:in aufheben.

#### Scenario: Durch Löschsperre blockiert
- **WHEN** ein Admin eine Person unter Löschsperre anonymisiert
- **THEN** lehnt das System ab und nennt die Sperre

#### Scenario: Anonymisierte Person
- **WHEN** eine Person ohne Sperre anonymisiert wird
- **THEN** zeigt ihr Datensatz keine personenbezogenen Daten mehr, und das Audit-Protokoll enthält das Ereignis ohne ihren Namen

#### Scenario: Person mit Betreuung
- **WHEN** ein Admin eine Person anonymisiert, zu der es eine Betreuung gibt
- **THEN** lehnt das System ab und nennt die Betreuung als Grund

### Requirement: Auskunftsexport für Betroffene
Das System MUSS (SHALL) Admins für eine Person ein ZIP mit maschinenlesbarem JSON und einem menschenlesbaren PDF aller Daten über sie erzeugen lassen, einschließlich Stammdaten, eigener Felder, Einwilligungen, Dateien, Aufgaben, versendeter E-Mails, Audit-Einträgen über sie und aller Betreuungen mit Konten, Buchungen, Vermögen, Kontakten, Belegen, Kontoauszügen und Papieren. Jede Tabelle mit Bezug auf eine Person MUSS im Export vorkommen.

#### Scenario: Vollständiger Export
- **WHEN** ein Admin „Auskunft (Art. 15)“ für eine Person wählt
- **THEN** enthält das ZIP JSON und PDF mit allen Daten über diese Person
