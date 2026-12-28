# Werkzeuge des MCP-Servers · Tools of the MCP server

103 Operationen kann ein KI-Assistent höchstens aufrufen, jede mit den Rechten der Person, die ihn verbunden hat. Was ein Mensch frisch bestätigen muss, lehnt der Server trotzdem ab (`person-required`, `step-up-required`). Bei mehr als 60 sichtbaren Operationen bekommt er stattdessen `search_operations`, `describe_operation` und `call_operation`. Ein- und Ausgaben im Einzelnen: `/api/docs` jeder Installation. Einrichten: [agents.md](agents.md).

An AI assistant can call at most these 103 operations, each with the rights of the person who connected it. Actions a person must confirm afresh are still refused. The descriptions are in German, as the server sends them. Setup: [agents.md](agents.md#english).

Erzeugt mit `npm run docs`, nicht von Hand ändern. Generated, do not edit.

## auth

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getAuthMe` | Das angemeldete Konto mit seinen effektiven Rechten (GET /auth/me) |  |
| `getSettingsOidc` | Einstellungen der Anmeldung über das Organisations-Konto (ohne Geheimnis) (GET /settings/oidc) |  |
| `putSettingsOidc` | Anmeldung über das Organisations-Konto einrichten (Issuer, Client-ID, Client-Secret) (PUT /settings/oidc) | ja · yes |

## organization

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getOrganization` | Stammdaten der Organisation (ETag für If-Match); braucht settings:read (GET /organization) |  |
| `patchOrganization` | Stammdaten der Organisation ändern (PATCH /organization) | ja · yes |

## persons

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getPersons` | Personen suchen und auflisten (Name, E-Mail, Ort) (GET /persons) |  |
| `postPersons` | Person anlegen (POST /persons) | ja · yes |
| `getPersonsId` | Eine Person (ETag für If-Match) (GET /persons/{id}) |  |
| `patchPersonsId` | Person ändern (mit If-Match) (PATCH /persons/{id}) | ja · yes |
| `postPersonsIdArchive` | Person archivieren (bleibt erhalten, erscheint nicht mehr in Listen) (POST /persons/{id}/archive) | ja · yes |
| `postPersonsIdUnarchive` | Person aus dem Archiv zurückholen (POST /persons/{id}/unarchive) | ja · yes |
| `postLetters` | Brief an eine oder mehrere Personen als PDF (DIN 5008, nach PLZ sortiert, für den Duplexdruck) (POST /letters) | ja · yes |
| `getCustomFields` | Eigene Felder (sensible nur mit Schreibrecht auf Personen) (GET /custom-fields) |  |
| `postCustomFields` | Eigenes Feld anlegen (POST /custom-fields) | ja · yes |
| `patchCustomFieldsId` | Eigenes Feld ändern (der Typ ist fest, sobald Werte existieren) (PATCH /custom-fields/{id}) | ja · yes |
| `deleteCustomFieldsId` | Eigenes Feld löschen; mit Werten nur, wenn der Name zur Bestätigung eingegeben wird (DELETE /custom-fields/{id}) | ja · yes |
| `getPersonViews` | Gespeicherte Ansichten der Personenliste (eigene und mit Deiner Rolle geteilte) (GET /person-views) |  |
| `postPersonViews` | Ansicht speichern (privat oder für eine Rolle) (POST /person-views) | ja · yes |
| `deletePersonViewsId` | Ansicht löschen (eigene, oder geteilte mit Einstellungsrechten) (DELETE /person-views/{id}) | ja · yes |

## guardianships

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianships` | Alle Betreuungen mit nächster Frist und Stand der Bestandsprüfung (GET /guardianships) |  |
| `getGuardianshipsId` | Eine Betreuung mit allen Angaben, geschuldeten Papieren und Stand der Einrichtung (GET /guardianships/{id}) |  |
| `getGuardianshipsIdOverview` | Übersicht: Summen des laufenden Zeitraums, Stand je Konto, nächste Fristen, Papiere, offene Arbeit (GET /guardianships/{id}/overview) |  |

## duties

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdDuties` | Fristen mit Quelle und Herkunft (GET /guardianships/{id}/duties) |  |
| `getBetreuungSettings` | Einstellungen: Zugriff für Agenten, Erinnerungen (GET /betreuung-settings) |  |

## contacts

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdContacts` | Kontakte mit der betreuten Person (GET /guardianships/{id}/contacts) |  |
| `postGuardianshipsIdContacts` | Kontakt eintragen; von einem Agenten als Vorschlag (POST /guardianships/{id}/contacts) | ja · yes |
| `patchGuardianshipsIdContactsContactId` | Kontakt ändern (If-Match); ein Agent nur seinen offenen Vorschlag (PATCH /guardianships/{id}/contacts/{contactId}) | ja · yes |

## accounts

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdAccounts` | Konten mit Bestand und Anteil an einem Tag (GET /guardianships/{id}/accounts) |  |
| `getGuardianshipsIdAccountsAccountId` | Ein Konto (GET /guardianships/{id}/accounts/{accountId}) |  |
| `getGuardianshipsIdBalanceCheck` | Bestandsprüfung: errechnet und laut Bank, je Konto, mit wahrscheinlichen Ursachen einer Abweichung (GET /guardianships/{id}/balance-check) |  |

## entries

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdEntries` | Buchungen mit laufendem Bestand (GET /guardianships/{id}/entries) |  |
| `postGuardianshipsIdEntries` | Buchung eintragen; von einem Agenten als Vorschlag (POST /guardianships/{id}/entries) | ja · yes |
| `getGuardianshipsIdEntriesEntryId` | Eine Buchung mit Bankzeile, Belegen und Verlauf (GET /guardianships/{id}/entries/{entryId}) |  |
| `patchGuardianshipsIdEntriesEntryId` | Buchung ergänzen (If-Match); Tag, Betrag und Text nur bei einem offenen Vorschlag (PATCH /guardianships/{id}/entries/{entryId}) | ja · yes |
| `deleteGuardianshipsIdEntriesEntryId` | Vorgeschlagene Buchung löschen (DELETE /guardianships/{id}/entries/{entryId}) | ja · yes |
| `getGuardianshipsIdTransfersSuggestions` | Buchungen, die nach einer Umbuchung aussehen (GET /guardianships/{id}/transfers/suggestions) |  |

## periods

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdPeriods` | Zeiträume mit Summen und Sperre (GET /guardianships/{id}/periods) |  |

## imports

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdImports` | Importe (GET /guardianships/{id}/imports) |  |
| `getGuardianshipsIdImportsImportId` | Ein Import, als Vorschau mit Zeilen oder abgeschlossen (GET /guardianships/{id}/imports/{importId}) |  |

## receipts

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdReceipts` | Belege (GET /guardianships/{id}/receipts) |  |

## statements

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdStatements` | Kontoauszüge und eingetragene Bestände (GET /guardianships/{id}/statements) |  |
| `getGuardianshipsIdStatementsCoverage` | Tage eines Zeitraums ohne Kontoauszug, je Konto (GET /guardianships/{id}/statements/coverage) |  |

## assets

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdAssets` | Vermögen und Schulden an einem Tag, in der Reihenfolge des Vermögensverzeichnisses (ohne Tag: alle Einträge, Summe von heute) (GET /guardianships/{id}/assets) |  |
| `getGuardianshipsIdRegularItems` | Regelmäßige Einnahmen und Ausgaben mit Monatssummen (ohne Tag: alle Einträge, Summen von heute) (GET /guardianships/{id}/regular-items) |  |

## filings

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getGuardianshipsIdFilings` | Papiere, je Papier die neueste Fassung (GET /guardianships/{id}/filings) |  |
| `postGuardianshipsIdFilings` | Papier als Entwurf beginnen; 409 `not-owed`, wenn es nach den Angaben nicht geschuldet ist (POST /guardianships/{id}/filings) | ja · yes |
| `getGuardianshipsIdFilingsFilingId` | Ein Papier mit Inhalt, Zahlen und offenen Punkten (GET /guardianships/{id}/filings/{filingId}) |  |
| `patchGuardianshipsIdFilingsFilingId` | Entwurf bearbeiten (If-Match). Der Inhalt wird als Ganzes ersetzt; bei Agenten nur die gesendeten Felder, und nie Text, den ein Mensch geschrieben hat (PATCH /guardianships/{id}/filings/{filingId}) | ja · yes |

## access

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getRoles` | Rollen (eingebaute und eigene) (GET /roles) |  |
| `postRoles` | Eigene Rolle anlegen (z. B. als Kopie einer eingebauten) (POST /roles) | ja · yes |
| `patchRolesId` | Eigene Rolle ändern: Name, Rechte, ausgeblendete Felder (PATCH /roles/{id}) | ja · yes |
| `deleteRolesId` | Eigene Rolle löschen (nur solange sie niemandem zugewiesen ist) (DELETE /roles/{id}) | ja · yes |
| `getUsers` | Zugänge zur Verwaltung (GET /users) |  |
| `postUsers` | Zugang anlegen und Einladungslink erzeugen (Link wird nur einmal angezeigt) (POST /users) | ja · yes |
| `postUsersIdInvite` | Neuen Einladungslink erzeugen (der alte wird ungültig) (POST /users/{id}/invite) | ja · yes |
| `postUsersIdTotpReset` | Zweiten Faktor eines Zugangs zurücksetzen (Authenticator-App, Passkeys, Wiederherstellungscodes); beendet seine Anmeldungen (POST /users/{id}/totp/reset) | ja · yes |
| `patchUsersId` | Zugang ändern: Name, sperren/entsperren, Rollen (PATCH /users/{id}) | ja · yes |
| `getUsersIdPermissions` | Effektive Rechte eines Zugangs prüfen (GET /users/{id}/permissions) |  |
| `getApiTokens` | API-Schlüssel (GET /api-tokens) |  |
| `postApiTokens` | API-Schlüssel mit einer Rolle erstellen (wird nur einmal angezeigt) (POST /api-tokens) | ja · yes |
| `postApiTokensIdRevoke` | API-Schlüssel widerrufen (POST /api-tokens/{id}/revoke) | ja · yes |
| `getAuditEvents` | Änderungsprotokoll (neueste zuerst) (GET /audit-events) |  |

## system

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getOverviewCounts` | Wartende Arbeit für Übersicht und Navigation; null, wo der Zugang das Modul nicht lesen darf. Mit `guardianshipId` auch die Zahlen dieser Betreuung (GET /overview/counts) |  |
| `getJobs` | Eigene Hintergrundaufgaben: laufende und die der letzten 24 Stunden (GET /jobs) |  |
| `getJobsId` | Eine Hintergrundaufgabe (GET /jobs/{id}) |  |
| `getWebhooks` | Webhooks mit Zustellstatistik (GET /webhooks) |  |
| `postWebhooks` | Webhook anlegen; das Signatur-Geheimnis wird nur jetzt angezeigt. Nutzlast: id, event, entityType, entityId, occurredAt (Details über die API); Kopfzeilen X-OpenApp-Signature (sha256=HMAC des Zeitstempels, Punkt und Body), X-OpenApp-Timestamp (POST /webhooks) | ja · yes |
| `patchWebhooksId` | Webhook ein- oder ausschalten, Themen ändern (PATCH /webhooks/{id}) | ja · yes |
| `deleteWebhooksId` | Webhook löschen (mit seinen Zustellungen) (DELETE /webhooks/{id}) | ja · yes |
| `getWebhooksIdDeliveries` | Letzte 50 Zustellungen eines Webhooks (GET /webhooks/{id}/deliveries) |  |
| `postWebhooksIdTest` | Testereignis „webhook.test“ in die Warteschlange stellen (POST /webhooks/{id}/test) | ja · yes |

## communication

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `postMessagesRecipients` | Empfänger:innen ermitteln (mit Ausschlüssen und Gründen) (POST /messages/recipients) | ja · yes |
| `postMessagesPreview` | Betreff und Text für eine Person einsetzen (POST /messages/preview) | ja · yes |
| `postMessages` | E-Mail an die Empfänger:innen senden (über die Warteschlange) (POST /messages) | ja · yes |
| `getMessages` | Versendete E-Mails (GET /messages) |  |
| `getMailTemplates` | Vorlagen: eigene und System-Texte (Einladung, Passwort zurücksetzen) (GET /mail-templates) |  |
| `postMailTemplates` | Eigene Vorlage anlegen (POST /mail-templates) | ja · yes |
| `putMailTemplatesId` | Vorlage oder System-Text ändern (PUT /mail-templates/{id}) | ja · yes |
| `deleteMailTemplatesId` | Vorlage löschen; bei System-Texten gilt danach wieder der Standardtext (DELETE /mail-templates/{id}) | ja · yes |
| `postDeliveriesIdBounce` | Zustellung von Hand als unzustellbar markieren (sperrt die Adresse) (POST /deliveries/{id}/bounce) | ja · yes |
| `postMailUnblock` | Gesperrte Adresse wieder freigeben (z. B. nachdem das Postfach korrigiert ist); Abmeldungen bleiben bestehen (POST /mail/unblock) | ja · yes |
| `getMessagesStatus` | Ob der Versand gerade pausiert ist (und warum) (GET /messages/status) |  |
| `getMessagesId` | Nachricht mit Zustellprotokoll (GET /messages/{id}) |  |
| `getPersonsIdDeliveries` | E-Mails an eine Person (GET /persons/{id}/deliveries) |  |
| `postMailTest` | Test-E-Mail an Dich selbst schicken (prüft die SMTP-Einstellungen, mit SPF- und DMARC-Hinweisen) (POST /mail/test) | ja · yes |
| `postMailResume` | Angehaltenen Versand fortsetzen (nachdem die SMTP-Einstellungen stimmen) (POST /mail/resume) | ja · yes |

## documents

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getFolders` | Alle Ordner (GET /folders) |  |
| `postFolders` | Ordner anlegen (POST /folders) | ja · yes |
| `patchFoldersId` | Ordner umbenennen oder verschieben (PATCH /folders/{id}) | ja · yes |
| `deleteFoldersId` | Leeren Ordner löschen (DELETE /folders/{id}) | ja · yes |
| `patchFilesId` | Datei umbenennen, verschieben, Aufbewahrung oder Sperre ändern (gilt für alle Fassungen) (PATCH /files/{id}) | ja · yes |
| `deleteFilesId` | Datei mit allen Fassungen löschen (nicht bei Sperre oder laufender Aufbewahrungsfrist) (DELETE /files/{id}) | ja · yes |

## privacy

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getPersonsIdPrivacy` | Datenschutz einer Person: Einwilligungen, Löschsperre, was eine Anonymisierung verhindert (GET /persons/{id}/privacy) |  |
| `postPersonsIdConsents` | Einwilligung erfassen (ersetzt keine laufende für denselben Zweck) (POST /persons/{id}/consents) | ja · yes |
| `postConsentsIdWithdraw` | Einwilligung widerrufen (Zeitpunkt und Weg werden gespeichert) (POST /consents/{id}/withdraw) | ja · yes |
| `putPersonsIdLegalHold` | Löschsperre setzen oder aufheben (blockiert Anonymisierung) (PUT /persons/{id}/legal-hold) | ja · yes |
| `getPrivacyReview` | Archivierte Personen, deren letzte Änderung länger als die Löschfrist zurückliegt (zur Prüfung, nichts wird ohne Klick gelöscht) (GET /privacy/review) |  |
| `putPrivacySettings` | Löschfrist nach der Archivierung (Monate) (PUT /privacy/settings) | ja · yes |

## tasks

| Werkzeug · Tool | Was es tut · What it does | Schreibt · Writes |
|---|---|---|
| `getTasks` | Aufgaben: offen (Standard), meine oder erledigt (GET /tasks) |  |
| `postTasks` | Aufgabe anlegen (die zugewiesene Person bekommt eine E-Mail) (POST /tasks) | ja · yes |
| `getTasksAssignees` | Wem eine Aufgabe gegeben werden kann (aktive Zugänge) (GET /tasks/assignees) |  |
| `patchTasksId` | Aufgabe ändern, zuweisen oder erledigen (PATCH /tasks/{id}) | ja · yes |
| `deleteTasksId` | Aufgabe löschen (Person, die sie angelegt hat, oder Verwaltung) (DELETE /tasks/{id}) | ja · yes |
