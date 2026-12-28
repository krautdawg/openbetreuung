import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { workedYear, YEAR_1 } from '../tests/betreuung/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** Receipts, bank statements and assets on a phone (openspec: evidence, assets). */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

async function start(page: Page) {
  await signIn(page);
  return withDb(workedYear);
}
/** Nothing wider than the phone, nothing serious for axe, in both themes. */
async function sound(page: Page) {
  // A sheet scrolls on its own, so its boxes are measured too.
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open], dialog[open] *')].filter((e) => e.getBoundingClientRect().right > 390.5).map((e) => `${e.tagName}.${e.className}`))).toEqual([]);
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]!.target.join(' ')}`)).toEqual([]);
  }
}

test('a photo goes to its booking, and a booking without a receipt gets its reason', async ({ page }) => {
  const w = await start(page);
  // The page shows the eight oldest; for rent and pension the bank statement is enough up to September.
  await withDb((db) => db.updateTable('ledger_entry').set({ receipt_mode: 'statement' }).where('guardianship_id', '=', w.g.id).where('category', 'in', ['housing', 'pension', 'interest']).where('booked_on', '<', '2026-10-01').execute());
  const photo = await page.screenshot({ type: 'jpeg' });
  await page.goto(`/app/b/${w.g.id}/belege`);
  const open = page.getByRole('region', { name: 'Buchungen ohne Beleg' });
  await expect(open.getByText('Apotheke')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Foto machen' })).toBeVisible();
  await sound(page);

  // The camera of the phone calls every photo "image.jpg"; the app names it by its day.
  await open.getByLabel('Foto für Apotheke, 20.07.2026').and(page.locator('input')).setInputFiles({ name: 'image.jpg', mimeType: 'image/jpeg', buffer: photo });
  await expect(open.getByText('Apotheke')).toBeHidden();
  const filed = page.getByRole('region', { name: 'Zugeordnete Belege' });
  await expect(filed.getByRole('listitem')).toContainText(/Foto \d{4}-\d\d-\d\d.*für: Apotheke/);

  await filed.getByRole('button', { name: /^Foto/ }).click();
  const sheet = page.getByRole('dialog');
  await expect.poll(() => sheet.getByRole('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await sheet.getByLabel('Bezeichnung').fill('Zuzahlung Tabletten');
  await sheet.getByLabel('Betrag', { exact: true }).fill('45,00');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet.getByRole('heading', { name: 'Zuzahlung Tabletten' })).toBeVisible();
  await sound(page);
  await sheet.getByRole('button', { name: 'Schließen' }).click();

  await open.getByRole('button', { name: 'Haus Ulmenhof, 05.10.2026: Beleg oder Grund' }).click();
  await sheet.getByLabel(/Es gibt keinen Beleg/).check();
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Bitte etwas eintragen.');
  await sheet.getByLabel('Warum gibt es keinen?').fill('Quittung verloren');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(open.getByRole('button', { name: /05.10.2026/ })).toHaveCount(0);
});

test('a file that is no receipt is refused in plain words', async ({ page }) => {
  const w = await start(page);
  await page.goto(`/app/b/${w.g.id}/belege`);
  await page.getByLabel('Datei wählen').and(page.locator('input')).setInputFiles({ name: 'rechnung.pdf', mimeType: 'application/pdf', buffer: Buffer.from('<html>') });
  await expect(page.getByRole('alert')).toContainText('Diese Datei können wir nicht lesen.');
});

test('a statement is uploaded and the missing month is named', async ({ page }) => {
  const w = await start(page);
  await withDb((db) => db.deleteFrom('account_statement').where('account_id', '=', w.accounts.current).execute());
  await page.goto(`/app/b/${w.g.id}/belege?view=statements`);
  const account = page.getByRole('region', { name: 'Girokonto', exact: true });
  await expect(account).toContainText('Es fehlt 1.11.2025 bis 31.10.2026');
  await sound(page);
  const upload = async (from: string, to: string, amount: string) => {
    await account.getByLabel('Kontoauszug hochladen: Girokonto').and(page.locator('input')).setInputFiles({ name: 'auszug.pdf', mimeType: 'application/pdf', buffer: PDF });
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Erster Tag auf dem Auszug').fill(from);
    await sheet.getByLabel('Letzter Tag auf dem Auszug').fill(to);
    await sheet.getByRole('button', { name: 'Speichern' }).click();
    // An empty amount is a missing answer, never 0.
    await expect(sheet.getByRole('alert')).toHaveText('Bitte einen Betrag angeben.');
    await sheet.getByLabel('Endbestand laut Auszug').fill(amount);
    await sheet.getByRole('button', { name: 'Speichern' }).click();
    await expect(sheet).toBeHidden();
  };
  await upload('2025-11-01', '2026-02-28', '3.120,50');
  await upload('2026-04-01', '2026-10-31', '5.835,50');
  await expect(account).toContainText('Es fehlt 1.3. bis 31.3.2026');
  await expect(account).toContainText('5.835,50 €');
  const href = await account.getByRole('link', { name: '1.4. bis 31.10.2026' }).getAttribute('href');
  expect((await (await page.request.get(href!)).body()).equals(PDF)).toBe(true);
});

test('half a house counts half, and a debt is subtracted', async ({ page }) => {
  const w = await start(page);
  await page.goto(`/app/b/${w.g.id}/vermoegen`);
  await expect(page.getByRole('heading', { name: 'Vermögen', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Vermögen oder Schuld eintragen' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Gruppe').selectOption({ label: 'Grundstück, Haus oder Wohnung' });
  await sheet.getByLabel('Bezeichnung').fill('Haus Gartenstraße 5');
  await sheet.getByLabel('Anteil, Nenner').fill('2');
  await sheet.getByLabel('Voller Wert').fill('170.000,00');
  await expect(sheet.getByLabel('Wert an diesem Tag')).toHaveValue(YEAR_1.from);
  await sheet.getByLabel('Schätzung').check();
  await sound(page);
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet).toBeHidden();
  const row = page.getByRole('listitem').filter({ hasText: 'Haus Gartenstraße 5' });
  await expect(row).toContainText('Anteil 1/2 von 170.000,00 €');
  await expect(row).toContainText('85.000,00 €');
  // 85.000 + 3.180 - 480
  await expect(page.locator('.next')).toContainText('87.700,00 €');
  await sound(page);

  await page.getByRole('button', { name: 'Ausgabe eintragen' }).click();
  await sheet.getByLabel('Bezeichnung').fill('Rundfunkbeitrag');
  await sheet.getByLabel('Betrag').fill('55,08');
  await sheet.getByLabel('Wie oft?').selectOption({ label: 'alle drei Monate' });
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('region', { name: 'Ausgaben' })).toContainText('18,36 €');
});
