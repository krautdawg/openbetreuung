## ADDED Requirements

### Requirement: Fristen mit Quelle und Herkunft
Das System MUSS (SHALL) Fristen aus den Angaben berechnen und zu jeder Regel die Rechtsgrundlage mit Link und Stand sowie die Herkunft zeigen: vom Gericht gesetzt, Gesetz oder Vorschlag. Regeln ohne Paragraf MÜSSEN als eigene Empfehlung gekennzeichnet sein. Vorschläge MÜSSEN als solche erkennbar sein und zum Eintragen des Datums aus dem Schreiben des Gerichts auffordern.

#### Scenario: Anfangsbericht
- **WHEN** ein Anfangsbericht geschuldet ist und die Bestellung am 30.11.2026 wirksam wurde
- **THEN** ist er zum 28.2.2027 fällig, Herkunft „Gesetz“, mit Link auf § 1863 BGB

#### Scenario: Jahresbericht ohne Datum des Gerichts
- **WHEN** zu einem Zeitraum kein Datum des Gerichts eingetragen ist
- **THEN** steht am Jahresbericht „Vorschlag, bitte Datum aus dem Schreiben des Gerichts eintragen“

### Requirement: Datum des Gerichts geht vor
Das System MUSS (SHALL) ein eingetragenes Gerichtsdatum vor jedem gesetzlichen oder vorgeschlagenen Datum verwenden, in Liste, Erinnerung und Kalender.

#### Scenario: Gericht setzt früheres Datum
- **WHEN** für die Rechnungslegung der 31.1. laut Schreiben vom 4.12. eingetragen wird
- **THEN** zeigen Liste, E-Mail und Kalender den 31.1. mit „vom Gericht gesetzt, Schreiben vom 4.12.“

### Requirement: Aufwandspauschale nicht verpassen
Das System MUSS (SHALL) ab dem Jahrestag der Bestellung an die Aufwandspauschale erinnern und als letzten Tag den 30. Juni des folgenden Kalenderjahres nennen (§ 1878 Abs. 3 und 4 BGB, Lesart des Merkblatts NRW BS 5c), mit dem Betrag, der bei Fälligkeit gilt, und dem Hinweis, dass der Eingang bei Gericht zählt. Beim Ende des Amtes MUSS es den anteiligen Betrag nach angefangenen Monaten nennen. Die Frist gilt erst als erledigt, wenn ein Jahresbericht mit dem Anspruch am oder nach dem Jahrestag eingereicht oder der Antrag als gestellt vermerkt ist, auch nachdem der Anspruch früher schon einmal geltend gemacht wurde. Bei Einzelabrechnung MUSS es an die 15 Monate des § 1877 Abs. 4 BGB erinnern. Es DARF NICHT entscheiden, wer zahlt, und keine Wahl zwischen Pauschale und Einzelabrechnung empfehlen.

#### Scenario: Erster Jahrestag
- **WHEN** die Bestellung am 1.12.2025 wirksam wurde und heute der 1.12.2026 ist
- **THEN** erscheint die Aufwandspauschale mit 450,00 € und dem letzten Tag 30.6.2027

#### Scenario: Zweites Jahr ohne Jahresbericht
- **WHEN** die Pauschale für das erste Jahr beantragt wurde und nach dem zweiten Jahrestag kein Jahresbericht eingereicht ist
- **THEN** bleibt die Frist für das zweite Jahr offen mit „eigener Antrag nötig“

#### Scenario: Ende nach genau sieben Monaten
- **WHEN** das Amt am 1.7.2027 endet und das laufende Betreuungsjahr am 1.12.2026 begann
- **THEN** nennt das System sieben angefangene Monate und 262,50 € (§ 187 Abs. 1, § 188 Abs. 2 BGB)

#### Scenario: Ende nach sieben Monaten und einem Tag
- **WHEN** das Amt am 2.7.2027 endet und das laufende Betreuungsjahr am 1.12.2026 begann
- **THEN** nennt das System acht angefangene Monate, 300,00 € und den letzten Tag 30.6.2028

#### Scenario: Einzelabrechnung
- **WHEN** Einzelabrechnung gewählt ist und die Bestellung am 1.12.2025 wirksam wurde
- **THEN** ist der 1.3.2027 der letzte Tag für Auslagen vom 1.12.2025
- **AND** sagt die Erinnerung, dass jede Auslage 15 Monate nach ihrem Entstehen erlischt (§ 1877 Abs. 4 BGB), und nennt den Tag nicht als letzten Tag für alle

### Requirement: Erinnerung per E-Mail ohne Falldaten
Das System MUSS (SHALL) Betreuer:innen und Mithilfe zu einstellbaren Tagen vor einer Frist eine E-Mail schicken, je Frist, Stufe und Empfänger:in höchstens einmal. Betreff und Text DÜRFEN NICHT den Namen der betreuten Person, das Gericht oder das Aktenzeichen enthalten.

#### Scenario: Sieben Tage vorher
- **WHEN** ein Jahresbericht in sieben Tagen fällig ist und der stündliche Lauf zweimal läuft
- **THEN** geht genau eine E-Mail „Jahresbericht in 7 Tagen fällig“ mit Link hinaus

### Requirement: Kalenderdatei
Das System MUSS (SHALL) die offenen Fristen einer Betreuung als iCalendar-Datei mit neutralen Titeln und gleichbleibenden Kennungen ausgeben.

#### Scenario: Erneut geladen
- **WHEN** ein Datum geändert und die Datei erneut in denselben Kalender geladen wird
- **THEN** verschiebt sich der vorhandene Termin, und es entsteht kein zweiter

### Requirement: Eigene und nicht nötige Fristen
Das System MUSS (SHALL) eigene Fristen mit Titel und Datum erlauben und eine berechnete Frist mit Begründung als nicht nötig kennzeichnen lassen.

#### Scenario: Vom Gericht erlassen
- **WHEN** eine Frist mit der Begründung „laut Schreiben vom 3.2. nicht nötig“ ausgeblendet wird
- **THEN** erinnert das System nicht mehr daran, und die Begründung bleibt sichtbar

### Requirement: Vermögensverzeichnis früh und mit Ergänzungen
Das System MUSS (SHALL) für das Vermögensverzeichnis vier Wochen nach der Wirksamkeit vorschlagen, weil § 1835 Abs. 1 BGB auf den Zeitpunkt der Bestellung abstellt und keine Frist in Tagen nennt, und nach dessen Abschluss für jedes neue oder später gefundene Konto oder Vermögen eine Ergänzung als sofort fällig führen (§ 1835 Abs. 1 S. 3 BGB; das „unverzüglich“ steht in §§ 1846 und 1864 Abs. 2 BGB).

#### Scenario: Erbschaft
- **WHEN** nach dem Vermögensverzeichnis ein geerbtes Wertpapierdepot eingetragen wird
- **THEN** steht „Vermögensverzeichnis ergänzen“ mit § 1835 BGB sofort unter den Fristen

### Requirement: Sofort zu Meldendes
Das System MUSS (SHALL) auf der Seite der Fristen ohne Bewertung des Einzelfalls auflisten, was dem Gericht unverzüglich mitzuteilen ist (§§ 1833 Abs. 2, 1838 Abs. 2, 1846, 1864 Abs. 2 BGB), mit Paragraf und Link; später erworbenes Vermögen steht dort mit § 1835 Abs. 1 S. 3 und § 1864 Abs. 2 BGB.

#### Scenario: Seite der Fristen
- **WHEN** jemand die Fristen öffnet
- **THEN** steht dort „Das musst Du sofort melden“ mit wesentlichen Änderungen und neu eröffneten Konten
