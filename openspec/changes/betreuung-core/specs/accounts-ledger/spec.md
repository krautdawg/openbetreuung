## ADDED Requirements

### Requirement: Mehrere Konten
Das System MUSS (SHALL) je Betreuung beliebig viele Konten führen: Giro, Sparen, Festgeld, Barkasse, Barbetragskonto der Einrichtung und andere, jeweils mit Anfangsbestand, Inhaber:in, Anteil und Sperrvermerk (ja, nein, unbekannt). Ein Konto führt entweder nur Bestände oder ab einem festgelegten Tag Buchungen; das Barbetragskonto der Einrichtung führt nur Bestände. Ein Konto, das die betreute Person allein verwaltet (§ 1865 Abs. 3 S. 4 BGB), wird genannt, aber nicht mitgerechnet.

#### Scenario: Ruhendes Sparbuch
- **WHEN** ein Sparbuch im ganzen Zeitraum keine Buchung hat
- **THEN** erscheint es trotzdem mit Anfangs- und Endbestand in der Rechnung

#### Scenario: Buchungen ab einem Stichtag
- **WHEN** ein Konto mit eingereichter Vermögensübersicht zum 31.10. ab dem 1.11. Buchungen führen soll
- **THEN** beginnt es dort mit dem Bestand vom 31.10., und die eingereichte Übersicht bleibt unverändert

#### Scenario: Gemeinschaftskonto wird Einzelkonto
- **WHEN** der Anteil an einem Konto sich nach einer eingereichten Rechnung ändert
- **THEN** endet das alte Konto, und ein neues mit derselben IBAN beginnt am Tag danach

### Requirement: Beträge in ganzen Cent
Das System MUSS (SHALL) Geldbeträge als ganze Cent speichern, übertragen und rechnen und DARF KEINE Gleitkommazahlen für Geld verwenden.

#### Scenario: Viele kleine Beträge
- **WHEN** tausend Buchungen zu 0,10 € summiert werden
- **THEN** ergibt die Summe genau 100,00 €

### Requirement: Umbuchungen als Paar
Das System MUSS (SHALL) eine Umbuchung zwischen eigenen Konten als Ausgabe auf dem einen und Einnahme in gleicher Höhe auf dem anderen Konto führen und beide verbinden. Jede Buchung gehört zu höchstens einem Paar. Fehlt eine Hälfte oder weichen die Tage ab, MUSS das System darauf hinweisen.

#### Scenario: Umbuchung ist neutral
- **WHEN** 2.350,00 € vom Girokonto auf das Sparbuch umgebucht werden
- **THEN** steigen Einnahmen und Ausgaben insgesamt um je 2.350,00 €, und der Gesamtbestand bleibt gleich

#### Scenario: Abweichende Tage
- **WHEN** die Abhebung auf dem Konto am 1.7. steht und in der Barkasse am 20.5.
- **THEN** warnt das System und nimmt eine Erklärung dazu auf

#### Scenario: Unterwegs über den Stichtag
- **WHEN** 500,00 € am 30.10. abgehen, am 2.11. ankommen und das Jahr bis 31.10. schon abgeschlossen ist
- **THEN** lassen sich beide Hälften verbinden, und beide Rechnungen nennen die Umbuchung als unterwegs

### Requirement: Barkasse nie unter null
Das System MUSS (SHALL) jede Änderung ablehnen, nach der die Barkasse an einem Tag im Minus wäre, und den Tag, den fehlenden Betrag und den Weg „Abhebung nachtragen“ nennen.

#### Scenario: Ausgabe ohne Abhebung
- **WHEN** bei 25,00 € in der Kasse eine Ausgabe von 40,00 € eingetragen wird
- **THEN** antwortet die API mit 409 `cash-below-zero` und nennt 15,00 €

### Requirement: Papiere für Bargeld
Das System MUSS (SHALL) zu einer Barauszahlung eine Quittung zum Unterschreiben und zu selbst abgehobenem Geld eine Erklärung der betreuten Person als PDF ausgeben. Das System unterschreibt nie selbst.

#### Scenario: Taschengeld
- **WHEN** zu einer Auszahlung von 50,00 € die Quittung geöffnet wird
- **THEN** enthält das PDF Betrag, Tag, Zweck, Namen und eine leere Unterschriftszeile

### Requirement: Bankzeilen bleiben, wie sie sind
Das System MUSS (SHALL) Tag, Betrag, Gegenseite und Verwendungszweck importierter Buchungen unverändert lassen und die ursprüngliche Zeile aufbewahren; ergänzen lassen sich Erklärung, Kategorie und Beleg.

#### Scenario: Betrag einer Bankzeile ändern
- **WHEN** jemand den Betrag einer importierten Buchung ändern will
- **THEN** antwortet die API mit 409 `entry-fixed`

### Requirement: Korrektur statt Löschung
Das System MUSS (SHALL) eine bestätigte eigene Buchung nur mit Begründung stornieren oder durch eine neue ersetzen; die alte bleibt sichtbar und zählt nicht mehr. Belege gehen auf die neue Buchung über; eine gelöste Umbuchung wird genannt.

#### Scenario: Zahlendreher
- **WHEN** eine Buchung über 45,00 € mit der Begründung „Zahlendreher“ auf 54,00 € korrigiert wird
- **THEN** zählt nur 54,00 €, und beide Buchungen sind mit Begründung in der Historie

### Requirement: Verständliche Beschreibung
Das System MUSS (SHALL) Buchungen mit leerer oder nichtssagender Beschreibung (zum Beispiel nur „Überweisung“) zum Ergänzen auflisten, ohne den Abschluss zu sperren.

#### Scenario: Nur „Überweisung“
- **WHEN** eine Ausgabe nur die Beschreibung „Überweisung“ hat
- **THEN** steht sie in der Liste „Wofür war das?“, bis eine Erklärung ergänzt ist
