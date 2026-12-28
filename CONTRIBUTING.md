# Mitmachen bei OpenBetreuung

Sicherheitslücken bitte **nicht** als Issue melden, sondern wie in [SECURITY.md](SECURITY.md) beschrieben.

## Du nutzt OpenBetreuung

Schreib ein [Issue](https://github.com/krautdawg/openbetreuung/issues/new/choose): was nicht klappt, was fehlt. Du musst nichts programmieren können.

Bitte poste keine echten Namen, Daten oder Zugangsdaten, auch nicht in Screenshots.

Kennt die App Deine Bank nicht oder liest sie falsch, nimm das Formular [Bankformat](https://github.com/krautdawg/openbetreuung/issues/new?template=bankformat.yml). Häng die Bankdatei selbst nie an, auch nicht geschwärzt.

## Du willst Code beitragen

**Pull Requests von außen nehmen wir im Moment nicht an.** Dafür fehlt noch eine Vereinbarung über die Rechte an Beiträgen. Bis es sie gibt, hilft ein genaues Issue am meisten: was Du tust, was passiert, was passieren soll.

Für Deine eigene Kopie: Du brauchst Node 24 und Docker. Einrichtung und Prüfbefehle stehen im README unter [Lokal starten](README.md#lokal-starten) und [Prüfen](README.md#prüfen), die Regeln im Code in [AGENTS.md](AGENTS.md). Nach einer Änderung an der API führst Du `npm run docs` aus.

## Lizenz

OpenBetreuung steht unter der [AGPL-3.0-only](LICENSE).

## English

Report bugs and wishes as an [issue](https://github.com/krautdawg/openbetreuung/issues/new/choose), in English or German, without real names, data or credentials. Never attach a bank file, not even a redacted one. Report vulnerabilities privately, see [SECURITY.md](SECURITY.md).

We cannot accept pull requests from outside at the moment, because there is no contributor agreement yet. You may change your own copy under the AGPL-3.0-only.
