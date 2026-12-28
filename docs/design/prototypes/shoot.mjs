// Pictures for the landing page, the sample PDF and the review shots. Run: node shoot.mjs [img|shots]
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const url = (f) => new URL(f, import.meta.url).href, path = (f) => fileURLToPath(new URL(f, import.meta.url));
const b = await chromium.launch({ channel: 'chrome' });
const open = async (file, width, height, colorScheme, deviceScaleFactor = 1) => { const p = await b.newPage({ viewport: { width, height }, colorScheme, deviceScaleFactor, reducedMotion: 'reduce' }); await p.goto(url(file)); await p.evaluate(() => document.fonts.ready); return p; };
const what = process.argv[2] ?? 'all';
if (what !== 'shots') {
  const pdf = await open('pdf-rechnungslegung.html', 794, 1123, 'light', 2);
  await pdf.screenshot({ path: path('img/papier.png') });
  await pdf.pdf({ path: path('rechnungslegung-beispiel.pdf'), preferCSSPageSize: true, printBackground: true });
  await pdf.close();
  for (const c of ['light', 'dark']) for (const [w, h, n] of [[1240, 960, ''], [390, 844, '-390']]) {
    const p = await open('app-buchungen.html', w, h, c, 2);
    await p.click('[data-accept]'); await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
    await p.screenshot({ path: path(`img/buchungen${n}${c === 'dark' ? '-dark' : ''}.png`) }); await p.close();
  }
}
if (what !== 'img') for (const [f, n] of [['index.html', 'landing'], ['app-uebersicht.html', 'uebersicht'], ['app-buchungen.html', 'buchungen'], ['app-rechnungslegung.html', 'rechnungslegung'], ['app-zustaende.html', 'zustaende']])
  for (const w of [390, 768, 1280]) for (const c of ['light', 'dark']) {
    const p = await open(f, w, w === 390 ? 844 : w === 768 ? 1024 : 800, c);
    await p.evaluate(async () => { document.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; }); await Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); });
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 0) console.log('overflow', n, w, over);
    if (n === 'landing' && w === 1280) { await p.focus('.hero .btn'); await p.screenshot({ path: path(`../shots/${n}-${w}-${c}-focus.png`) }); await p.evaluate(() => document.activeElement.blur()); await p.check('.entry input'); await p.locator('.check').screenshot({ path: path(`../shots/${n}-${w}-${c}-abgleich-stimmt.png`) }); await p.uncheck('.entry input'); await p.evaluate(() => scrollTo(0, 0)); }
    if (n === 'landing') await p.screenshot({ path: path(`../shots/${n}-${w}-${c}-fold.png`) });
    const { width, height } = p.viewportSize();
    await p.setViewportSize({ width, height: await p.evaluate(() => document.documentElement.scrollHeight) }); // whole page in one screen, so sticky bars sit at the end
    await p.screenshot({ path: path(`../shots/${n}-${w}-${c}.png`) }); await p.setViewportSize({ width, height });
    if (n === 'buchungen' && w !== 768) { await p.click('[data-accept]'); await p.screenshot({ path: path(`../shots/${n}-${w}-${c}-geklaert.png`) }); }
    await p.close();
  }
await b.close();
