import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addAccount, addEntry, addGuardianship, type G } from '../tests/betreuung/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** Reading a bank file: look first, then enter; the same days again add nothing; taking back takes all of it. */

const sample = (name: string) => readFileSync(new URL(`../tests/betreuung/bank-samples/${name}`, import.meta.url));
const choose = (page: Page, name: string, buffer: Buffer) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/csv', buffer });
const entries = (accountId: string) => withDb((db) => db.selectFrom('ledger_entry').select(['booked_on', 'amount_cents']).where('account_id', '=', accountId).orderBy('booked_on').execute());
const balances = (accountId: string) => withDb((db) => db.selectFrom('account_statement').select(['covers_to', 'closing_cents']).where('account_id', '=', accountId).orderBy('covers_to').execute());

let g: G;
async function open(page: Page, label: string, withEntry = false) {
  await signIn(page);
  g ??= await withDb((db, org) => addGuardianship(db, org, { effective_on: '2026-11-01', books_from: '2026-11-01', person: { first_name: 'Ottilie', last_name: 'Beispiel' } }));
  const accountId = await withDb((db) => addAccount(db, g, 'current', label, 120_000));
  if (withEntry) await withDb((db) => addEntry(db, g, accountId, '2026-11-05', -98_000, 'Heim November'));
  await page.goto(`/app/b/${g.id}/import/${accountId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Bankdatei einlesen' })).toBeVisible();
  return accountId;
}
async function noFindings(page: Page) {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
  }
}

test('import, overlap and undo', async ({ page }) => {
  const accountId = await open(page, 'Girokonto', true);
  await noFindings(page);
  await choose(page, 'umsaetze.csv', sample('dkb.csv'));

  // One line looks like the booking typed by hand: nothing goes in before that is answered.
  await expect(page.getByRole('heading', { name: 'Umsätze vom 02.11.2026 bis 30.11.2026' })).toBeVisible();
  await expect(page.getByText('5 neu, 1 zu klären')).toBeVisible();
  await expect(page.getByRole('button', { name: '5 Buchungen eintragen' })).toBeDisabled();
  await expect(page.getByText('so steht es auch in der Bankdatei')).toBeVisible();
  await noFindings(page);
  await page.getByRole('button', { name: 'Eine zweite, auch eintragen' }).click();
  await expect(page.getByText('980,00 € offen')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Dieselbe, nicht noch einmal eintragen' }).click();
  expect(await entries(accountId)).toHaveLength(1);

  await page.getByRole('button', { name: '5 Buchungen eintragen' }).click();
  await expect(page.getByRole('heading', { name: '5 Buchungen eingetragen' })).toBeVisible();
  const after = await entries(accountId);
  expect(after).toHaveLength(6);
  expect(120_000 + after.reduce((n, e) => n + e.amount_cents, 0)).toBe(119_275);
  expect((await balances(accountId)).at(-1)).toEqual({ covers_to: '2026-11-30', closing_cents: 119_275 });

  // The same file again: every line is known, no second booking.
  await choose(page, 'umsaetze-2.csv', sample('dkb.csv'));
  await expect(page.getByText('0 neu')).toBeVisible();
  await page.getByRole('button', { name: 'Dieselbe, nicht noch einmal eintragen' }).click();
  await page.getByRole('button', { name: 'Nur die Bestände übernehmen' }).click();
  await expect(page.getByRole('heading', { name: 'Keine neue Buchung eingetragen' })).toBeVisible();
  expect(await entries(accountId)).toHaveLength(6);

  // Take back the first import: its bookings go, the one typed by hand stays.
  await page.locator('.runs > li').filter({ hasText: 'umsaetze.csv' }).getByRole('button', { name: 'Zurücknehmen' }).click();
  await page.getByRole('button', { name: 'Ja, zurücknehmen' }).click();
  await expect(page.locator('.runs > li').filter({ hasText: 'umsaetze.csv' })).toContainText('zurückgenommen');
  expect((await entries(accountId)).map((e) => e.amount_cents)).toEqual([-98_000]);
});

test('unknown file: assign the columns once, type the balance, enter', async ({ page }) => {
  const accountId = await open(page, 'Sparkonto');
  const file = (rows: string) => Buffer.from(`Tag;Wer;Wofür;Euro\n${rows}\n`);
  await choose(page, 'export.csv', file('02.11.2026;Bäcker Beispiel;Brot;-3,20\n05.11.2026;Rentenkasse Beispiel;Rente 11/2026;1.000,00'));
  await expect(page.getByRole('heading', { name: 'Diese Datei kennt die App nicht' })).toBeVisible();
  await expect(page.getByText('Es wurde nichts eingetragen.')).toBeVisible();
  await noFindings(page);
  await page.getByLabel('Buchungstag').selectOption({ label: 'Tag' });
  await page.getByLabel('Betrag', { exact: true }).selectOption({ label: 'Euro' });
  await page.getByLabel('Empfänger oder Auftraggeber').selectOption({ label: 'Wer' });
  await page.getByLabel('Verwendungszweck').selectOption({ label: 'Wofür' });
  await page.getByRole('button', { name: 'Zeilen lesen' }).click();

  await expect(page.getByText('2 neu')).toBeVisible();
  await expect(page.getByRole('button', { name: '2 Buchungen eintragen' })).toBeDisabled();
  await page.getByLabel('Bestand laut Kontoauszug vom 05.11.2026').fill('2.196,00');
  await expect(page.getByText('auf dem Kontoauszug stehen 2.196,00 €, 0,80 € offen')).toBeVisible();
  await page.getByLabel('Bestand laut Kontoauszug vom 05.11.2026').fill('2.196,80');
  await expect(page.getByText('so steht es auch auf dem Kontoauszug')).toBeVisible();
  await page.getByRole('button', { name: '2 Buchungen eintragen' }).click();
  await expect(page.getByRole('heading', { name: '2 Buchungen eingetragen' })).toBeVisible();
  expect((await entries(accountId)).map((e) => e.amount_cents)).toEqual([-320, 100_000]);

  // The next file with this header row is read without asking; discarding leaves nothing behind.
  await choose(page, 'export-2.csv', file('06.11.2026;Bäcker Beispiel;Kuchen;-7,50'));
  await expect(page.getByText('1 neu')).toBeVisible();
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(page.getByRole('heading', { name: 'Weitere Datei einlesen' })).toBeVisible();

  // A line that cannot be read refuses the whole file and says which one.
  await choose(page, 'kaputt.csv', file('06.11.2026;Bäcker Beispiel;Kuchen;-7,50\n07.11.2026;Bäcker Beispiel;Brot;abc'));
  await page.getByLabel('Buchungstag').selectOption({ label: 'Tag' });
  await page.getByLabel('Betrag', { exact: true }).selectOption({ label: 'Euro' });
  await page.getByRole('button', { name: 'Zeilen lesen' }).click();
  await expect(page.getByRole('alert')).toContainText('Zeile 3');
  expect(await entries(accountId)).toHaveLength(2);
});

test('a spreadsheet of Tomorrow: the balance comes from the statement; an old XLS is refused in words', async ({ page }) => {
  const accountId = await open(page, 'Tomorrow');
  await expect(page.getByText('Aus einem PDF liest die App keine Buchungen')).toBeVisible();
  await choose(page, 'alt.xls', Buffer.from('d0cf11e0a1b11ae100', 'hex'));
  await expect(page.getByRole('alert')).toContainText('ohne Passwort als XLSX oder ODS');
  await choose(page, 'umsaetze.xlsx', sample('tomorrow.xlsx'));
  await expect(page.getByText('6 neu')).toBeVisible();
  await expect(page.getByRole('button', { name: '6 Buchungen eintragen' })).toBeDisabled();
  await page.getByLabel('Bestand laut Kontoauszug vom 30.11.2026').fill('1.192,75');
  await expect(page.getByText('so steht es auch auf dem Kontoauszug')).toBeVisible();
  await page.getByRole('button', { name: '6 Buchungen eintragen' }).click();
  await expect(page.getByRole('heading', { name: '6 Buchungen eingetragen' })).toBeVisible();
  expect((await balances(accountId)).at(-1)).toEqual({ covers_to: '2026-11-30', closing_cents: 119_275 });

  await choose(page, 'umsaetze.ods', sample('tomorrow.ods'));
  await expect(page.getByText('0 neu, 6 ')).toBeVisible();
  expect(await entries(accountId)).toHaveLength(6);
});
