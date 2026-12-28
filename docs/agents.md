# Agenten verbinden (MCP) · Connecting agents (MCP)

[Deutsch](#deutsch) · [English](#english) · [Für Entwickler:innen](#für-entwicklerinnen)

## Deutsch

Die App hat einen MCP-Server unter `https://<deine-instanz>/mcp`. Ein KI-Assistent wie Claude arbeitet darüber mit Deinem Zugang: Er sieht und darf genau das, was Du siehst und darfst, auf Wunsch weniger. Jeder Aufruf steht unter **Einstellungen → Agenten**.

**Zuerst einschalten.** Betreuungen sind für Agenten gesperrt, bis ein Admin den Zugriff unter **Angaben zur Betreuung** einschaltet; der Schalter gilt für alle Betreuungen der Installation. Was ein Assistent liest, geht an den Anbieter dieses Programms. Es sind Daten eines anderen Menschen, oft auch über seine Gesundheit. Schalte den Zugriff nur ein, wenn Du das verantworten kannst.

Was ein Agent kann: Konten, Buchungen, Fristen, Belegliste und Papiere lesen, eine Differenz erklären, Buchungen und Kontakte **vorschlagen** und an Entwürfen von Papieren schreiben. Vorschläge zählen erst, wenn Du sie unter „Zu bestätigen“ bestätigst.

Was er nicht kann: Vorschläge bestätigen, Papiere fertigstellen oder als eingereicht festhalten, Bankdateien (CSV, XLSX, ODS, CAMT.053) oder Belege hochladen, die Auskunft nach Art. 15, den Gesamtexport oder den Inhalt gespeicherter Dateien holen, Betreuungen beenden oder löschen. Auch nicht: Zugänge, Rollen, API-Schlüssel oder Agenten-Tokens verwalten, wichtige Aktionen ausführen, die Du frisch bestätigen musst. Was ein Agent anlegt oder ändert, trägt Deinen Namen mit dem Zusatz „Agent: …“, auch im Änderungsprotokoll.

### Claude Code

```sh
claude mcp add --transport http openbetreuung https://<deine-instanz>/mcp
```

Beim ersten Aufruf öffnet sich der Browser: Melde Dich an, wähle „Nur lesen“ oder „Lesen und ändern“ und die Gültigkeit, dann **Erlauben**. Bequemer geht es mit dem [Plugin](../plugins/openbetreuung/README.md).

### Claude Desktop und claude.ai

Einstellungen → Konnektoren → **Eigenen Konnektor hinzufügen**. URL: `https://<deine-instanz>/mcp`. Danach **Verbinden**, anmelden, erlauben.

### Skripte und Programme ohne OAuth

Unter **Einstellungen → Agenten → Token für Skripte** erstellst Du ein Token (`ov_pat_…`). Es wird nur einmal angezeigt. Schick es als Kopfzeile `Authorization: Bearer <Token>` an `/mcp` oder an die API (`/api/v1`, Beschreibung unter `/api/docs`). Du kannst es auf „Nur lesen“ und auf bestimmte Bereiche beschränken.

### Trennen

**Einstellungen → Agenten → Trennen** beim jeweiligen Agenten. Das wirkt sofort: Der nächste Aufruf bekommt 401. Ein gesperrter Zugang nimmt alle seine Agenten mit.

### Öffentliche Demo

In der Demo unter `https://openbetreuung.saas-killer.de` ist der Zugriff eingeschaltet. Du kannst mit einem der beiden Demo-Zugänge (Admin oder Mitarbeit) einen Agenten verbinden. Der Zugang gehört allen Besuchern: Jeder sieht die Agenten der anderen und kann sie trennen. Ab dem elften Token fällt das älteste weg, und mit jedem Zurücksetzen der Demo sind alle Tokens weg. Gib keine echten Daten ein.

## English

The app has an MCP server at `https://<your-instance>/mcp`. An AI assistant such as Claude works through it with your account: it sees and may do exactly what you see and may do, or less if you choose. Every call is listed under **Settings → Agents**.

**Switch it on first.** Guardianships are closed to agents until an admin switches access on under **Details** of a guardianship; the switch applies to all guardianships of the installation. What an assistant reads goes to the provider of that program. It is another person's data, often about their health too. Switch it on only if you can answer for that.

What an agent can do: read accounts, bookings, deadlines, the list of receipts and the papers, explain a difference, **propose** bookings and contacts and write on drafts of papers. Proposals count only once you confirm them.

What it cannot do: confirm proposals, finish papers or record them as handed in, upload bank files (CSV, XLSX, ODS, CAMT.053) or receipts, fetch the Art. 15 access report, the full export or the content of stored files, end or delete a guardianship. Nor can it manage accounts, roles, API keys or agent tokens, or take critical actions that you must confirm afresh. What an agent creates or changes carries your name with the note "Agent: …", in the audit log as well.

### Claude Code

```sh
claude mcp add --transport http openbetreuung https://<your-instance>/mcp
```

On first use your browser opens: sign in, choose "Read only" or "Read and change" and how long it is valid, then **Allow**. The [plugin](../plugins/openbetreuung/README.md) does this in one step.

### Claude Desktop and claude.ai

Settings → Connectors → **Add custom connector**. URL: `https://<your-instance>/mcp`. Then **Connect**, sign in, allow.

### Scripts and programs without OAuth

Under **Settings → Agents → Token for scripts** you create a token (`ov_pat_…`). It is shown only once. Send it as the header `Authorization: Bearer <token>` to `/mcp` or to the API (`/api/v1`, described at `/api/docs`). You can limit it to read only and to certain areas.

### Disconnecting

**Settings → Agents → Disconnect** next to the agent. It takes effect at once: the next call gets 401. A locked account takes all its agents with it.

### Public demo

In the demo at `https://openbetreuung.saas-killer.com` access is switched on. You can connect an agent with one of the two demo accounts (Admin or Staff). The account belongs to every visitor: everyone sees the others' agents and can disconnect them. From the eleventh token on the oldest one goes, and every reset of the demo removes all tokens. Do not enter real data.

## Für Entwickler:innen

- `src/server/agents/index.ts`: `registerAgentHooks` (vor dem Actor-Hook: Token auflösen, Rate-Limit, Aufrufprotokoll) und `registerAgentEndpoints` (MCP und OAuth); `app.ts` ruft beide.
- `src/server/agents/mcp.ts`: Werkzeuge aus dem OpenAPI-Dokument, eines je `operationId`; über 60 sichtbaren Operationen drei Meta-Werkzeuge (`search_operations`, `describe_operation`, `call_operation`). Jeder Aufruf läuft als interne Anfrage derselben Route mit dem Token, also mit Rechten, Validierung, Idempotenz und Audit.
- `src/server/agents/oauth.ts`: OAuth 2.1 (Metadaten, dynamische Registrierung, PKCE S256, Zustimmung unter `/app/verbinden`, Token nur für `/mcp`).
- `src/server/agents/tokens.ts`: persönliche Tokens `ov_pat_`, OAuth-Tokens `ov_oat_`, höchstens 10 aktive je Zugang, nur der Hash gespeichert, Aufrufe 90 Tage.
- Produktteil in `src/server/policy.ts`: `TAG_MODULES` (API-Tags, die kein Modul sind), `AGENT_WRITES` (die einzigen schreibenden Operationen an Betreuungen, die ein Agent bekommt) und `AGENT_HIDDEN_PATHS` (Pfade, die nie Werkzeug werden). Den Schalter und die Rechte je Betreuung prüft `src/server/betreuung/access.ts`.
- Tests: `tests/agents/`, `tests/betreuung/attacks.test.ts`, E2E `e2e/81-agents.spec.ts`.
