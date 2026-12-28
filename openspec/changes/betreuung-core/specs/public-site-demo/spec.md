## ADDED Requirements

### Requirement: Landingpage und App
Das System MUSS (SHALL) unter `/` eine Landingpage auf Deutsch und Englisch und unter `/app` die Anwendung ausliefern. Die Landingpage DARF NICHT behaupten, es gebe nichts Kostenloses, das Gericht erkenne die Ausdrucke an oder Kontoauszüge würden ersetzt, und keine erfundenen Zahlen oder Stimmen zeigen. Die Tabelle der Papiere MUSS für nicht befreite Betreuer:innen die Vermögensübersicht zum Ende der Betreuung nennen (§ 1872 Abs. 2 BGB).

#### Scenario: Sprache
- **WHEN** ein Browser mit englischer Sprache `/` öffnet
- **THEN** erscheint die englische Seite, und die deutschen Rechtsbegriffe stehen mit Erklärung daneben

#### Scenario: Wer was einreicht
- **WHEN** jemand die Tabelle „Nicht alle müssen alles einreichen“ liest
- **THEN** steht bei Tante, Nachbar, Freundin für die Vermögensübersicht „nur zum Ende der Betreuung“, und die Quelle nennt § 1872 BGB

### Requirement: Zwei Sprachen in der App
Das System MUSS (SHALL) jeden Oberflächentext, jede Fehlermeldung und jede E-Mail auf Deutsch und Englisch führen; der englische Text erklärt das deutsche Recht und behält den deutschen Fachbegriff bei.

#### Scenario: Fehlender Text
- **WHEN** ein Schlüssel nur in einer Sprache vorhanden ist
- **THEN** schlägt der Katalogtest fehl

### Requirement: Demo mit zwei Betreuungen
Das System MUSS (SHALL) im Demo-Modus eine Betreuung mit Rechnungslegung und eine befreite Betreuung mit erfundenen Daten bereitstellen, darunter ein eingereichtes Jahr, eine Abweichung zum Finden und ein vorbereiteter Import; Tage richten sich nach dem Tag des Zurücksetzens. Export, Löschung, Abschluss einer Betreuung und der Agentenschalter sind in der Demo gesperrt.

#### Scenario: Import in der Demo
- **WHEN** eine Besucher:in den vorbereiteten Import bestätigt
- **THEN** erscheinen die Buchungen, obwohl Uploads in der Demo gesperrt sind
