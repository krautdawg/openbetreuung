## ADDED Requirements

### Requirement: Geführte Einrichtung einer Betreuung
Das System MUSS (SHALL) eine Betreuung mit einer Frage je Schritt anlegen: Person, Beziehung, Vermögenssorge, abweichende Schreiben des Gerichts, Gericht mit Aktenzeichen und Wirksamkeit der Bestellung, Beginn der Buchführung in der App, Konten mit Anfangsbestand. Jede Antwort MUSS sofort gespeichert werden, sodass die Einrichtung jederzeit unterbrochen werden kann. Aktiv wird die Betreuung erst, wenn Beziehung, Vermögenssorge, Wirksamkeit und Beginn der Buchführung feststehen.

#### Scenario: Unterbrochen und fortgesetzt
- **WHEN** jemand nach der dritten Frage den Browser schließt und sich später wieder anmeldet
- **THEN** beginnt die Einrichtung bei der vierten Frage, und die ersten Antworten stehen noch da

#### Scenario: Angaben fehlen
- **WHEN** eine Betreuung ohne Datum der Wirksamkeit aktiviert wird
- **THEN** antwortet die API mit 409 `setup-incomplete` und nennt das fehlende Feld

### Requirement: Zwei Befreiungen getrennt prüfen
Das System MUSS (SHALL) aus den Angaben getrennt ableiten, ob ein Anfangsbericht (§ 1863 Abs. 2 BGB: entfällt bei familiärer Beziehung oder persönlicher Bindung) und ob eine Rechnungslegung (§ 1859 BGB: entfällt bei Verwandten in gerader Linie, Geschwistern, Ehegatten und eingetragenen Lebenspartnern oder durch Anordnung des Gerichts) geschuldet ist. Es MUSS das Ergebnis mit Paragraf und Quelle und mit den Worten „Nach Deinen Angaben“ zeigen.

#### Scenario: Neffe
- **WHEN** ein Neffe mit Vermögenssorge eingerichtet wird
- **THEN** nennt das Ergebnis Vermögensverzeichnis, Jahresbericht und Rechnungslegung, aber keinen Anfangsbericht

#### Scenario: Tochter
- **WHEN** eine Tochter mit Vermögenssorge eingerichtet wird
- **THEN** nennt das Ergebnis Vermögensverzeichnis, Jahresbericht und Vermögensübersicht, aber keine Rechnungslegung

#### Scenario: Keine Vermögenssorge
- **WHEN** der Beschluss keine Vermögenssorge enthält und eine persönliche Bindung besteht
- **THEN** nennt das Ergebnis nur den Jahresbericht

### Requirement: Anordnungen des Gerichts gehen vor
Das System MUSS (SHALL) erlauben, mit Datum festzuhalten, dass das Gericht von der Rechnungslegung befreit hat, die Befreiung aufgehoben hat, einen Anfangsbericht verlangt oder den Abstand der Vermögensübersichten auf bis zu fünf Jahre verlängert hat; ab diesem Tag gilt die Anordnung statt der gesetzlichen Regel.

#### Scenario: Befreiung aufgehoben
- **WHEN** bei einem befreiten Sohn die Aufhebung der Befreiung zum 1. März eingetragen wird
- **THEN** ist für Zeiträume, die danach enden, eine Rechnungslegung statt der Vermögensübersicht fällig
- **AND** bietet das System an, die Buchungen am Tag nach der letzten Vermögensübersicht oder am Tag der Aufhebung zu beginnen
- **AND** setzt es im zweiten Fall den Tag davor als Stichtag, sodass eine Vermögensübersicht die Zeit bis dahin abdeckt

### Requirement: Kurzer Weg für befreite Betreuer:innen
Das System MUSS (SHALL) befreiten Betreuer:innen Konten voreingestellt nur mit Beständen und Nachweisen führen lassen; Buchungen bleiben freiwillig und je Konto einschaltbar.

#### Scenario: Übersicht ohne Buchungen
- **WHEN** eine befreite Tochter zum Stichtag für jedes Konto den Bestand laut Kontoauszug einträgt
- **THEN** lässt sich die Vermögensübersicht ohne eine einzige Buchung abschließen

### Requirement: Übernahme einer laufenden Betreuung
Das System MUSS (SHALL) erlauben, dass die Buchführung in der App später beginnt als die Betreuung; Anfangsbestände sind dann die Endbestände der letzten außerhalb eingereichten Rechnung. Es MUSS fragen, ob das Vermögensverzeichnis eingereicht ist; nur mit dem Tag der Einreichung gilt es als erledigt.

#### Scenario: Seit Jahren Betreuerin
- **WHEN** die Bestellung am 1.5.2021 wirksam wurde und die Buchführung am 1.5.2026 beginnt
- **AND** das Vermögensverzeichnis mit einem Tag der Einreichung angegeben ist
- **THEN** beginnt der erste Zeitraum am 1.5.2026, und das Vermögensverzeichnis gilt als erledigt

#### Scenario: Vermögensverzeichnis fehlt noch
- **WHEN** eine laufende Betreuung übernommen wird und das Vermögensverzeichnis nicht eingereicht ist
- **THEN** beginnt die Buchführung am Tag der Wirksamkeit, und das Vermögensverzeichnis bleibt offen

### Requirement: Mehrere Betreuungen
Das System MUSS (SHALL) mehrere Betreuungen je Zugang führen und auf jeder Seite einer Betreuung den Namen der Person zeigen.

#### Scenario: Wechsel
- **WHEN** jemand von der Betreuung der Mutter zu der des Vaters wechselt
- **THEN** zeigen Kopf, Zahlen, Fristen und Suche nur noch Daten des Vaters

### Requirement: Ende und Wechsel unterscheiden
Das System MUSS (SHALL) das Ende durch Tod oder Aufhebung vom Betreuerwechsel unterscheiden: Im ersten Fall sind Schlussmitteilung (§ 1873 Abs. 1 BGB) und bei Vermögenssorge eine Vermögensübersicht (§ 1872 Abs. 2 BGB) fällig, im zweiten Schlussbericht (§ 1863 Abs. 4 BGB) und Schlussrechnung oder, wenn befreit, Vermögensübersicht (§ 1872 Abs. 3 und 4 BGB). Das Ende MUSS als letzter Stichtag gesetzt werden, und Buchungen nach dem Ende MÜSSEN möglich bleiben.

#### Scenario: Tod der betreuten Person
- **WHEN** als Ende der Tod am 12.3. eingetragen wird
- **THEN** erscheinen Schlussmitteilung und Vermögensübersicht zum 12.3., aber keine Schlussrechnung

### Requirement: Abgeschlossene Betreuung nur lesbar
Das System MUSS (SHALL) eine abgeschlossene Betreuung schreibgeschützt halten, auch auf Datenbankebene; nur Export, Löschung und Wiederöffnen mit Begründung bleiben möglich, denn Erben können später Rechenschaft verlangen (§ 1872 Abs. 1 BGB). Der Abschluss MUSS abgelehnt werden, solange ein Papier oder ein Antrag (Pauschale, Aufwendungen) weder erledigt noch als nicht nötig gekennzeichnet ist.

#### Scenario: Buchung nach dem Abschluss
- **WHEN** nach dem Abschluss eine Buchung angelegt wird
- **THEN** antwortet die API mit 409 `guardianship-closed`

#### Scenario: Schlussmitteilung fehlt
- **WHEN** eine beendete Betreuung ohne eingereichte Schlussmitteilung abgeschlossen werden soll
- **THEN** antwortet die API mit 409 `papers-open` und nennt sie

#### Scenario: Pauschale noch nicht beantragt
- **WHEN** alle Schlusspapiere eingereicht sind, die Aufwandspauschale des letzten Jahres aber offen ist
- **THEN** antwortet die API mit 409 `papers-open` und nennt die Pauschale
