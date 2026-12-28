## ADDED Requirements

### Requirement: Papiere für das Gericht
Das System MUSS (SHALL) Vermögensverzeichnis, Anfangsbericht, Jahresbericht, Rechnungslegung, Vermögensübersicht, Schlussbericht, Schlussrechnung und Schlussmitteilung als deutsche PDF mit Gericht, Aktenzeichen, Person, Betreuer:in, Zeitraum, Versicherung und leerer Unterschriftszeile erzeugen, auch wenn die Oberfläche Englisch ist.

#### Scenario: Englische Oberfläche
- **WHEN** jemand mit englischer Oberfläche den Jahresbericht erzeugt
- **THEN** ist das PDF deutsch, und die Oberfläche erklärt die Abschnitte auf Englisch

### Requirement: Aufbau der Rechnungslegung
Das System MUSS (SHALL) die Rechnungslegung mit Titelblatt (Bestände und Summen insgesamt und je Konto, Kontrollrechnung), Vermögen am Anfang und Ende, einem Blatt je Konto und Barkasse mit Nummer, Tag, Gegenseite, Zweck, Einnahme und Ausgabe sowie einem Belegverzeichnis ausgeben. Jede Seite MUSS den Hinweis tragen, dass die Zusammenstellung kein Beleg ist und Kontoauszüge und Belege beizufügen sind.

#### Scenario: Umbuchung auf beiden Blättern
- **WHEN** eine Rechnung eine Umbuchung enthält
- **THEN** steht sie als Ausgabe auf dem einen und als Einnahme auf dem anderen Kontoblatt

### Requirement: Pflichtpunkte der Berichte
Das System MUSS (SHALL) in Berichten die Punkte des § 1863 BGB als feste Überschriften führen, leere Pflichtpunkte melden und festhalten, wann der Jahresbericht mit der betreuten Person besprochen wurde oder aus welchem der beiden gesetzlichen Gründe nicht (§ 1863 Abs. 3 S. 2). Pflicht sind im Anfangsbericht die Punkte des Absatzes 1, im Jahresbericht Absatz 3 Nr. 1, 2, 3 und 5, im Schlussbericht Nr. 1, 2 und 5 mit den Änderungen seit dem letzten Jahresbericht und der Herausgabe von Vermögen und Unterlagen.

#### Scenario: Sicht der betreuten Person fehlt
- **WHEN** der Punkt zur Sicht der betreuten Person leer ist
- **THEN** lässt sich der Jahresbericht nur als Entwurf ausgeben

#### Scenario: Schlussbericht nach einem Wechsel
- **WHEN** im Schlussbericht die Angabe zur Herausgabe fehlt
- **THEN** lässt er sich nur als Entwurf ausgeben, und nach der weiteren Erforderlichkeit der Betreuung wird nicht gefragt

### Requirement: Zeitraum der Schlusspapiere
Das System MUSS (SHALL) die Schlussrechnung am Tag nach der letzten eingereichten Rechnung beginnen lassen (§ 1872 Abs. 3 BGB) und den Schlussbericht am Tag nach dem letzten eingereichten Jahresbericht (§ 1863 Abs. 4 BGB), auch über mehrere Stichtage hinweg. Schlussrechnung und Vermögensübersicht MÜSSEN nach einem Betreuerwechsel „Ende des Amtes“ nennen, nach Tod oder Aufhebung „Ende der Betreuung“: Beim Wechsel läuft die Betreuung weiter.

#### Scenario: Letztes Jahr noch nicht abgerechnet
- **WHEN** das Amt am 15.2.2027 durch Wechsel endet und die letzte Rechnung bis 31.10.2025 eingereicht ist
- **THEN** umfasst die Schlussrechnung den 1.11.2025 bis 15.2.2027

### Requirement: Selbst verwaltetes Geld
Das System MUSS (SHALL) Konten, die die betreute Person allein verwaltet, in der Rechnung nennen und den Abschluss sperren, bis die Erklärung der Person oder die eigene Versicherung der Betreuer:in festgehalten ist (§ 1865 Abs. 3 S. 4 und 5 BGB). Die eigene Versicherung MUSS an Eides statt mit eigener Unterschriftszeile gedruckt werden.

#### Scenario: Erklärung fehlt
- **WHEN** ein selbst verwaltetes Konto ohne Erklärung und ohne Versicherung besteht
- **THEN** nennt der Abschluss dieses Konto als offenen Punkt

### Requirement: Ohne Übereinstimmung nur ein Entwurf
Das System MUSS (SHALL) den Abschluss einer Rechnung ablehnen, solange ein Konto abweicht, ein Bestand fehlt, ein Konto im Zeitraum keine Buchungen führt (außer dem Barbetragskonto der Einrichtung), Vorschläge offen sind, ein früheres geschuldetes Papier, dessen Korrektur oder das Vermögensverzeichnis offen ist, der Anfangsbestand vom gedruckten Endbestand des Papiers davor abweicht oder der Zeitraum noch läuft. Ein Entwurf MUSS auf jeder Seite „ENTWURF“ tragen. Warnungen MÜSSEN einzeln bestätigt werden und sperren nicht.

#### Scenario: Abweichung von einem Cent
- **WHEN** ein Konto um 0,01 € abweicht
- **THEN** antwortet der Abschluss mit 409 `paper-blocked` und nennt Konto und Betrag

### Requirement: Fassungen
Das System MUSS (SHALL) ein abgeschlossenes Papier mit allen Zahlen und dem SHA-256 seiner PDF unveränderlich speichern und nach der Einreichung nur durch eine neue Fassung mit Begründung korrigieren. Die eingereichte Fassung bleibt lesbar. Vor der Einreichung lässt es sich wieder öffnen.

#### Scenario: Korrektur nach der Einreichung
- **WHEN** zu einer eingereichten Rechnung mit der Begründung „Beleg vergessen“ eine Korrektur beginnt
- **THEN** entsteht Fassung 2 als Entwurf, nur dieser Zeitraum ist wieder offen, und Fassung 1 bleibt unverändert abrufbar

#### Scenario: Folgejahr passt nicht mehr
- **WHEN** die Korrektur den Endbestand ändert und das Folgejahr schon eingereicht ist
- **THEN** ist die Rechnung des Folgejahrs als „überholt“ gekennzeichnet

### Requirement: Einreichung festhalten
Das System MUSS (SHALL) Tag und Weg der Einreichung speichern und die Frist damit erledigen; ein Nachweis lässt sich auch danach ergänzen. Es sendet selbst nichts an ein Gericht.

#### Scenario: Per Post
- **WHEN** „am 20.1. per Post“ festgehalten wird
- **THEN** ist die Frist erledigt, und das Papier gilt als eingereicht

### Requirement: Mappe
Das System MUSS (SHALL) zu einem abgeschlossenen Papier eine Mappe als ZIP erstellen: das Papier, die nummerierten Belege mit Verzeichnis, die Original-Kontoauszüge unverändert und die Kontoblätter als Tabelle. Die fertige Mappe MUSS sich beim Papier herunterladen lassen.

#### Scenario: Geschützte PDF
- **WHEN** ein Beleg eine geschützte PDF ist, die sich nicht einfügen lässt
- **THEN** enthält das Beleg-PDF an dieser Stelle eine Seite mit Nummer und Dateiname, und die Datei liegt einzeln in der Mappe
