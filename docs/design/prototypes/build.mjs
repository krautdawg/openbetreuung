// Builds the static prototypes from one set of invented bookings, so every sum on every screen agrees.
// Run: node build.mjs   Writes the .html files, tokens.css and shared copies next to itself.
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const here = (f) => new URL(f, import.meta.url);
const icons = JSON.parse(readFileSync(here('./icons.json'), 'utf8')); // Lucide, ISC licence
const i = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${icons[n]}</svg>`;
const mark = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path fill-rule="evenodd" d="M16 1.5c6 0 10.5 4 10.5 9.5S22 20.5 16 20.5 5.5 16.5 5.5 11 10 1.5 16 1.5Zm0 2c-3.200 0-5.200 3-5.200 7.500s2 7.500 5.200 7.500 5.200-3 5.200-7.500-2-7.500-5.200-7.500Z"/><path d="M3 23.5h26V26H3zM3 28.5h26V31H3z"/></svg>`;

/* ---------- Bookings: everything invented, all amounts in cents ---------- */
const M = ['Dezember', 'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November'];
const giro = [], bar = [], spar = [];
M.forEach((name, m) => {
  const y = m === 0 ? 2025 : 2026, mm = String(m === 0 ? 12 : m).padStart(2, '0');
  const last = new Date(Date.UTC(y, Number(mm), 0)).getUTCDate();
  const b = (list, d, who, what, cents, extra = {}) => list.push({ m, d, date: `${String(d).padStart(2, '0')}.${mm}.${y}`, who, what, cents, ...extra });
  b(giro, 1, 'Hausverwaltung Lindner', `Miete ${name}, Gartenstraße 8`, -67200);
  b(giro, 3, 'Stadtwerke Musterstadt', `Strom, Abschlag ${name}`, -6200);
  if (m === 1) b(giro, 8, 'Musterversicherung', 'Haftpflicht, Jahresbeitrag 2026', -5890);
  if (m === 5) b(giro, 11, 'Optik Weber', 'Neue Lesebrille, Rechnung 2217', -21400);
  b(giro, 12, 'Pflegedienst Sonnenhof', `Eigenanteil ${M[(m + 11) % 12]}`, -[17840, 18680, 17840, 17000][m % 4]);
  if (m === 6) b(giro, 14, 'Musterkasse', 'Erstattung Zuzahlungen 2025', 8640);
  if (m % 3 === 2) b(giro, 15, 'Beitragsservice', 'Rundfunkbeitrag, drei Monate', -5508);
  b(giro, 16, 'Musterkom', `Telefon ${name}`, -2495);
  if (m === 11) for (let k = 0; k < 2; k++) b(giro, 17, 'Geldautomat Marktplatz', 'Abhebung für die Barkasse', -5000, { own: 'Barkasse' });
  else b(giro, 17, 'Geldautomat Marktplatz', 'Abhebung für die Barkasse', -10000, { own: 'Barkasse' });
  b(giro, 20, 'Haushaltshilfe K. Roth', `Putzen und Einkaufen, ${name}`, -24000);
  if (m === 3 || m === 9) b(giro, 24, 'Sparbuch Helga Brinkmann', 'Umbuchung auf das Sparbuch', -10000, { own: 'Sparbuch' });
  b(giro, last - 1, 'Rentenversicherung', `Altersrente ${name}`, 118732);
  b(giro, last - 1, 'Betriebsrente Textilwerke Nord', `Betriebsrente ${name}`, 14350);
  if (m === 11) b(giro, last, 'Apotheke am Markt', 'Zuzahlung Medikamente', -1250, { late: true });
  b(bar, 17, 'Geldautomat Marktplatz', 'Vom Girokonto', 10000);
  b(bar, 18, 'Helga Brinkmann', 'Taschengeld, mit Quittung', -6000);
  b(bar, 22, 'Friseur, Bäcker, Blumen', 'Kleine Einkäufe', -[3815, 4120, 3790, 3960][m % 4]);
  if (m === 3 || m === 9) b(spar, 24, 'Girokonto', 'Umbuchung vom Girokonto', 10000);
  if (m === 0) b(spar, 31, 'Musterbank', 'Zinsen 2025', 4860);
});
const account = (name, open, list) => {
  const ein = list.reduce((s, b) => s + Math.max(b.cents, 0), 0), aus = -list.reduce((s, b) => s + Math.min(b.cents, 0), 0);
  let run = open; list.forEach((b, n) => { run += b.cents; b.nr = n + 1; b.run = run; });
  assert.equal(open + ein - aus, run);
  return { name, open, ein, aus, close: run, list };
};
const G = account('Girokonto', 321840, giro), B = account('Barkasse', 3500, bar), S = account('Sparbuch', 648000, spar);
const late = giro.at(-1); assert.ok(late.late);
const all = [G, B, S], sum = (k) => all.reduce((s, a) => s + a[k], 0);
const T = { open: sum('open'), ein: sum('ein'), aus: sum('aus'), close: sum('close') };
assert.equal(T.open + T.ein - T.aus, T.close);
assert.ok(bar.every((b) => b.run >= 0), 'cash box below zero');
const own = giro.filter((b) => b.own).reduce((s, b) => s - b.cents, 0);
assert.equal(own, bar.filter((b) => b.cents > 0).reduce((s, b) => s + b.cents, 0) + spar.filter((b) => b.who === 'Girokonto').reduce((s, b) => s + b.cents, 0));

const eur = (c, sign = '') => `${sign}${(Math.abs(c) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })}`;
const e = (c, sign) => `${eur(c, sign)}&nbsp;€`;

/* The signature. state: 'offen' = one stroke, 'geprueft' = two strokes. The word always stands beside it. */
const ds = (c, state = 'geprueft', cls = '') => `<span class="ds ${cls}" data-state="${state}">${e(c)}</span>`;
const word = (state, text) => `<span class="state state--${state}">${i(state === 'ok' ? 'check' : state === 'warn' ? 'triangle-alert' : 'clock')}${text}</span>`;

const page = (o) => `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${o.title}</title>
<meta name="description" content="${o.desc}">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${o.css}">
</head>
<body${o.body ? ` class="${o.body}"` : ''}>
${o.html}
</body>
</html>
`;

/* ---------- Landing page ---------- */
const shot = (name, alt, w, h) => `<picture><source srcset="img/${name}-390-dark.png" media="(max-width: 700px) and (prefers-color-scheme: dark)" width="390" height="844"><source srcset="img/${name}-390.png" media="(max-width: 700px)" width="390" height="844"><source srcset="img/${name}-dark.png" media="(prefers-color-scheme: dark)"><img src="img/${name}.png" alt="${alt}" width="${w}" height="${h}" loading="lazy"></picture>`;
const landing = page({
  title: 'OpenBetreuung: Rechnungslegung für ehrenamtliche Betreuer',
  desc: 'Quelloffene App für ehrenamtliche rechtliche Betreuerinnen und Betreuer: Konten führen, Fristen kennen, Papiere fürs Betreuungsgericht erstellen.',
  css: 'landing.css',
  html: `<a class="skip" href="#main">Zum Inhalt</a>
<div class="field">
<header class="top container">
  <a class="wordmark" href="/" aria-label="OpenBetreuung, Startseite">${mark}OpenBetreuung</a>
  <nav aria-label="Seite"><a href="https://example.org/quellcode">Quellcode</a><a href="?lang=en" lang="en">English</a></nav>
</header>
<main id="main">
<section class="hero container">
  <h1><span>Damit die Rechnung </span><span>fürs Betreuungsgericht </span><span>aufgeht.</span></h1>
  <div class="hero-do">
    <p class="lead">Quelloffene App für ehrenamtliche Betreuerinnen und Betreuer, vom Kontoauszug bis zur Unterschrift.</p>
    <a class="btn btn--primary" href="/app/">Demo öffnen</a>
  </div>
  <dl class="hero-sum" data-slot="hero" data-alt="Der Jahresabschluss eines Girokontos aus der laufenden App">
    <div><dt>Bestand am 1.12.2025</dt><dd>${e(G.open)}</dd></div>
    <div><dt>Einnahmen im Jahr</dt><dd>${e(G.ein, '+ ')}</dd></div>
    <div><dt>Ausgaben im Jahr</dt><dd>${e(G.aus, '− ')}</dd></div>
    <div class="total"><dt>Bestand am 30.11.2026</dt><dd>${ds(G.close, 'geprueft', 'draw')}</dd><dd class="note">Stimmt mit dem Kontoauszug. Beispiel mit erfundenen Zahlen.</dd></div>
  </dl>
</section>
</main>
</div>

<section class="section container check" aria-labelledby="h-check">
  <div class="head"><h2 id="h-check">Zwei Striche gibt es erst, wenn der Kontoauszug passt</h2>
  <p>Ein Strich heißt: ausgerechnet. Der zweite kommt dazu, sobald Deine Bank denselben Betrag nennt. Fehlt etwas, siehst Du wie viel und wo Du suchen kannst.</p></div>
  <div class="try">
    <dl class="compare">
      <div><dt>Ausgerechnet</dt><dd><span class="ds before" data-state="offen">${e(G.close - late.cents)}</span><span class="ds after draw" data-state="geprueft">${e(G.close)}</span></dd></div>
      <div><dt>Auf dem Kontoauszug</dt><dd>${e(G.close)}</dd></div>
      <div class="gap"><dt>Es fehlen</dt><dd><span class="before">${e(late.cents)}</span><span class="after">0,00&nbsp;€</span></dd></div>
    </dl>
    <label class="entry"><input type="checkbox" name="buchung"><span><b>Diese Buchung eintragen</b> 30.11., Apotheke am Markt, ${e(late.cents)}. In der Bankdatei stand sie noch als vorgemerkt.</span></label>
  </div>
</section>

<section class="section container duties" aria-labelledby="h-duties">
  <h2 id="h-duties">Nicht alle müssen alles einreichen</h2>
  <table>
    <thead><tr><th scope="col">Papier</th><th scope="col">Eltern, Kinder, Geschwister, Ehepartner</th><th scope="col">Tante, Nachbar, Freundin</th></tr></thead>
    <tbody>
      <tr><th scope="row">Vermögensverzeichnis</th><td>zu Beginn</td><td>zu Beginn</td></tr>
      <tr><th scope="row">Jahresbericht</th><td>jedes Jahr</td><td>jedes Jahr</td></tr>
      <tr><th scope="row">Vermögensübersicht</th><td><b>jedes Jahr</b>, seltener nur auf Anordnung</td><td>nein</td></tr>
      <tr><th scope="row">Rechnungslegung</th><td>nur auf Anordnung</td><td><b>jedes Jahr</b></td></tr>
    </tbody>
  </table>
  <p class="source">Gilt, wenn Du das Vermögen verwaltest. Im Einzelfall entscheidet Dein Gericht. <a href="https://www.gesetze-im-internet.de/bgb/__1859.html">§&nbsp;1859</a>, <a href="https://www.gesetze-im-internet.de/bgb/__1863.html">§&nbsp;1863</a> und <a href="https://www.gesetze-im-internet.de/bgb/__1865.html">§&nbsp;1865&nbsp;BGB</a>, gelesen am 27.12.2026.</p>
</section>

<section class="section container ledger" aria-labelledby="h-ledger">
  <figure data-slot="buchungen" data-kind="product" data-alt="Bildschirm Buchungen mit geprüftem Import">${shot('buchungen', 'App-Bildschirm Girokonto: geprüfter Import vom November mit Datum, Empfänger, Zweck, Betrag und Belegnummer. Alle Angaben erfunden.', 1240, 960)}</figure>
  <div class="head"><h2 id="h-ledger">Zwei gleiche Abhebungen bleiben zwei</h2>
  <p>Du lädst die Datei Deiner Bank. Die App fragt nach, wo sie unsicher ist, und löscht nichts still.</p></div>
</section>

<div class="field">
<section class="section container paper" aria-labelledby="h-paper">
  <div class="paper-text"><h2 id="h-paper">Am Ende liegt ein Papier zum Unterschreiben</h2>
  <p>Gegliedert wie die Vordrucke in Nordrhein-Westfalen, Bayern, Niedersachsen, Baden-Württemberg und Brandenburg, Stand Dezember 2026. Ein amtliches Formular ist es nicht, und das Gesetz schreibt keines vor.</p>
  <a href="rechnungslegung-beispiel.pdf">Beispiel als PDF ansehen</a></div>
  <figure data-slot="papier" data-kind="product" data-alt="Titelblatt der Rechnungslegung"><img src="img/papier.png" alt="Titelblatt einer Rechnungslegung mit Anfangsbestand, Einnahmen, Ausgaben, doppelt unterstrichenem Endbestand und Platz für die Unterschrift. Alle Angaben erfunden." width="794" height="1123" loading="lazy"></figure>
</section>
</div>

<section class="section container limits" aria-labelledby="h-limits">
  <h2 id="h-limits">Das bleibt bei Dir</h2>
  <ul>
    <li><b>Belege beilegen.</b><span>Die Liste der App ist kein Beleg. Kontoauszüge gibt Dir die Bank.</span></li>
    <li><b>Unterschreiben und einreichen.</b><span>Von Hand, auf Papier. Die App verschickt nichts.</span></li>
    <li><b>Dein Gericht fragen.</b><span>Beratung ist kostenlos, auch bei Betreuungsbehörde und Betreuungsverein.</span></li>
  </ul>
</section>

<section class="section container close" aria-labelledby="h-close">
  <h2 id="h-close">Schau Dir ein ganzes Jahr mit erfundenen Zahlen an</h2>
  <div class="close-do"><p>Kostenlos und ohne Registrierung. Für eigene Daten brauchst Du einen Server oder jemanden, der einen betreibt.</p>
  <a class="btn btn--primary" href="/app/">Demo öffnen</a></div>
</section>

<footer class="container foot">
  <p>OpenBetreuung ordnet Deine Angaben und erinnert an Fristen. Es berät nicht im Einzelfall und ersetzt keine Auskunft Deines Betreuungsgerichts.</p>
  <p><a href="https://example.org/quellcode">Quellcode unter AGPL-3.0</a><a href="#impressum">Impressum</a><a href="#datenschutz">Datenschutz</a></p>
</footer>`,
});

/* ---------- App shell ---------- */
const nav = [['uebersicht', 'house', 'Übersicht'], ['buchungen', 'list', 'Buchungen'], ['belege', 'receipt', 'Belege'], ['vermoegen', 'landmark', 'Vermögen'], ['fristen', 'calendar-days', 'Fristen'], ['kontakte', 'users', 'Kontakte'], ['rechnungslegung', 'file-text', 'Papiere']];
const built = { uebersicht: 'app-uebersicht.html', buchungen: 'app-buchungen.html', rechnungslegung: 'app-rechnungslegung.html', fristen: 'app-uebersicht.html#fristen' };
const link = ([k, ic, l], cur) => `<a href="${built[k] ?? '#main'}"${k === cur ? ' aria-current="page"' : ''}>${i(ic)}<span>${l}</span></a>`;
const app = (o) => page({
  ...o, css: 'app.css', body: 'app',
  html: `<a class="skip" href="#main">Zum Inhalt</a>
<p class="demo">Demo: Alles hier ist erfunden.</p>
<div class="shell">
<aside class="rail">
  <a class="wordmark" href="index.html">${mark}OpenBetreuung</a>
  <p class="person"><b>Helga Brinkmann</b><span>12 XVII 345/25</span></p>
  <nav aria-label="Betreuung">${nav.map((n) => link(n, o.cur)).join('')}</nav>
  <div class="rail-foot"><button type="button" data-theme-toggle>${i('moon')}<span>Hell oder dunkel</span></button><a href="app-zustaende.html"${o.cur === 'zustaende' ? ' aria-current="page"' : ''}>${i('settings')}<span>Einstellungen</span></a></div>
</aside>
<main id="main" tabindex="-1">
${o.main}
</main>
<nav class="tabs" aria-label="Schnellzugriff">${[nav[0], nav[1], nav[2], nav[6]].map((n) => link(n, o.cur)).join('')}<a href="app-zustaende.html"${o.cur === 'zustaende' ? ' aria-current="page"' : ''}>${i('menu')}<span>Mehr</span></a></nav>
</div>
<script src="app.js"></script>`,
});

/* An addition set as on paper: label left, amount right, stroke, result. */
const addition = (rows, total, cls = '') => `<dl class="add ${cls}">${rows.map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('')}<div class="total"><dt>${total[0]}</dt><dd>${total[1]}</dd></div></dl>`;

/* ---------- App: overview ---------- */
const months = M.map((name, m) => { const l = giro.filter((b) => b.m === m && !b.late); return { name: name.slice(0, 3) + ' ' + (m ? 26 : 25), full: name, run: l.at(-1).run, open: m === 11 }; });
const overview = app({
  title: 'Übersicht: Helga Brinkmann', desc: 'Prototyp: eine Betreuung auf einen Blick.', cur: 'uebersicht',
  main: `<header class="page-head"><h1>Rechnungsjahr 2025/26</h1>
<p>Betreuung von Frau Brinkmann seit 1.12.2025 beim Amtsgericht Musterstadt. Du hast angegeben: Nichte. Damit ist jedes Jahr eine Rechnungslegung fällig (§&nbsp;1865 BGB).</p></header>

<section class="next" aria-labelledby="n">
  <div><h2 id="n">Im Rechnungsjahr fehlen noch ${e(late.cents)}</h2>
  <p>Barkasse und Sparbuch stimmen. Im Girokonto passt der November nicht zum Kontoauszug. Wahrscheinlich fehlt eine Buchung vom 30.11.</p>
  <a class="btn btn--primary" href="app-buchungen.html">Im Girokonto klären</a></div>
  ${addition([['Bestand am 1.12.2025', e(T.open)], ['Einnahmen', e(T.ein, '+ ')], ['Ausgaben', e(T.aus + late.cents, '− ')]], ['Ausgerechnet zum 30.11.2026', ds(T.close - late.cents, 'offen')])}
</section>

<section aria-labelledby="m"><h2 id="m">Girokonto, Monat für Monat</h2>
<ol class="months">${months.map((x) => `<li${x.open ? ' class="is-open"' : ''}><span class="mn">${x.name}</span><span class="ds" data-state="${x.open ? 'offen' : 'geprueft'}">${eur(x.run)}</span><span class="mw">${x.open ? `${e(late.cents)} offen` : 'geprüft'}</span></li>`).join('')}</ol>
<p class="hint">Zwei Striche: Der Betrag stimmt mit dem Kontoauszug der Bank überein. Ein Strich: nur ausgerechnet.</p></section>

<section aria-labelledby="k"><h2 id="k">Alle Konten im Rechnungsjahr</h2>
<table class="accounts"><thead><tr><th scope="col">Konto</th><th scope="col" class="n">Am 1.12.2025</th><th scope="col" class="n">Einnahmen</th><th scope="col" class="n">Ausgaben</th><th scope="col" class="n">Am 30.11.2026</th><th scope="col">Kontoauszug</th></tr></thead>
<tbody>${all.map((a) => { const o = a === G ? late.cents : 0; return `<tr><th scope="row"><a href="app-buchungen.html">${a.name}</a></th><td class="n" data-l="Am 1.12.2025">${eur(a.open)}</td><td class="n" data-l="Einnahmen">${eur(a.ein)}</td><td class="n" data-l="Ausgaben">${eur(a.aus + o)}</td><td class="n" data-l="Am 30.11.2026"><span class="ds" data-state="${o ? 'offen' : 'geprueft'}">${eur(a.close - o)}</span></td><td data-l="Kontoauszug">${o ? word('warn', `${eur(o)} € offen`) : word('ok', a === B ? 'gezählt, stimmt' : 'stimmt')}</td></tr>`; }).join('')}</tbody></table>
<p class="hint">Einnahmen und Ausgaben enthalten ${e(own)} Umbuchungen zwischen den eigenen Konten.</p></section>

<div class="two">
<section aria-labelledby="fristen"><h2 id="fristen">Fristen</h2>
<ul class="rows">
<li><b>Rechnungslegung und Jahresbericht</b><span>31.01.2027, in 35 Tagen</span><small>Vom Gericht gesetzt, Schreiben vom 4.12.2025</small></li>
<li><b>Aufwandspauschale beantragen</b><span>spätestens 30.06.2027, in 185 Tagen</span><small>§ 1878 BGB, 450&nbsp;€ (Stand 2026)</small></li>
</ul></section>
<section aria-labelledby="p"><h2 id="p">Papiere fürs Gericht</h2>
<ul class="rows">
<li><b>Vermögensverzeichnis</b><span>${word('ok', 'eingereicht am 14.01.2026')}</span></li>
<li><b>Jahresbericht</b><span>${word('todo', '3 von 4 Punkten fertig')}</span><small>Offen: Wie Frau Brinkmann es selbst sieht</small></li>
<li><b>Rechnungslegung</b><span>${word('todo', 'wartet auf das Girokonto')}</span></li>
</ul></section>
</div>`,
});

/* ---------- App: ledger with import review ---------- */
const nov = giro.filter((b) => b.m === 11), novOpen = months[10].run;
const novEin = nov.reduce((s, b) => s + Math.max(b.cents, 0), 0), novAus = -nov.reduce((s, b) => s + Math.min(b.cents, 0), 0) + late.cents;
assert.equal(novOpen + novEin - novAus, G.close - late.cents);
const row = (b) => `<tr${b.late ? ' id="late" hidden' : ''}><td class="nr">${b.nr}</td><td class="dt">${b.date.slice(0, 6)}</td><td class="who"><b>${b.who}</b><span>${b.what}</span></td><td class="n in">${b.cents > 0 ? eur(b.cents) : ''}</td><td class="n out">${b.cents < 0 ? eur(b.cents) : ''}</td><td class="n run">${eur(b.run)}</td><td class="doc">${b.own ? `<span class="doc-l">${i('arrow-left-right')}${b.own}</span>` : b.cents > 0 ? '<span class="doc-l">Kontoauszug</span>' : `<a href="#main">${i('paperclip')}Beleg ${b.nr}</a>`}</td></tr>`;
const ledger = app({
  title: 'Girokonto: Helga Brinkmann', desc: 'Prototyp: Buchungen eines Kontos mit Prüfung des Bankimports.', cur: 'buchungen',
  main: `<header class="page-head"><h1>Girokonto</h1>
<nav class="switch" aria-label="Konto wechseln"><a href="#main" aria-current="page">Girokonto</a><a href="#main">Barkasse</a><a href="#main">Sparbuch</a></nav></header>

<section class="review" aria-labelledby="r">
  <h2 id="r">Import vom November prüfen</h2>
  <p>${nov.length} Zeilen in der Datei: ${nov.length - 1} eingetragen, 1&nbsp;vorgemerkte ausgelassen.</p>
  <ul class="asks">
    <li class="done"><div><b>Zwei gleiche Abhebungen am 17.11.</b><span>Beide stehen in derselben Datei, also sind es zwei. Beide eingetragen.</span></div>${word('ok', 'übernommen')}</li>
    <li id="ask"><div><b>Es fehlen ${e(late.cents)}, genau so viel wie eine vorgemerkte Zeile</b><span>30.11., Apotheke am Markt, Zuzahlung Medikamente. Steht sie auf dem Kontoauszug?</span></div><div class="acts"><button type="button" class="btn btn--primary" data-accept>Ja, eintragen</button><button type="button" class="btn" data-reject>Nein</button></div></li>
  </ul>
  <p class="live" role="status" aria-live="polite"></p>
</section>

<section aria-labelledby="l"><h2 id="l">November 2026</h2>
<table class="ledger-t"><thead><tr><th scope="col">Nr.</th><th scope="col">Datum</th><th scope="col">Von oder an, wofür</th><th scope="col" class="n">Einnahme</th><th scope="col" class="n">Ausgabe</th><th scope="col" class="n">Bestand</th><th scope="col">Beleg</th></tr></thead>
<tbody>${nov.map(row).join('\n')}</tbody></table></section>

<section class="sumbar" aria-label="Abgleich November" data-state="offen">
  <dl>
    <div><dt>Am 1.11.</dt><dd>${eur(novOpen)}</dd></div>
    <div><dt>Einnahmen</dt><dd>+ ${eur(novEin)}</dd></div>
    <div><dt>Ausgaben</dt><dd id="s-aus" data-after="− ${eur(novAus - late.cents)}">− ${eur(novAus)}</dd></div>
    <div class="res"><dt>Ausgerechnet</dt><dd><span class="ds" id="s-calc" data-state="offen">${eur(G.close - late.cents)}</span></dd></div>
    <div><dt>Kontoauszug</dt><dd>${eur(G.close)}</dd></div>
  </dl>
  <p id="s-word">${word('warn', `${eur(late.cents)} € fehlen`)}</p>
  <template id="s-ok">${word('ok', 'Stimmt überein')}</template>
</section>`,
});

/* ---------- App: finished account ---------- */
const receipts = giro.filter((b) => b.cents < 0 && !b.own).length;
const final = app({
  title: 'Rechnungslegung: Helga Brinkmann', desc: 'Prototyp: die fertige Rechnungslegung vor der Unterschrift.', cur: 'rechnungslegung',
  main: `<header class="page-head"><h1>Rechnungslegung, bereit zur Unterschrift</h1>
<p>Rechnungsjahr 1.12.2025 bis 30.11.2026. Das Gericht erwartet sie bis zum 31.01.2027, das sind noch 34 Tage.</p></header>
<div class="final">
<div>
  ${addition([['Bestand am 1.12.2025', e(T.open)], ['Einnahmen', e(T.ein, '+ ')], ['Ausgaben', e(T.aus, '− ')]], ['Bestand am 30.11.2026', ds(T.close)], 'add--big')}
  <p class="hint">${word('ok', 'Alle drei Konten stimmen: zwei mit dem Kontoauszug, die Barkasse mit der Zählung')}</p>
  <div class="acts"><a class="btn btn--primary" href="rechnungslegung-beispiel.pdf">${i('printer')}Drucken</a><button type="button" class="btn">Als eingereicht festhalten</button></div>

  <section aria-labelledby="u"><h2 id="u">Das gehört in den Umschlag</h2>
  <ul class="rows env">
  <li><b>Titelblatt und Kontenblätter</b><span>${word('todo', 'nach dem Druck unterschreiben')}</span></li>
  <li><b>Kontoauszüge der Bank</b><span>${word('ok', 'lückenlos, 1.12.2025 bis 30.11.2026')}</span><small>Die Auszüge selbst, nicht die Liste aus dieser App</small></li>
  <li><b>${receipts} Belege zum Girokonto</b><span>${word('ok', 'alle da')}</span><small>Nummeriert und sortiert wie in der Liste</small></li>
  <li><b>12 Quittungen über Taschengeld</b><span>${word('ok', 'von Frau Brinkmann unterschrieben')}</span></li>
  <li><b>Jahresbericht</b><span>${word('ok', 'am 28.12.2026 mit ihr besprochen')}</span></li>
  </ul></section>
</div>
<figure class="sheet"><a href="rechnungslegung-beispiel.pdf"><img src="img/papier.png" width="794" height="1123" alt="Vorschau: Titelblatt der Rechnungslegung mit Endbestand ${eur(T.close)} Euro"></a><figcaption>Titelblatt. Ob Dein Gericht Einzelheiten anders haben möchte, steht in seinem Schreiben.</figcaption></figure>
</div>`,
});

/* ---------- App: states ---------- */
const states = app({
  title: 'Bausteine und Zustände', desc: 'Prototyp: der Doppelstrich, Schaltflächen, Felder und die Zustände eines Bereichs.', cur: 'zustaende',
  main: `<header class="page-head"><h1>Bausteine und Zustände</h1><p>Für die Umsetzung: jeder Baustein in jedem Zustand.</p></header>
<section aria-labelledby="z1"><h2 id="z1">Der Doppelstrich</h2>
<div class="demo-row"><div><span class="ds big" data-state="offen">1.204,50&nbsp;€</span><p>${word('todo', 'ausgerechnet')}</p></div><div><span class="ds big" data-state="offen">1.204,50&nbsp;€</span><p>${word('warn', '12,50 € fehlen')}</p></div><div><span class="ds big" data-state="geprueft">1.217,00&nbsp;€</span><p>${word('ok', 'stimmt mit dem Kontoauszug')}</p></div></div></section>
<section aria-labelledby="z2"><h2 id="z2">Schaltflächen</h2>
<div class="acts"><button type="button" class="btn btn--primary">Eintragen</button><button type="button" class="btn">Nein</button><button type="button" class="btn btn--primary" aria-busy="true">Wird geprüft …</button><button type="button" class="btn" disabled>Gesperrt</button></div></section>
<section aria-labelledby="z3"><h2 id="z3">Felder</h2>
<div class="fields"><div class="fieldbox"><label for="f1">Bestand laut Kontoauszug vom 30.11.2026</label><input id="f1" inputmode="decimal" value="${eur(G.close)}" aria-describedby="h1"><p id="h1">Steht auf dem letzten Auszug unten rechts.</p></div>
<div class="fieldbox"><label for="f2">Wofür war das?</label><input id="f2" value="Überweisung" aria-invalid="true" aria-describedby="h2"><p id="h2" class="err">${i('triangle-alert')}Schreib dazu, was bezahlt wurde. „Überweisung“ sagt nicht, wofür.</p></div></div></section>
<section aria-labelledby="z4"><h2 id="z4">Ein Bereich ohne Daten, beim Laden und mit Fehler</h2>
<div class="states3">
<div class="state-box"><h3>Noch keine Buchungen</h3><p>Lade die CSV-Datei aus dem Onlinebanking oder trag die erste Buchung von Hand ein.</p><button type="button" class="btn">${i('upload')}Datei auswählen</button></div>
<div class="state-box" aria-busy="true"><h3>Datei wird gelesen</h3><div class="sk"></div><div class="sk"></div><div class="sk"></div></div>
<div class="state-box is-err"><h3>Diese Datei kennt die App nicht</h3><p>Es wurde nichts eingetragen. Sag der App, in welcher Spalte Datum, Betrag und Empfänger stehen.</p><button type="button" class="btn">Spalten zuordnen</button></div>
</div></section>`,
});

/* ---------- PDF: title sheet of the account ---------- */
const pdf = page({
  title: 'Rechnungslegung Helga Brinkmann, Beispiel', desc: 'Beispielseite, alle Angaben erfunden.', css: 'pdf.css',
  html: `<main class="a4">
<header><p class="who">Miriam Voss<br>Lindenweg 3, 12345 Musterstadt</p><p class="to">An das Amtsgericht Musterstadt<br>Betreuungsgericht</p>
<p class="az"><span>Geschäftsnummer</span><b>12 XVII 345/25</b></p></header>
<h1>Rechnungslegung</h1>
<p class="intro">über die Verwaltung des Vermögens von <b>Helga Brinkmann</b>, geboren am 14.03.1941,<br>für die Zeit vom <b>1.12.2025</b> bis <b>30.11.2026</b></p>
${addition([['Bestand am 1.12.2025', e(T.open)], ['Einnahmen', e(T.ein, '+ ')], ['Ausgaben', e(T.aus, '− ')]], ['Bestand am 30.11.2026', ds(T.close)])}
<p class="small">Einnahmen und Ausgaben enthalten je ${e(own)} Umbuchungen zwischen den eigenen Konten.</p>
<h2>Aufteilung nach Konten</h2>
<table><thead><tr><th scope="col">Konto</th><th scope="col" class="n">Am 1.12.2025</th><th scope="col" class="n">Einnahmen</th><th scope="col" class="n">Ausgaben</th><th scope="col" class="n">Am 30.11.2026</th></tr></thead>
<tbody>${[[G, 'Girokonto, Musterbank<br>DE00 0000 0000 0000 0001 23'], [S, 'Sparbuch, Musterbank<br>Nr. 000 456'], [B, 'Barkasse, geführt von<br>Miriam Voss']].map(([a, l]) => `<tr><th scope="row">${l}</th><td class="n">${eur(a.open)}</td><td class="n">${eur(a.ein)}</td><td class="n">${eur(a.aus)}</td><td class="n"><span class="ds" data-state="geprueft">${eur(a.close)}</span></td></tr>`).join('')}</tbody></table>
<p class="small">Doppelt unterstrichen: stimmt mit dem Kontoauszug der Bank zum 30.11.2026 überein, bei der Barkasse mit dem gezählten Geld.</p>
<h2>Weiteres Vermögen und Schulden am 30.11.2026</h2>
<p class="wide">Bestattungsvorsorge, Rückkaufswert laut Bescheinigung: 4.150,00&nbsp;€ (am&nbsp;1.12.2025: 4.080,00&nbsp;€).<br>Grundstücke, Wertpapiere und Schulden: keine. Vermögen zusammen: <b>${e(T.close + 415000)}</b>.</p>
<p class="oath">Ich versichere die Richtigkeit und Vollständigkeit der vorstehenden Angaben und der nachstehenden Aufstellung über die Einnahmen und Ausgaben.</p>
<div class="sign"><span>Ort, Datum</span><span>Unterschrift Miriam Voss</span></div>
<footer><p>Geordnete Zusammenstellung nach § 1865 Abs. 3 BGB. Kein Beleg.<br>Kontoauszüge der Bank und Belege sind beizufügen.</p><p>Beispiel mit erfundenen Angaben. Erstellt mit OpenBetreuung, kein amtlicher Vordruck. Seite 1</p></footer>
</main>`,
});

const tokens = readFileSync(here('../tokens.css'), 'utf8').replace(/@import '@fontsource[^\n]*\n/g, '').replace(':root {', `@font-face { font-family: 'Besley Variable'; font-weight: 400 900; font-display: swap; src: url(../fonts/besley-latin-wght-normal.woff2) format('woff2'); }
@font-face { font-family: 'IBM Plex Sans Variable'; font-weight: 100 700; font-display: swap; src: url(../fonts/ibm-plex-sans-latin-wght-normal.woff2) format('woff2'); }

:root {`);
for (const [f, s] of Object.entries({ 'tokens.css': tokens, 'favicon.svg': readFileSync(here('../favicon.svg'), 'utf8'), 'index.html': landing, 'app-uebersicht.html': overview, 'app-buchungen.html': ledger, 'app-rechnungslegung.html': final, 'app-zustaende.html': states, 'pdf-rechnungslegung.html': pdf })) writeFileSync(here('./' + f), s);
console.log({ giro: giro.length, receipts, G: [G.open, G.ein, G.aus, G.close].map((c) => eur(c)), B: B.close / 100, S: S.close / 100, T: [T.open, T.ein, T.aus, T.close].map((c) => eur(c)), own: eur(own) });
