import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addStatement, eur, filePaper, workedYear, YEAR_1 } from '../tests/betreuung/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** Papers for the court on a phone: from a difference of one cent to the correction of the paper that was handed in. */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** Nothing wider than the phone, nothing serious for axe, in both themes. */
async function sound(page: Page) {
  expect(await page.evaluate(() => [...document.querySelectorAll('main *, dialog[open] *')].filter((e) => !e.closest('.sr-only') && e.getBoundingClientRect().right > 390.5).map((e) => `${e.tagName}.${e.className}`))).toEqual([]);
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]!.target.join(' ')}`)).toEqual([]);
  }
}

test('a difference is solved, the account finished, handed in and corrected', async ({ page }) => {
  await signIn(page);
  const w = await withDb(async (db, org) => {
    const year = await workedYear(db, org);
    await filePaper(db, year.g, 'inventory', { from: YEAR_1.from, to: YEAR_1.from }, '2025-12-01');
    // Two strokes need bank statements without a gap for every account.
    await addStatement(db, year.g, year.accounts.savings, YEAR_1.to, eur(5320.02), 'statement', YEAR_1.from);
    await db.updateTable('account_statement').set({ closing_cents: eur(199.91) }).where('account_id', '=', year.accounts.cash).execute();
    return year;
  });
  await page.goto(`/app/b/${w.g.id}/papiere`);
  await expect(page.getByRole('heading', { name: '01.11.2025 bis 31.10.2026' })).toBeVisible();
  await sound(page);

  await page.getByRole('button', { name: 'Rechnungslegung, bis 31.10.2026: Beginnen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rechnungslegung, Entwurf' })).toBeVisible();
  const open = page.getByRole('region', { name: 'Was noch fehlt' });
  await expect(open.getByRole('listitem')).toHaveCount(1);
  await expect(open.getByRole('listitem')).toContainText('Barkasse weicht am 31.10.2026 um 0,01 € ab.');
  await expect(page.getByRole('button', { name: 'Papier fertigstellen' })).toBeHidden();
  // One stroke: calculated only.
  await expect(page.locator('.add .ds')).toHaveAttribute('data-state', 'offen');
  await sound(page);

  await withDb((db) => db.updateTable('account_statement').set({ closing_cents: eur(199.9) }).where('account_id', '=', w.accounts.cash).execute());
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Nichts fehlt mehr' })).toBeVisible();
  await expect(page.locator('.add .ds')).toHaveAttribute('data-state', 'geprueft');
  const finish = page.getByRole('button', { name: 'Papier fertigstellen' });
  await expect(finish).toBeDisabled();
  await page.getByLabel('Anmerkungen').fill('Die Barkasse habe ich am 31.10.2026 gezählt.');
  for (const box of await page.getByLabel(/Angesehen, ist so in Ordnung/).all()) await box.check();
  // The remark is saved together with finishing.
  await finish.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rechnungslegung, bereit zur Unterschrift' })).toBeVisible();
  await expect(page.getByText('11.395,41')).toBeVisible();
  const print = page.getByRole('link', { name: 'Drucken' });
  const file = await page.request.get((await print.getAttribute('href'))!);
  expect(file.headers()['content-type']).toBe('application/pdf');
  await sound(page);

  await page.getByRole('button', { name: 'Mappe erstellen' }).click();
  const folder = page.getByRole('link', { name: /^Mappe vom .* laden$/ });
  await expect(folder).toBeVisible({ timeout: 20_000 });
  expect((await (await page.request.get((await folder.getAttribute('href'))!)).body()).subarray(0, 2).toString()).toBe('PK');

  await page.getByRole('button', { name: 'Als eingereicht festhalten' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Eingereicht am').fill('2026-11-20');
  await sheet.getByLabel('Wie?').selectOption('in_person');
  await sheet.getByRole('button', { name: 'Festhalten' }).click();
  await expect(page.getByText('Eingereicht am 20.11.2026, persönlich abgegeben')).toBeVisible();
  await page.locator('.pick-file input').setInputFiles({ name: 'beleg.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Einlieferung') });
  await expect(page.getByText('liegt bei')).toBeVisible();
  await sound(page);

  await page.getByRole('button', { name: 'Korrektur beginnen' }).click();
  await sheet.getByLabel('Warum?').fill('Beleg der Apotheke vergessen');
  await sound(page);
  await sheet.getByRole('button', { name: 'Korrektur beginnen' }).click();
  await expect(page.getByText('Grund der Korrektur: Beleg der Apotheke vergessen')).toBeVisible();
  await page.getByRole('link', { name: 'Alle Papiere' }).click();
  await expect(page.getByRole('link', { name: 'Fassung 1' })).toBeVisible();
});

test('the yearly report starts with the contacts and asks for every fixed point', async ({ page }) => {
  await signIn(page);
  const w = await withDb(async (db, org) => {
    const year = await workedYear(db, org);
    await db.insertInto('contact_note').values([['2026-02-03', 'visit'], ['2026-05-04', 'visit'], ['2026-08-05', 'phone']].map(([happened_on, kind]) => ({ organization_id: org, guardianship_id: year.g.id, happened_on: happened_on!, kind: kind as 'visit', status: 'confirmed' as const }))).execute();
    return year;
  });
  await page.goto(`/app/b/${w.g.id}/papiere`);
  await page.getByRole('button', { name: 'Jahresbericht, bis 31.10.2026: Beginnen' }).click();
  await expect(page.getByLabel('Persönliche Kontakte: Art, Umfang und Anlass')).toHaveValue(/zwei Besuche und ein Telefonat/);
  await expect(page.getByRole('region', { name: 'Was noch fehlt' })).toContainText('Sicht der betreuten Person');
  await sound(page);
  for (const label of ['Persönlicher Eindruck', 'Ziele der Betreuung und Maßnahmen, schon getan und geplant', 'Maßnahmen gegen den Willen der betreuten Person', 'Warum die Betreuung weiter nötig ist oder nicht', 'Sicht der betreuten Person']) await page.getByLabel(label).fill('Sie fühlt sich im Haus Ulmenhof wohl.');
  await page.getByLabel('Vorschlag für die Betreuung').selectOption('continue');
  await page.getByLabel('Besprochen am').fill('2026-11-12');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('heading', { name: 'Nichts fehlt mehr' })).toBeVisible();
  await page.getByRole('button', { name: 'Papier fertigstellen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Jahresbericht, bereit zur Unterschrift' })).toBeVisible();
});
