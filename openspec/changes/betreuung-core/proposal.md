## Why

Wer ehrenamtlich eine rechtliche Betreuung führt, meist für Angehörige, muss dem Betreuungsgericht Vermögensverzeichnis, Jahresbericht und Rechnungslegung oder Vermögensübersicht vorlegen. Das geschieht heute auf Papier oder in Excel; das Gericht schreibt zurück, wenn ein Anfangsbestand nicht zum Vorjahr passt, eine Umbuchung nur einmal auftaucht oder der errechnete Bestand vom Kontoauszug abweicht. Wir haben kein quelloffenes Werkzeug im Browser gefunden, das eine Laiin mit einer Betreuung vom Bankexport zu einer aufgehenden Rechnung führt (`research/openbetreuung/product.md`; kostenlose Büroprogramme gibt es).

## What Changes

- Geführte Einrichtung, die zuerst nach der Beziehung und dem Beschluss fragt und sagt, welche Papiere wann fällig sind; befreite Betreuer:innen bekommen einen kurzen Weg nur mit Beständen und Nachweisen.
- Fristen mit Paragraf und Quelle je Regel, auch für die Ergänzung des Vermögensverzeichnisses, Erinnerung per E-Mail und Kalenderdatei; das Datum des Gerichts geht immer vor.
- Vermögen als Anfangsbestand: Konten, Barkasse, Sachwerte, Schulden, Anteile, regelmäßige Einnahmen und Ausgaben, später Entdecktes.
- Buchungen je Konto in ganzen Cent, verbundene Umbuchungen, Barkasse, die nie unter null fällt, Quittung und Erklärung zum Unterschreiben.
- Bankimport für neun Formate, auch als XLSX und ODS, mit Vorschau, Erkennung von Doppelten und Lücken, Rücknahme und Spaltenzuordnung für andere Banken.
- Belege und Original-Kontoauszüge an Buchung und Konto, automatische Nummern, Prüfung auf Lücken.
- Bestandsprüfung je Konto und insgesamt, die den fehlenden Betrag und wahrscheinliche Ursachen nennt; ohne Übereinstimmung gibt es nur einen Entwurf.
- Zeiträume als Stichtage über einem fortlaufenden Buch; abgeschlossene Zeiträume sind gesperrt, eine Korrektur ist eine neue Fassung.
- Acht Papiere als PDF, dazu eine Mappe mit Belegen, Original-Auszügen und Tabelle.
- Kontaktnotizen, die in den Jahresbericht einfließen.
- Mehrere Betreuungen, auf Datenbankebene getrennt; Export und Löschung je Betreuung; Dateien verschlüsselt gespeichert.
- MCP-Server und Claude-Plugin: Ein Agent schlägt vor, der Mensch bestätigt; Agentenzugriff ist zu Beginn aus.
- Landingpage unter `/`, App unter `/app`, Deutsch und Englisch, helles und dunkles Aussehen, Demo mit erfundenen Daten.
- **BREAKING** (gegenüber dem Chassis) Die eingebauten Rollen Admin und Mitarbeit heißen Betreuer:in und Mithilfe; Schlüssel `admin`, `staff`, `reader` bleiben.
- **BREAKING** Navigation: Aufgaben, Personen, Kommunikation und Dokumente verlassen die Navigation; ihr Code bleibt.

### Nicht in dieser Änderung

- **Ganz außerhalb des Produkts oder später zu entscheiden:** Vergütung nach VBVG, Büro-Software für Betreuungsvereine, elektronische Einreichung, Live-Bankanbindung, Abrechnung. Eine gehostete Fassung folgt später im privaten Fork `openbetreuung-cloud`.
- **Zurückgestellt aus der Liste „Should“:** ausgefüllte amtliche Formulare je Land, Vorschläge für Kategorien und Beschreibungen, Liste genehmigungspflichtiger Geschäfte, Übergabemappe für Nachfolge oder Erben (der Export je Betreuung deckt den Bedarf vorläufig), Briefe an Banken und Behörden.
- **Ebenfalls weggelassen:** Texterkennung auf Belegen, von KI geschriebene Berichte in der App, Antrag auf die Aufwandspauschale als eigenes Papier (nur Frist und Feld im Jahresbericht), Einzelnachweis von Auslagen, Rechte je Betreuung für weitere Personen, Uploads durch Agenten, Kalender-Abo per Link, Kontoführung für Heimkonten über Bestand und Prüfung hinaus, Steuer, Wertpapierkurse, Urteil über Mittellosigkeit.

## Capabilities

### New Capabilities

- `guardianship-setup`: Betreuung anlegen, Befreiungen, geschuldete Papiere, mehrere Betreuungen, Ende und Abschluss.
- `duties-deadlines`: Fristen mit Quelle, Vorrang des Gerichts, Erinnerungen, Kalenderdatei, Aufwandspauschale.
- `contact-notes`: Kontakte mit der betreuten Person.
- `asset-inventory`: Vermögen, Schulden, Anteile, Werte zum Stichtag, regelmäßige Zahlungen.
- `accounts-ledger`: Konten, Buchungen, Umbuchungen, Barkasse, Korrekturen.
- `bank-import`: Formate, Vorschau, Doppelte, Lücken, Rücknahme, Spaltenzuordnung.
- `receipts-statements`: Belege, Nummern, Original-Kontoauszüge, Abdeckung.
- `balance-periods`: Bestandsprüfung, Summen, Zeiträume, Übertrag, Sperre.
- `court-papers`: Papiere, Fassungen, PDF, Mappe.
- `case-data-protection`: Trennung, Export, Löschung, Information der betreuten Person, Grenzen der Aussagen.
- `agent-access`: Schalter, erlaubte Vorschläge, Vorbehalt der Person.
- `public-site-demo`: Landingpage, Sprachen, Demo.

### Modified Capabilities

- `auth`: zweiter Faktor empfohlen statt Pflicht, Bestätigung wichtiger Aktionen auch mit Passwort oder Anbieter.
- `roles-and-audit`: Module und Namen der eingebauten Rollen.
- `platform`: Navigation, untere Leiste, Übersicht.
- `documents`: Verschlüsselung im Dateispeicher, weitere Upload-Routen.
- `gdpr`: Anonymisierung und Auskunft umfassen die Betreuung.

## Impact

- **Modulrechte:** neue Module `guardianships`, `ledger`, `filings`. `admin` (Betreuer:in) schreibt überall, `staff` (Mithilfe) schreibt in `guardianships` und `ledger` und liest `filings`, `reader` (Lesezugriff) liest `guardianships` und `ledger`, keine Papiere. Ein zweiter Faktor ist dringend empfohlen, aber für kein Modul und keine Rolle Pflicht (`MFA_MODULES` ist leer); wichtige Aktionen verlangen eine frische Bestätigung.
- **Audit-Ereignisse** (in der Transaktion des Schreibvorgangs): `guardianship.*`, `duty.*`, `contact.*`, `account.*`, `entry.*`, `transfer.*`, `period.*`, `import.previewed|committed|undone`, `receipt.*`, `statement.*`, `asset.*`, `regular_item.*`, `filing.created|updated|finalised|reopened|submitted|corrected|deleted`, `export.guardianship`, `export.filing_pack`, `betreuung_settings.updated`; vollständige Liste in design.md § 2.
- **DSGVO:** Neu sind Gesundheits-, Geld- und Gerichtsdaten der betreuten Person sowie Namen Dritter in Buchungen und Belegen. Art.-15-Export: alle neuen Tabellen und Dateien über die Betreuungen der Person. Anonymisierung: löscht die Betreuung mit allen Zeilen und Dateien und leert die Werte im Audit-Protokoll; gesperrt, solange die Betreuung nicht abgeschlossen ist. Keine Inhalte in Server-Protokollen und E-Mails.
- **Code:** Migrationen `1000` bis `1003`, `src/server/betreuung/`, `src/server/routes/betreuung/`, `src/server/pdf/papers/`, `src/shared/betreuung/`, `src/web/pages/betreuung/`, `src/landing/`, `plugins/openbetreuung/`; Änderungen an gemeinsamen Dateien macht nur die Grundlagen-Lane (design.md § 7).
- **Abhängigkeiten:** nur zwei Schriften, `@fontsource-variable/besley` und `@fontsource-variable/ibm-plex-sans` (SIL OFL 1.1); dafür entfallen `@fontsource-variable/source-sans-3` und `@fontsource/barlow-semi-condensed`. `source-sans` bleibt für die PDF.
