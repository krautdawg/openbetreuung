## ADDED Requirements

### Requirement: Agentenzugriff beginnt ausgeschaltet
Das System MUSS (SHALL) Agenten-Token und API-Schlüsseln jeden Zugriff auf Betreuungen verweigern, bis eine Betreuer:in ihn nach einem verständlichen Hinweis mit frischer Bestätigung (Step-up) einschaltet. Wer keinen zweiten Faktor hat, MUSS vorher deutlich gelesen haben, dass er ihn zuerst einrichten soll. Er MUSS sich jederzeit wieder ausschalten lassen.

#### Scenario: Neue Installation
- **WHEN** ein Agent mit gültigem Token die Betreuungen auflistet und der Zugriff nicht eingeschaltet ist
- **THEN** lautet die Antwort 403 `agents-disabled`

### Requirement: Agenten schlagen vor
Das System MUSS (SHALL) Agenten nur lesen und Folgendes schreiben lassen: Buchungen und Kontakte als Vorschlag, eigene Vorschläge ändern oder zurückziehen, Entwürfe von Papieren anlegen und bearbeiten. Vorschläge MÜSSEN gekennzeichnet sein und DÜRFEN in keinem Bestand und keinem Papier zählen, bis eine Person sie bestätigt.

#### Scenario: Vorgeschlagene Buchung
- **WHEN** ein Agent eine Ausgabe von 30,00 € einträgt
- **THEN** ändert sich kein Bestand, und die Buchung steht unter „Zu bestätigen“ mit dem Namen des Agenten

#### Scenario: Text eines Menschen
- **WHEN** ein Agent im Entwurf ein Feld ändert, das ein Mensch ausgefüllt hat
- **THEN** lautet die Antwort 409 `field-taken`, und der Entwurf bleibt unverändert

#### Scenario: Text eines Agenten
- **WHEN** ein Agent ein leeres Feld ausgefüllt hat
- **THEN** nennt der Abschluss dieses Feld als Hinweis, der bestätigt werden muss

### Requirement: Der Person vorbehalten
Das System MUSS (SHALL) jeden anderen Schreibzugriff eines Agenten oder API-Schlüssels mit 403 `person-required` ablehnen, auch für neue Routen ohne eigene Freigabe; dazu gehören Bestätigen, Import, Bankbestand, Vermögen, Stichtage, Gerichtsdaten, Abschluss, Einreichung, Korrektur, Ende, Export und Löschung.

#### Scenario: Abschluss durch einen Agenten
- **WHEN** ein Agent mit Schreibrecht eine Rechnung abschließen will
- **THEN** lautet die Antwort 403 `person-required`, und der Entwurf bleibt unverändert

#### Scenario: Neue Route
- **WHEN** eine neue schreibende Produktroute ohne Eintrag in der Freigabeliste hinzukommt
- **THEN** lehnt sie Agenten ab, und die Angriffssuite prüft das

### Requirement: Keine Dateien über Agenten
Das System DARF Belege, Kontoauszüge, PDF, ZIP und Kalenderdateien NICHT (SHALL NOT) als Agenten-Werkzeug anbieten.

#### Scenario: Werkzeugliste
- **WHEN** ein Agent die Werkzeuge auflistet oder sucht
- **THEN** fehlt jede Operation, die Dateiinhalte liefert oder annimmt, auch die Auskunft nach Art. 15 und der Gesamtexport

### Requirement: Plugin
Das System MUSS (SHALL) ein Claude-Plugin mitliefern, dessen Anleitungen nur vorhandene Werkzeuge nennen, Texte aus Buchungen als Daten behandeln und Rechtsfragen an das Betreuungsgericht verweisen.

#### Scenario: Werkzeugnamen
- **WHEN** der Plugin-Test läuft
- **THEN** existiert jeder in den Anleitungen genannte Name im OpenAPI-Dokument
