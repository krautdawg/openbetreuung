import { expect, test } from '@playwright/test';
import { addAccount, addEntry, addGuardianship, addPeriod, addStatement, eur, YEAR_1 } from '../tests/betreuung/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** L2: income, a handover without money in the box, the withdrawal that was missing, the receipt to sign, and a planted difference. */
test.beforeEach(({ page }) => signIn(page));

/** The day field of a form. */
const DAY = 'Datum';

test('enter income, add the missing withdrawal for a handover, print the receipt', async ({ page }) => {
  const g = await withDb(async (db, org) => {
    const c = await addGuardianship(db, org, { person: { first_name: 'Ledger', last_name: 'Beispiel' } });
    await addPeriod(db, c, YEAR_1.to);
    return { id: c.id, giro: await addAccount(db, c, 'current', 'Girokonto', eur(1000)), cash: await addAccount(db, c, 'cash', 'Barkasse', eur(25)) };
  });
  await page.goto(`/app/b/${g.id}/buchungen/${g.giro}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Girokonto' })).toBeVisible();
  const form = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Buchung eintragen' }).click();
  await form.getByRole('button', { name: 'Einnahme' }).click();
  await form.getByLabel(DAY).fill('2026-05-04');
  await form.getByLabel('Betrag').fill('1.187,32');
  await form.getByLabel('Von wem?').fill('Rentenversicherung');
  await form.getByLabel('Wofür?').fill('Altersrente Mai');
  await form.getByRole('button', { name: 'Eintragen' }).click();
  await expect(form).toBeHidden();
  const row = page.getByRole('row', { name: /Rentenversicherung/ });
  await expect(row).toContainText('1.187,32');
  await expect(row).toContainText('fehlt noch');

  // 40 euros out of a box that holds 25: the app names the 15 that are missing and offers the way.
  await page.getByRole('navigation', { name: 'Konto wechseln' }).getByRole('link', { name: 'Barkasse' }).click();
  await page.getByRole('button', { name: 'Buchung eintragen' }).click();
  await form.getByLabel(DAY).fill('2026-05-10');
  await form.getByLabel('Betrag').fill('40');
  await form.getByLabel('Wofür?').fill('Taschengeld Mai');
  await form.getByRole('button', { name: 'Eintragen' }).click();
  await expect(form.getByRole('alert')).toContainText('würden 15,00 € fehlen');
  await form.getByRole('button', { name: 'Abhebung nachtragen' }).click();
  await expect(form.getByLabel('Von Konto')).toHaveValue(g.giro);
  await expect(form.getByLabel('Auf Konto')).toHaveValue(g.cash);
  await expect(form.getByLabel('Betrag')).toHaveValue('15,00');
  await form.getByLabel('Betrag').fill('50');
  await form.getByRole('button', { name: 'Eintragen' }).click();
  // The expense is still there and passes now.
  await expect(form.getByLabel('Wofür?')).toHaveValue('Taschengeld Mai');
  await expect(form.getByLabel('Betrag')).toHaveValue('40,00');
  await form.getByRole('button', { name: 'Eintragen' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('row', { name: /Umbuchung von: Girokonto/ })).toContainText('50,00');
  await expect(page.locator('.sumbar')).toContainText('35,00');

  await page.getByRole('button', { name: 'Taschengeld Mai' }).click();
  const pdf = page.waitForEvent('download');
  await form.getByRole('link', { name: 'Quittung zum Unterschreiben (PDF)' }).click();
  expect((await pdf).suggestedFilename()).toBe('Quittung-2026-05-10.pdf');
  await form.getByRole('button', { name: 'Schließen' }).click();
  await expect(form).toBeHidden();
});

test('find a planted difference: the app points at the swapped digits, the correction closes the sum', async ({ page }) => {
  const g = await withDb(async (db, org) => {
    const c = await addGuardianship(db, org, { person: { first_name: 'Planted', last_name: 'Beispiel' } });
    await addPeriod(db, c, YEAR_1.to);
    const giro = await addAccount(db, c, 'current', 'Girokonto', eur(1000));
    await addEntry(db, c, giro, '2026-10-05', eur(-45), 'Apotheke');
    await addEntry(db, c, giro, '2026-10-06', eur(-20), 'Überweisung');
    await addEntry(db, c, giro, '2026-10-07', eur(-9), 'Zeitschrift', { status: 'proposed', via_agent: true });
    await addStatement(db, c, giro, YEAR_1.to, eur(926));
    return { id: c.id, giro };
  });
  await page.goto(`/app/b/${g.id}/buchungen`);
  await expect(page.getByRole('heading', { name: 'Die Bank hat 9,00 € weniger als Deine Buchungen' })).toBeVisible();
  await expect(page.locator('.sumbar .ds')).toHaveAttribute('data-state', 'offen');
  const cause = page.getByRole('listitem').filter({ hasText: 'Vielleicht ein Zahlendreher' });
  await cause.getByRole('button', { name: 'Ansehen' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Korrigieren' }).click();
  await sheet.getByLabel('Betrag').fill('54');
  await sheet.getByLabel('Warum korrigierst Du?').fill('Zahlendreher');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(sheet.getByText('Buchung korrigiert')).toBeVisible();
  await sheet.getByRole('button', { name: 'Schließen' }).click();
  await expect(page.locator('.sumbar')).toContainText('stimmt mit der Bank');
  await expect(page.locator('.sumbar .ds')).toHaveAttribute('data-state', 'geprueft');
  await expect(page.getByRole('row', { name: /storniert/ })).toContainText('45,00');

  // The two lists the overview links to.
  await page.getByRole('link', { name: 'Wofür war das? 1' }).click();
  await page.getByLabel('Wofür war das: Überweisung').fill('Taxi zum Augenarzt');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Hier wartet nichts.')).toBeVisible();
  await page.goto(`/app/b/${g.id}/buchungen?status=proposed`);
  await page.getByRole('button', { name: 'Bestätigen' }).click();
  await expect(page.getByText('Hier wartet nichts.')).toBeVisible();
});

test('the court moves the cut-off: the page says how many bookings changed the period', async ({ page }) => {
  const id = await withDb(async (db, org) => {
    const c = await addGuardianship(db, org, { person: { first_name: 'Stichtag', last_name: 'Beispiel' } });
    await addPeriod(db, c, YEAR_1.to);
    const giro = await addAccount(db, c, 'current', 'Girokonto', eur(1000));
    await addEntry(db, c, giro, '2026-11-05', eur(-10), 'Porto');
    await addEntry(db, c, giro, '2026-12-05', eur(-10), 'Porto');
    return c.id;
  });
  await page.goto(`/app/b/${id}/zeitraeume`);
  await page.getByRole('listitem').filter({ hasText: '31.10.2026' }).getByRole('button', { name: 'Stichtag ändern' }).click();
  await page.getByLabel('Letzter Tag des Zeitraums').fill('2026-12-31');
  await page.getByLabel('Das Gericht hat diesen Tag bestimmt').check();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('2 Buchungen gehören jetzt zu einem anderen Zeitraum.')).toBeVisible();
  await expect(page.getByRole('heading', { name: '01.11.2025 bis 31.12.2026' })).toBeVisible();
});
