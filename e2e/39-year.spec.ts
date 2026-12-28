import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers.ts';

/**
 * A whole year through the screens, on a phone, a tablet and a laptop: setup, accounts, bank file, receipt, transfer, a
 * difference found and solved, the paper finished and handed in, a correction as version 2, and the next year.
 * Current account: 1,200.00 + 1,310.45 - 980.00 - 50.00 - 12.50 = 1,467.95. Cash: 20.00 + 50.00 = 70.00.
 */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
const row = (day: string, status: string, payer: string, payee: string, text: string, amount: string) => `"${day}";"${day}";"${status}";"${payer}";"${payee}";"${text}";"${amount.startsWith('-') ? 'Ausgang' : 'Eingang'}";"";"${amount}";"";"";""`;
const bankFile = (closing: string, ...rows: string[]) => Buffer.from(['"Girokonto";"DE09000000000000000001"', '', closing, '""',
  '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"', ...rows, ''].join('\r\n'));
const MOST_OF_THE_YEAR = bankFile('"Kontostand vom 31.10.2026:";"1.480,45 €"',
  row('28.06.26', 'Gebucht', 'Rentenkasse Beispiel', 'Klara Jahr', 'Altersrente Juni', '1.310,45'),
  row('10.03.26', 'Gebucht', 'Klara Jahr', '', 'Geldautomat Musterstadt', '-50'),
  row('05.12.25', 'Gebucht', 'Klara Jahr', 'Haus Ulmenhof', 'Miete und Pflege', '-980'));
// The balance of the bank already counts the pharmacy, but the row is still pending and stays out: 12.50 are missing in the ledger.
const NOVEMBER = bankFile('"Kontostand vom 30.11.2026:";"1.467,95 €"', row('30.11.26', 'Vorgemerkt', 'Klara Jahr', 'Apotheke am Markt', 'Zuzahlung Medikamente', '-12,50'));

async function sound(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]!.target.join(' ')}`)).toEqual([]);
}
/** Looks at every warning, says so, and finishes the paper. */
async function finish(page: Page) {
  await expect(page.getByRole('heading', { name: 'Nichts fehlt mehr' })).toBeVisible();
  for (const box of await page.getByLabel(/Angesehen, ist so in Ordnung/).all()) await box.check();
  await page.getByRole('button', { name: 'Papier fertigstellen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /bereit zur Unterschrift/ })).toBeVisible();
}
async function handIn(page: Page, day: string) {
  await page.getByRole('button', { name: 'Als eingereicht festhalten' }).click();
  await page.getByRole('dialog').getByLabel('Eingereicht am').fill(day);
  await page.getByRole('dialog').getByLabel('Wie?').selectOption('in_person');
  await page.getByRole('dialog').getByRole('button', { name: 'Festhalten' }).click();
  await expect(page.getByText(/^Eingereicht am .*, persönlich abgegeben$/)).toBeVisible();
}

for (const width of [390, 768, 1280]) {
  test(`a year from the setup to the next one at ${width} px`, async ({ page }) => {
    test.setTimeout(120_000);
    page.setDefaultTimeout(15_000);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page);
    const next = () => page.getByRole('button', { name: 'Weiter', exact: true }).click();
    const sheet = page.getByRole('dialog');

    // Setup: a niece, in charge of the money, appointed on 1 December 2025.
    await page.goto('/app/betreuungen/neu');
    await page.getByLabel('Vorname').fill('Klara');
    await page.getByLabel('Nachname').fill(`Jahr ${width}`);
    await page.getByLabel('Geburtsdatum').fill('1941-03-09');
    await next();
    await page.getByLabel('andere Familie').check();
    await next();
    await page.getByLabel('Ja, die Vermögenssorge gehört dazu').check();
    await next();
    await page.getByLabel('Nein, oder ich weiß es nicht').check();
    await next();
    await page.getByLabel('Name des Gerichts').fill('Amtsgericht Musterstadt');
    await page.getByLabel('Aktenzeichen').fill('12 XVII 39/25');
    await page.getByLabel('Ich fange gerade an').check();
    await page.getByLabel('Bestellung wirksam seit').fill('2025-12-01');
    await next();
    await page.getByRole('button', { name: 'Stimmt so, weiter zu den Konten' }).click();

    // Accounts with the balance of the first day.
    await expect(page.getByRole('heading', { level: 1, name: 'Welche Konten gibt es?' })).toBeVisible();
    const account = async (kind: string, name: string, balance: string) => {
      await page.getByLabel('Art des Kontos').selectOption(kind);
      await page.getByLabel('Name', { exact: true }).fill(name);
      await page.getByLabel('Bestand am ersten Tag').fill(balance);
      await page.getByRole('button', { name: 'Konto anlegen' }).click();
      await expect(page.getByRole('listitem').filter({ hasText: name })).toBeVisible();
    };
    await account('current', 'Girokonto', '1200');
    await page.getByRole('button', { name: 'Noch ein Konto' }).click();
    await account('cash', 'Barkasse', '20');
    await sound(page);
    await page.getByRole('button', { name: 'Alle Konten sind da' }).click();
    await expect(page).toHaveURL(/\/app\/b\/[0-9a-f-]+$/);
    const base = new URL(page.url()).pathname;

    // The file of the bank: look first, then enter.
    await page.goto(`${base}/buchungen`);
    await page.getByRole('link', { name: 'Kontoauszug einlesen' }).click();
    const read = (name: string, buffer: Buffer) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'text/csv', buffer });
    await read('umsaetze-1.csv', MOST_OF_THE_YEAR);
    await expect(page.getByText(/3 neu/)).toBeVisible();
    await sound(page);
    await page.getByRole('button', { name: '3 Buchungen eintragen' }).click();
    await expect(page.getByRole('heading', { name: '3 Buchungen eingetragen' })).toBeVisible();
    await read('umsaetze-2.csv', NOVEMBER);
    await expect(page.getByText(/1 vorgemerkte ausgelassen/)).toBeVisible();
    await page.getByRole('button', { name: 'Nur die Bestände übernehmen' }).click();
    await expect(page.getByRole('heading', { name: 'Keine neue Buchung eingetragen' })).toBeVisible();

    // The withdrawal is one half of a transfer into the cash box.
    await page.goto(`${base}/buchungen?open=transfer`);
    await page.getByRole('button', { name: 'Andere Hälfte anlegen' }).click();
    await sheet.getByText('Das war eine Umbuchung zwischen eigenen Konten').click();
    await sheet.getByLabel('Auf Konto').selectOption({ label: 'Barkasse' });
    await sheet.getByRole('button', { name: 'Andere Hälfte anlegen' }).click();
    await expect(sheet.getByText('Als Umbuchung verbunden.')).toBeVisible();
    await page.keyboard.press('Escape');

    // The bank names 12.50 less. The app points at the line that was left out; it is entered and the sum matches.
    await page.goto(`${base}/buchungen`);
    await page.getByLabel('Zeitraum').selectOption({ label: '01.12.2025 bis 30.11.2026' });
    await expect(page.getByRole('heading', { name: 'Die Bank hat 12,50 € weniger als Deine Buchungen' })).toBeVisible();
    await expect(page.getByText('Vorgemerkte Zeile ausgelassen')).toBeVisible();
    await sound(page);
    await page.getByRole('button', { name: 'Buchung eintragen' }).click();
    await sheet.getByLabel('Datum').fill('2026-11-30');
    await sheet.getByLabel('Betrag').fill('12,50');
    await sheet.getByLabel('An wen?').fill('Apotheke am Markt');
    await sheet.getByLabel('Wofür?').fill('Zuzahlung Medikamente');
    await sheet.getByRole('button', { name: 'Eintragen' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('.sumbar')).toContainText('stimmt mit der Bank');
    await expect(page.locator('.sumbar .ds')).toHaveAttribute('data-state', 'geprueft');

    // The receipt of the pharmacy, the statement of the bank, the cash counted.
    await page.goto(`${base}/belege`);
    await page.getByLabel(/^(Foto|Datei) für Apotheke am Markt/).and(page.locator('input')).first().setInputFiles({ name: 'apotheke.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(page.getByRole('region', { name: 'Zugeordnete Belege' }).getByRole('listitem')).toContainText('Zuzahlung Medikamente');
    await page.goto(`${base}/buchungen`);
    await page.getByRole('navigation', { name: 'Konto wechseln' }).getByRole('link', { name: 'Barkasse' }).click();
    await page.getByLabel('Zeitraum').selectOption({ label: '01.12.2025 bis 30.11.2026' });
    await page.getByRole('button', { name: 'Kasse zählen' }).click();
    await sheet.getByLabel('Datum').fill('2026-11-30');
    await sheet.getByLabel('Bestand').fill('70');
    await sheet.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.locator('.sumbar')).toContainText('70,00');

    // The list of assets of the first day comes before the first account.
    await page.goto(`${base}/papiere`);
    await page.getByRole('button', { name: /^Vermögensverzeichnis.*Beginnen$/ }).click();
    const none = page.getByRole('group', { name: 'Was gibt es nicht?' });
    await expect(none).toBeVisible();
    for (const box of await none.getByRole('checkbox').all()) await box.check();
    await page.getByRole('button', { name: 'Speichern' }).click();
    await finish(page);
    await handIn(page, '2026-01-15');

    // The yearly account: 1,220.00 + 1,360.45 - 1,042.50 = 1,537.95.
    await page.goto(`${base}/papiere`);
    await page.getByRole('button', { name: 'Rechnungslegung, bis 30.11.2026: Beginnen' }).click();
    await expect(page.locator('.add .ds')).toContainText('1.537,95');
    await sound(page);
    await finish(page);
    const file = await page.request.get((await page.getByRole('link', { name: 'Drucken' }).getAttribute('href'))!);
    expect(file.headers()['content-type']).toBe('application/pdf');
    await handIn(page, '2026-12-20');
    await sound(page);

    // The court asks: version 2, version 1 stays.
    await page.getByRole('button', { name: 'Korrektur beginnen' }).click();
    await sheet.getByLabel('Warum?').fill('Beleg der Apotheke vergessen');
    await sheet.getByRole('button', { name: 'Korrektur beginnen' }).click();
    await expect(page.getByText('Grund der Korrektur: Beleg der Apotheke vergessen')).toBeVisible();
    await finish(page);
    await handIn(page, '2026-12-27');
    await page.getByRole('link', { name: 'Alle Papiere' }).click();
    await expect(page.getByRole('link', { name: 'Fassung 1' })).toBeVisible();

    // The next year starts with the balance the court has on paper.
    await expect(page.getByRole('heading', { name: '01.12.2026 bis 30.11.2027' })).toBeVisible();
    await page.goto(base);
    await expect(page.getByRole('heading', { level: 1, name: 'Rechnungsjahr 2026/27' })).toBeVisible();
    await expect(page.getByText('Bestand am 01.12.2026').locator('..')).toContainText('1.537,95');
    await sound(page);
  });
}
