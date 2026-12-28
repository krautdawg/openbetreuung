![OpenBetreuung: Damit die Rechnung fürs Betreuungsgericht aufgeht. Rechts ein Girokonto mit Bestand, Einnahmen und Ausgaben, unter dem Endbestand zwei Striche und der Satz: Stimmt mit dem Kontoauszug. Erfundene Zahlen.](assets/banner-light.png)

# OpenBetreuung für Claude Code: Monat prüfen, Jahresbericht entwerfen

Das Plugin verbindet Claude Code mit Deiner Installation von OpenBetreuung, der quelloffenen App für ehrenamtliche rechtliche Betreuerinnen und Betreuer. Claude liest die Konten, erklärt Differenzen und schlägt Einträge vor. Bestätigen, unterschreiben und einreichen bleibt bei Dir.

[Demo](https://openbetreuung.saas-killer.de/app/anmelden) · [Anleitung](../../docs/anleitung.md) · [Quellcode](https://github.com/krautdawg/openbetreuung) · [Datenschutz](#datenschutz) · [English](#english)

## So sieht das aus

Nachgestellt mit erfundenen Zahlen:

```text
> /openbetreuung:monat-abschliessen

Girokonto: Es fehlen 12,50 €.
  Ausgerechnet     3.253,22 €
  Laut Bank        3.240,72 €
  Mögliche Ursache: Apotheke am Markt, 30.11., 12,50 €. In der Bankdatei stand sie noch als vorgemerkt.

Soll ich diese Buchung vorschlagen? Bestätigen musst Du sie in der App unter „Zu bestätigen“.
```

## Installieren

Vorher einschalten: Betreuungen sind für Assistenten gesperrt, bis ein Admin den Zugriff unter **Angaben zur Betreuung → Zugriff für KI-Agenten** einschaltet. In der Demo ist er an.

**Claude Code**

```text
/plugin install openbetreuung --marketplace krautdawg/openbetreuung
```

In älteren Versionen mit zwei Befehlen im Terminal:

```sh
claude plugin marketplace add krautdawg/openbetreuung
claude plugin install openbetreuung@openbetreuung
```

Claude Code fragt nach der Adresse Deiner Installation (ohne `/mcp`). Zum Ausprobieren nimmst Du die Demo `https://openbetreuung.saas-killer.de`. Beim ersten Aufruf öffnet sich der Browser: anmelden, auswählen, was der Assistent darf, erlauben.

**Codex** (nur die Werkzeuge, ohne die drei Aufgaben)

```sh
codex mcp add openbetreuung --url https://<deine-instanz>/mcp
```

**Claude Desktop, claude.ai und andere MCP-Clients:** Adresse `https://<deine-instanz>/mcp`, Schritte in [docs/agents.md](../../docs/agents.md).

## Drei Aufgaben

| Aufgabe | Was passiert |
|---|---|
| `/openbetreuung:monat-abschliessen` | Prüft jedes Konto gegen den Bestand der Bank, erklärt Differenzen und schlägt fehlende Buchungen vor |
| `/openbetreuung:jahresbericht-entwerfen` | Fragt Dich Punkt für Punkt ab und schreibt den Entwurf mit Deinen Worten |
| `/openbetreuung:stand-erklaeren` | Sagt in wenigen Sätzen, was stimmt, was fehlt und welche Frist als Nächstes kommt |

## Werkzeuge des MCP-Servers

| Werkzeug | Was es tut |
|---|---|
| `search_operations` | Sucht unter allem, was Dein Zugang erlaubt |
| `describe_operation` | Zeigt, welche Angaben eine Operation braucht |
| `call_operation` | Führt sie aus |

Sind höchstens 60 Operationen sichtbar, bekommt der Assistent sie direkt als einzelne Werkzeuge. Alle Operationen: [docs/tools.md](../../docs/tools.md)

## So arbeitet es

- **Es schlägt vor.** Eine vorgeschlagene Buchung zählt erst, wenn Du sie in der App bestätigst.
- **Es darf höchstens, was Du darfst.** Auf Wunsch weniger: Beim Verbinden wählst Du „Nur lesen“ oder „Lesen und ändern“.
- **Nur Du schließt ab.** Papiere fertigstellen, einreichen und Betreuungen löschen kann kein Assistent.
- **Kein Token in einer Datei des Plugins.** Du meldest Dich im Browser an.
- **Jeder Aufruf steht im Protokoll** unter Einstellungen → Agenten. Dort trennst Du die Verbindung.

## Datenschutz

Das Plugin selbst schickt nichts an andere und sammelt nichts. Claude Code spricht mit der Installation, die Du nennst. Was der Assistent dort liest, geht an seinen Anbieter, und das sind Daten der betreuten Person, oft auch über ihre Gesundheit. Schalte den Zugriff nur ein, wenn Du das verantworten kannst.

## Fragen

**Brauche ich eine eigene Installation?** Für echte Daten ja. [So richtest Du sie ein.](../../README.md#selbst-betreiben) Eine gehostete Ausgabe ist geplant und noch nicht buchbar.

**Kann Claude meine Bankdatei einlesen?** Nein. Bankdateien und Belege lädst Du in der App hoch.

**Berät Claude mich rechtlich?** Das soll es nicht. Beratung im Einzelfall geben Betreuungsgericht, Betreuungsbehörde und Betreuungsvereine, kostenlos.

**Was kostet das Plugin?** Nichts. Du brauchst ein eigenes Konto für Claude oder einen anderen Assistenten.

## Entwickeln

```sh
claude plugin validate --strict plugins/openbetreuung
npx vitest run tests/plugin.test.ts
```

Einrichtung und Regeln: [README](../../README.md#entwickeln), [AGENTS.md](../../AGENTS.md)

## English

The plugin connects Claude Code to your installation of OpenBetreuung, the open-source app for volunteer legal guardians (ehrenamtliche Betreuer) in Germany. Claude reads the accounts, explains differences and proposes entries. Confirming, signing and handing in stay with you.

[Demo](https://openbetreuung.saas-killer.com/app/anmelden) · [User guide](../../docs/guide.md) · [Connecting agents](../../docs/agents.md#english) · [Privacy](#privacy)

| Task | What happens |
|---|---|
| `/openbetreuung:monat-abschliessen` | Close the month: checks each account against the balance of the bank, explains differences and proposes missing bookings |
| `/openbetreuung:jahresbericht-entwerfen` | Draft the yearly report: asks you point by point and writes the draft in your words (in German, for the court) |
| `/openbetreuung:stand-erklaeren` | Explain where things stand: what matches, what is missing and which deadline is next |

**Install** with the commands above. Claude Code asks for the address of your installation (without `/mcp`); to try it, use the demo `https://openbetreuung.saas-killer.com`. On the first call your browser opens: sign in, choose what the assistant may do, allow.

**Switch it on first:** guardianships are closed to assistants until an admin switches access on under **Details of the guardianship → Access for AI agents**. In the demo it is on.

**Limits:** the assistant proposes. Only you can confirm, finish papers, hand them in and delete, in the app. It cannot upload bank files or receipts. It gives no advice on the single case; the guardianship court, the authority (Betreuungsbehörde) and the associations (Betreuungsvereine) do that free of charge.

### Privacy

The plugin itself sends nothing to anyone else and collects nothing. Claude Code talks to the installation you name. What the assistant reads there goes to its provider, and it is data of the person you care for, often about their health too. Every call is listed under Settings → Agents, where you disconnect it.

## Über das Projekt · About

OpenBetreuung ist ein Projekt von SaaS Killer, einer Marke von KI Katapult. Kein Angebot eines Gerichts oder einer Behörde und nicht mit Anthropic oder OpenAI verbunden. OpenBetreuung is a project of SaaS Killer, a brand of KI Katapult. It is not run by a court or an authority and not affiliated with Anthropic or OpenAI. Claude, Claude Code and Codex are names of their owners.

[AGPL-3.0-only](../../LICENSE) · [Impressum · Legal notice](https://saas-killer.com/de/impressum) · [Sicherheitslücke melden · Report a vulnerability](../../SECURITY.md)
