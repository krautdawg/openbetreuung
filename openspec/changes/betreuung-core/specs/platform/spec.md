## MODIFIED Requirements

### Requirement: Gruppierte Navigation mit Zahlen offener Arbeit
Das System MUSS (SHALL) in der Leiste oben den Namen der betreuten Person mit Wechsel zu anderen Betreuungen zeigen, dann Übersicht, Buchungen, Belege, Vermögen, Fristen, Kontakte und Papiere dieser Betreuung und Einstellungen am Fuß; Aufgaben, Personen, Kommunikation und Dokumente erscheinen nicht, ihr Code bleibt. Einträge mit offener Arbeit MÜSSEN die Zahl am rechten Rand zeigen. Die Zahlen MÜSSEN aus einem Endpunkt kommen, `GET /api/v1/overview/counts`, der für Module ohne Leserecht `null` liefert.

#### Scenario: Zahlen folgen den Rechten
- **WHEN** ein Zugang ohne Recht auf Papiere die Zahlen lädt
- **THEN** sind die Zahlen der Papiere `null`, und der Eintrag Papiere fehlt in der Leiste

### Requirement: Untere Leiste auf Telefonen
Das System MUSS (SHALL) unter 1081 px statt der Seitenleiste eine untere Leiste mit Übersicht, Buchungen, Belege, Papiere und Mehr zeigen; Mehr öffnet ein Panel mit allen übrigen Einträgen, sodass jede Route der Leiste erreichbar bleibt.

#### Scenario: Fristen auf dem Telefon
- **WHEN** eine Person auf einem 390 px breiten Bildschirm „Mehr“ tippt
- **THEN** listet ein Panel Vermögen, Fristen, Kontakte und Einstellungen

### Requirement: Übersicht als Liste offener Arbeit
Das System MUSS (SHALL) die Übersicht einer Betreuung mit dem Stand der Bestandsprüfung und „Jetzt dran“ beginnen: je Art offener Arbeit eine Zeile mit dem, was wartet, warum, und einem Link dorthin, wo es erledigt wird (Abweichungen, Vorschläge zum Bestätigen, Buchungen ohne Beleg oder Erklärung, Fristen der nächsten 28 Tage, der empfohlene zweite Faktor, verbleibende Einrichtungsschritte). Wartet nichts, MUSS die Liste das sagen.

#### Scenario: Einrichtung offen
- **WHEN** die erste Betreuer:in direkt nach der Ersteinrichtung die Übersicht öffnet
- **THEN** zeigt sie „Zweiten Faktor einrichten“ mit einem Satz zum Grund, und die Zeile lässt sich um 30 Tage verschieben

#### Scenario: Konto weicht ab
- **WHEN** im laufenden Zeitraum ein Konto um 12,50 € vom Kontoauszug abweicht
- **THEN** steht der Betrag mit dem Kontonamen an erster Stelle und führt zur Klärung
