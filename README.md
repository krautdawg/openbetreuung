<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="plugins/openbetreuung/assets/banner-compact-dark.png">
  <source media="(max-width: 600px)" srcset="plugins/openbetreuung/assets/banner-compact-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="plugins/openbetreuung/assets/banner-dark.png">
  <img src="plugins/openbetreuung/assets/banner-light.png" alt="OpenBetreuung: Damit die Rechnung fürs Betreuungsgericht aufgeht. Rechts ein Girokonto mit Bestand, Einnahmen und Ausgaben, unter dem Endbestand zwei Striche und der Satz: Stimmt mit dem Kontoauszug. Erfundene Zahlen.">
</picture>

# OpenBetreuung

Quelloffene Web-App für ehrenamtliche rechtliche Betreuerinnen und Betreuer in Deutschland. Sie führt die Konten der betreuten Person, kennt die Fristen und erstellt die Papiere für das Betreuungsgericht. [English summary](#english)

[![Ablauf in 28 Sekunden: Beim Girokonto fehlen 12,50 Euro, die Bankdatei wird eingelesen, zwei Striche zeigen, dass es mit der Bank stimmt, daraus wird die Rechnungslegung. Alle Angaben erfunden.](docs/media/openbetreuung-de.gif)](docs/media/openbetreuung-de.mp4)

**[Demo öffnen](https://openbetreuung.saas-killer.de/app/anmelden)**: zwei erfundene Betreuungen mit einem abgeschlossenen Jahr, ohne Registrierung. Bitte keine echten Daten eintragen. **[Beispiel einer Rechnungslegung (PDF)](src/landing/beispiel-rechnungslegung.pdf)**

## Was die App macht

- **Bestand gegen Kontoauszug.** Ein Strich unter einer Summe heißt: ausgerechnet. Zwei Striche gibt es erst, wenn der Kontoauszug oder das gezählte Bargeld denselben Betrag nennt. Passt etwas nicht, nennt die App den Betrag und mögliche Ursachen.
- **Bankdateien einlesen.** Erst die Vorschau, dann der Eintrag. Schon bekannte Zeilen erkennt sie, bei Zweifeln fragt sie. Ein Import lässt sich zurücknehmen.
- **Belege, Kontoauszüge und Vermögen** an einem Ort. Fehlende Belege und Lücken in den Auszügen stehen als Liste da.
- **Fristen mit Quelle.** Vorschläge sind als Vorschlag gekennzeichnet, ein Termin des Gerichts geht vor. Erinnerungen per E-Mail nennen weder Namen noch Aktenzeichen.
- **Papiere für das Gericht:** Vermögensverzeichnis, Anfangsbericht, Jahresbericht, Rechnungslegung, Vermögensübersicht, Schlussbericht, Schlussrechnung und Schlussmitteilung. Als PDF zum Unterschreiben, dazu eine Mappe mit Belegen und Auszügen. Eine Korrektur wird Fassung 2, Fassung 1 bleibt.
- **Export und Löschung** jeder Betreuung.

Die App reicht nichts ein, hat keine Live-Verbindung zur Bank und rechnet keine Vergütung ab. Sie ist für Ehrenamtliche gemacht, nicht für Berufsbetreuung.

> OpenBetreuung ordnet Deine Angaben und erinnert an Fristen. Es berät nicht im Einzelfall und ersetzt keine Auskunft Deines Betreuungsgerichts. Beratung bekommst Du kostenlos beim Betreuungsgericht, bei der Betreuungsbehörde und bei Betreuungsvereinen. Die Liste der App ist kein Beleg.

**Anleitung:** [docs/anleitung.md](docs/anleitung.md) · **Neu in v0.1.0:** [docs/releases/v0.1.0.md](docs/releases/v0.1.0.md) · **Mitmachen, Fehler melden:** [CONTRIBUTING.md](CONTRIBUTING.md)

## Bankformate

Sparkasse, Volksbank, DKB, ING, Postbank, Commerzbank, comdirect und Tomorrow (CSV, XLSX oder ODS) und CAMT.053 (XML). Mit einem echten Export geprüft ist nur Tomorrow als XLSX. Alle anderen sind **ungeprüft**: getestet mit nachgebauten Dateien. Tabellen anderer Banken ordnest Du Spalte für Spalte zu. PDF-Auszüge sind nur Nachweis, die App liest daraus keine Buchungen. Tabelle und Anleitung für ein weiteres Format: [docs/operations.md](docs/operations.md#bankformate).

## KI-Assistenten (MCP-Server)

[![OpenBetreuung MCP server](https://glama.ai/mcp/servers/krautdawg/openbetreuung/badges/score.svg)](https://glama.ai/mcp/servers/krautdawg/openbetreuung)

OpenBetreuung hat einen MCP-Server unter `/mcp`. Der Zugriff auf Betreuungen ist aus, bis ein Admin ihn einschaltet. Ein Assistent liest dann mit den Rechten der Person, die ihn verbunden hat, und schlägt Buchungen, Kontakte und Entwürfe vor. Bestätigen, abschließen, einreichen und löschen kann nur ein Mensch. Was der Assistent liest, geht an seinen Anbieter. Anleitung: [docs/agents.md](docs/agents.md)

```sh
claude mcp add --transport http openbetreuung https://openbetreuung.saas-killer.de/mcp
```

Für Claude Code gibt es ein Plugin mit drei Aufgaben (Monat abschließen, Jahresbericht entwerfen, Stand erklären): [plugins/openbetreuung/README.md](plugins/openbetreuung/README.md). Alle Werkzeuge: [docs/tools.md](docs/tools.md). Anleitung für einen Chat mit einer KI: [llms.txt](llms.txt)

## Selbst betreiben

```sh
git clone https://github.com/krautdawg/openbetreuung && cd openbetreuung
install -m 600 /dev/null deploy/.env
# in deploy/.env eintragen: DOMAIN, POSTGRES_PASSWORD, DATA_KEY (openssl rand -base64 32), SMTP_URL, MAIL_FROM
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --build
# https://<DOMAIN>/app/ öffnen und die Organisation anlegen
```

Bewahre `DATA_KEY` getrennt von der Datensicherung auf: Ohne ihn sind die gespeicherten Dateien verloren. Alles zu Betrieb, Sicherung und Updates: [docs/operations.md](docs/operations.md). Eine gehostete Ausgabe ist geplant und noch nicht buchbar.

## Entwickeln

Node 24 führt TypeScript direkt aus, Fastify 5 + zod, Kysely + pg auf PostgreSQL 18, React 19 + Vite, CSS mit Tokens, vitest, Playwright, ein Docker-Image.

### Lokal starten

```sh
cp .env.example .env              # Werte prüfen; Geheimnisse nie committen
npm ci
npm run dev                       # startet Postgres und Mailpit (docker compose), migriert, API + Vite
```

App: http://localhost:5173/app/. Landingpage: http://localhost:3400/ (nach `npm run build`). API-Doku: http://localhost:3400/api/docs. Demo-Daten: `DEMO_MODE=true npm run seed:demo` (nur in eine leere Datenbank, Zugänge stehen auf der Anmeldeseite).

### Prüfen

```sh
npm run typecheck
npm run lint
npm test                          # vitest, braucht Postgres (TEST_DATABASE_URL) und Mailpit
npm run test:e2e                  # Playwright, baut und startet die App auf 3401
npm run build && docker build -t openbetreuung .
npx @fission-ai/openspec validate --all --strict
```

Starte immer nur eine Testsuite auf einmal. Regeln im Code: [AGENTS.md](AGENTS.md). Fachlicher Entwurf: `openspec/changes/betreuung-core/`.

## English

[![The flow in 28 seconds: a current account is off by 12.50 euros, the bank file is imported, two lines show that it matches the bank, and the yearly account follows. All data invented.](docs/media/openbetreuung-en.gif)](docs/media/openbetreuung-en.mp4)

OpenBetreuung is an open-source web app for volunteer legal guardians (ehrenamtliche Betreuer) in Germany. It keeps the accounts of the person you care for, knows the deadlines and prepares the papers for the guardianship court (Betreuungsgericht). A sum gets its second stroke only when the bank statement or the counted cash agrees. App, landing page, mails and the guide for agents are in German and English; the papers for the court are in German. [Open the demo](https://openbetreuung.saas-killer.com/app/anmelden) (invented data, no registration). It gives no advice on the single case. Bank files come in as CSV, XLSX, ODS or CAMT.053; only Tomorrow (XLSX) has been tested with a real export, the other formats with rebuilt files. [User guide](docs/guide.md) · [Connecting agents](docs/agents.md#english) · [Plugin for Claude Code](plugins/openbetreuung/README.md#english) · [Release notes](docs/releases/v0.1.0.md#english)

## Lizenz

[AGPL-3.0-only](LICENSE), Herkunft und Schriften in [NOTICE](NOTICE). Aufgebaut auf dem OpenApps-Chassis, abgeleitet aus [OpenVerein](https://github.com/KI-Klub-Werder-e-V/openverein) (`a90c228`, `MODULES.md`).
