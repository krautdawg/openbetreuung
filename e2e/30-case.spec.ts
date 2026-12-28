import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signIn, withDb } from './helpers.ts';

/** L1: the setup on a phone, for a niece and for a son, and the deadlines that follow from it. */
test.use({ viewport: { width: 390, height: 844 } });
test.beforeEach(({ page }) => signIn(page));

const question = (page: Page, name: string) => expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
const next = (page: Page) => page.getByRole('button', { name: 'Weiter', exact: true }).click();
const caseOf = (lastName: string) => withDb(async (db) => (await db.selectFrom('guardianship as g').innerJoin('person as p', 'p.id', 'g.person_id').select(['g.id', 'g.status', 'g.books_from']).where('p.last_name', '=', lastName).executeTakeFirstOrThrow()));

test('niece: seven questions, left after the third and resumed, up to the accounts', async ({ page }) => {
  await page.goto('/app/betreuungen');
  await page.getByRole('link', { name: 'Betreuung anlegen' }).click();
  await question(page, 'Für wen bist Du bestellt?');
  await expect(page.getByText('Frage 1 von 7')).toBeVisible();
  // Without a name nothing is stored; the field says what is missing.
  await next(page);
  await expect(page.getByText('Bitte den Vornamen angeben.')).toBeVisible();
  await page.getByLabel('Vorname').fill('Ilse');
  await page.getByLabel('Nachname').fill('Petersen');
  await next(page);
  await question(page, 'In welcher Beziehung stehst Du zu Ilse Petersen?');
  await next(page);
  await expect(page.getByText('Bitte wähle eine Antwort.')).toBeVisible();
  await page.getByLabel('andere Familie').check();
  await next(page);
  await question(page, 'Kümmerst Du Dich auch um das Geld?');
  await page.getByLabel('Ja, die Vermögenssorge gehört dazu').check();
  await next(page);
  await question(page, 'Hat das Gericht etwas Besonderes geschrieben?');

  // Left here. Later the list leads back to the fourth question, and the answers are still there.
  await page.goto('/app/betreuungen');
  await page.getByRole('link', { name: 'Einrichtung fortsetzen: Ilse Petersen' }).click();
  await question(page, 'Hat das Gericht etwas Besonderes geschrieben?');
  await page.getByRole('button', { name: 'Zurück' }).click();
  await expect(page.getByLabel('Ja, die Vermögenssorge gehört dazu')).toBeChecked();
  await next(page);
  await page.getByLabel('Nein, oder ich weiß es nicht').check();
  await next(page);

  await question(page, 'Welches Gericht, und seit wann?');
  await page.getByLabel('Name des Gerichts').fill('Amtsgericht Musterstadt');
  await page.getByLabel('Aktenzeichen').fill('12 XVII 77/25');
  await page.getByLabel('Ich fange gerade an').check();
  await next(page);
  await expect(page.getByText('Diese Angabe brauchen wir für die Fristen.')).toBeVisible();
  await page.getByLabel('Bestellung wirksam seit').fill('2025-12-01');
  await next(page);

  await question(page, 'Das schuldest Du dem Gericht');
  const owed = page.getByRole('main').getByRole('listitem');
  await expect(owed).toHaveCount(3);
  await expect(owed.nth(2)).toContainText('Rechnungslegung');
  await expect(page.getByText('nicht befreit')).toBeVisible();
  await page.getByRole('button', { name: 'Stimmt so, weiter zu den Konten' }).click();
  await question(page, 'Welche Konten gibt es?');
  expect(await caseOf('Petersen')).toMatchObject({ status: 'active', books_from: '2025-12-01' });
});

test('son: taken over mid-way with the list of assets handed in, exempt, an overview instead of the account', async ({ page }) => {
  await page.goto('/app/betreuungen/neu');
  await page.getByLabel('Vorname').fill('Gerd');
  await page.getByLabel('Nachname').fill('Harms');
  await next(page);
  await page.getByLabel('Tochter oder Sohn').check();
  await next(page);
  await page.getByLabel('Ja, die Vermögenssorge gehört dazu').check();
  await next(page);
  await page.getByLabel('Nein, oder ich weiß es nicht').check();
  await next(page);
  await page.getByLabel('Bestellung wirksam seit').fill('2021-05-01');
  await page.getByLabel('Ich betreue schon länger').check();
  await page.getByLabel('Ja, es ist beim Gericht').check();
  await page.getByLabel('Eingereicht am').fill('2021-05-20');
  await page.getByLabel('Buchführung in dieser App ab').fill('2026-05-01');
  await next(page);
  await question(page, 'Das schuldest Du dem Gericht');
  await expect(page.getByText('erledigt am 20.05.2021')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Vermögensübersicht' })).toHaveCount(1);
  await expect(page.getByText('von der jährlichen Rechnungslegung befreit')).toBeVisible();
  await page.getByRole('button', { name: 'Stimmt so, weiter zu den Konten' }).click();
  await question(page, 'Welche Konten gibt es?');
  const g = await caseOf('Harms');
  expect(g).toMatchObject({ status: 'active', books_from: '2026-05-01' });
  await page.goto(`/app/b/${g.id}`);
  await expect(page.getByRole('heading', { name: 'Es ist noch kein Konto eingetragen' })).toBeVisible();
});

test('a date of the court goes before the suggestion, also in the calendar file', async ({ page }) => {
  const { id } = await caseOf('Petersen');
  await page.goto(`/app/b/${id}/fristen`);
  await expect(page.getByRole('heading', { name: 'Das musst Du sofort melden' })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'Rechnungslegung zum 30.11.2026' });
  await expect(row).toContainText('Vorschlag, bitte Datum aus dem Schreiben des Gerichts eintragen');
  await row.getByRole('button', { name: 'Eintragen: Rechnungslegung' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Datum, das das Gericht gesetzt hat').fill('2030-01-31');
  await sheet.getByLabel('Schreiben des Gerichts vom').fill('2026-12-04');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(row).toContainText('31.01.2030');
  await expect(row).toContainText('Vom Gericht gesetzt, Schreiben vom 04.12.2026');

  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'In den Kalender laden' }).click();
  const file = readFileSync(await (await download).path(), 'utf8').replace(/\r\n /g, '');
  expect(file).toMatch(/UID:account-2026-11-30-[\s\S]*?DTSTART;VALUE=DATE:20300131/);
  expect(file).not.toMatch(/Petersen|Musterstadt|XVII/);
});

test('contacts: entered with a day, counted per year', async ({ page }) => {
  const { id } = await caseOf('Petersen');
  await page.goto(`/app/b/${id}/kontakte`);
  await page.getByRole('button', { name: 'Kontakt eintragen' }).click();
  await page.getByLabel('Tag').fill('2026-03-04');
  await page.getByLabel('Dauer in Minuten').fill('90');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Besuch, 04.03.2026')).toBeVisible();
  await expect(page.getByText('Besuch: 1')).toBeVisible();
});

test('details: saved per section; agent access is off and says what it means', async ({ page }) => {
  const { id } = await caseOf('Petersen');
  await page.goto(`/app/b/${id}/angaben`);
  await page.getByText('Betreute Person', { exact: true }).click();
  await page.getByLabel('Straße und Hausnummer').first().fill('Birkenweg 2');
  await page.getByRole('button', { name: 'Speichern' }).first().click();
  await expect(page.getByText('Ilse Petersen, Birkenweg 2')).toBeVisible();
  await page.getByText('Zugriff für KI-Agenten', { exact: true }).click();
  await expect(page.getByText('geht an den Anbieter dieses Programms')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zugriff einschalten' })).toBeVisible();
});

test('accessibility: no serious axe findings on the pages of the case, in both themes', async ({ page }) => {
  test.setTimeout(120_000);
  const { id } = await caseOf('Petersen');
  const found: string[] = [];
  for (const path of ['/betreuungen', '/betreuungen/neu', `/betreuungen/neu?id=${id}&frage=relationship`, `/betreuungen/neu?id=${id}&frage=court`, `/betreuungen/neu?id=${id}&frage=result`, `/b/${id}`, `/b/${id}/fristen`, `/b/${id}/kontakte`, `/b/${id}/angaben`]) {
    await page.goto(`/app${path}`);
    await page.waitForLoadState('networkidle');
    for (const section of await page.locator('.fold > summary').all()) await section.click();
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      found.push(...violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${path} ${colorScheme} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`));
    }
    // Nothing sticks out sideways on a phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
  }
  expect(found).toEqual([]);
});
