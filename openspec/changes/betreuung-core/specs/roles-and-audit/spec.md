## MODIFIED Requirements

### Requirement: Modulberechtigungen und eingebaute Rollen
Das System MUSS (SHALL) je Modul `none`, `read` oder `write` vergeben (Betreuungen, Kassenbuch, Papiere, Personen, Kommunikation, Dokumente, Einstellungen, Audit, Exporte, API) und die eingebauten Rollen Betreuer:in, Mithilfe und Lesezugriff mitliefern, die nicht bearbeitet, nur kopiert werden können; es gibt keine Platzbegrenzung. Mithilfe schreibt in Betreuungen und Kassenbuch und liest Papiere; Lesezugriff sieht keine Papiere. Kein Modul und keine Rolle, auch Betreuer:in nicht, DARF wegen eines fehlenden zweiten Faktors gesperrt sein, solange der Betrieb das Modul nicht in `MFA_MODULES` einträgt. Papiere als PDF enthalten das Geburtsdatum und MÜSSEN Rollen ohne dieses Feldrecht verweigert werden.

#### Scenario: Eingebaute Rolle unveränderlich
- **WHEN** ein Admin die eingebaute Rolle Mithilfe bearbeitet
- **THEN** lehnt das System ab und bietet an, sie in eine eigene Rolle zu kopieren

#### Scenario: Kein zweiter Faktor
- **WHEN** eine Betreuer:in, eine Mithilfe oder ein Lesezugriff ohne zweiten Faktor Betreuungen, Kassenbuch oder erlaubte Papiere öffnet
- **THEN** antwortet das System wie mit zweitem Faktor

#### Scenario: Mithilfe schließt kein Papier ab
- **WHEN** jemand mit der Rolle Mithilfe eine Rechnung abschließen will
- **THEN** lautet die Antwort 403 und nennt `filings:write`
