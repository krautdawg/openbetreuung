## MODIFIED Requirements

### Requirement: Inhaltsadressierter Dateispeicher
Das System MUSS (SHALL) jede Datei unter ihrem SHA-256 mit Größe, MIME-Typ, Originalname, Eigentümer:in, Aufbewahrungsklasse und Legal-Hold-Kennzeichen speichern, identische Bytes nur einmal auf einem lokalen Volume ablegen und die Bytes dort mit dem Datenschlüssel der Installation verschlüsseln. Unverschlüsselte Dateien aus früheren Versionen MÜSSEN lesbar bleiben.

#### Scenario: Deduplizierte Bytes
- **WHEN** dasselbe PDF zweimal hochgeladen wird
- **THEN** werden die Bytes einmal gespeichert und beide Dateieinträge verweisen auf denselben Hash

#### Scenario: Blick auf das Volume
- **WHEN** jemand eine gespeicherte PDF direkt vom Volume liest
- **THEN** sind die Bytes ohne Datenschlüssel nicht lesbar, und der Abruf über die API liefert die ursprünglichen Bytes

### Requirement: Upload als Roh-Bytes
Das System MUSS (SHALL) Uploads als `application/octet-stream` von höchstens 20 MB nur auf den Datei-Routen und den Routen einer Betreuung für Belege, Kontoauszüge, Importdateien und Einreichungsnachweise annehmen, mit Ablageort und Aufbewahrungsklasse (bei Routen einer Betreuung den Angaben zum Beleg oder Auszug) als Query-Parameter und dem Dateinamen im Header `X-File-Name` (prozentkodiertes UTF-8), sodass Namen nie in Anfrage-URLs erscheinen.

#### Scenario: Upload an anderer Stelle abgelehnt
- **WHEN** ein Client `application/octet-stream` an die Personen-Route sendet
- **THEN** wird die Anfrage mit 415 abgelehnt

#### Scenario: Name im Header
- **WHEN** eine Datei "Attest Müller.pdf" mit ihrem Namen in `X-File-Name` hochgeladen wird
- **THEN** wird sie unter diesem Namen gespeichert und die URL enthält keinen Namen

#### Scenario: Beleg nicht über die Dokumentenablage
- **WHEN** jemand die ID eines Belegs über die Routen unter `/api/v1/files` abruft
- **THEN** antwortet die API mit 404
