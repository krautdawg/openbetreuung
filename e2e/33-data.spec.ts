import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { addAccount, addEntry, addGuardianship, addReceipt, filePaper } from '../tests/betreuung/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** Export of one guardianship, then its deletion by hand once it is closed. */
test('export, close, delete', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  const g = await withDb(async (db, org) => {
    const made = await addGuardianship(db, org, { effective_on: '2026-11-01', books_from: '2026-11-01', person: { first_name: 'Alwine', last_name: 'Muster' } });
    const account = await addAccount(db, made, 'current', 'Girokonto', 50_000);
    await addReceipt(db, made, 'Apotheke', [await addEntry(db, made, account, '2026-11-12', -1_850, 'Salbe')]);
    // A finished paper is what keeps a running guardianship from being deleted.
    await filePaper(db, made, 'account', { from: '2026-11-01', to: '2026-11-30' }, '2026-12-01');
    return made;
  });
  await page.goto(`/app/b/${g.id}/daten`);
  await expect(page.getByText('Diese Betreuung lässt sich noch nicht löschen.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Endgültig löschen' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Export erstellen' }).click();
  const button = page.getByRole('button', { name: 'Herunterladen' });
  await expect(button).toBeVisible({ timeout: 60_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
  const zip = readFileSync((await download.path())!);
  expect(zip.subarray(0, 2).toString()).toBe('PK');
  expect(zip.includes('Girokonto')).toBe(true);

  // Closed (the dialog for it has its own spec): now it can go, by typing the name.
  await withDb((db) => db.updateTable('guardianship').set({ status: 'closed', end_reason: 'lifted', end_on: '2026-12-01' }).where('id', '=', g.id).execute());
  await page.reload();
  const name = page.getByLabel(/Zur Bestätigung den Namen eintippen/);
  const remove = page.getByRole('button', { name: 'Endgültig löschen' });
  await expect(remove).toBeDisabled();
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  }
  await name.fill('Alwine Muter');
  await remove.click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  expect(await withDb((db) => db.selectFrom('guardianship').select('id').where('id', '=', g.id).execute())).toHaveLength(1);
  await name.fill('Alwine Muster');
  await remove.click();
  await expect(page).not.toHaveURL(new RegExp(g.id));
  const left = await withDb(async (db) => [
    ...(await db.selectFrom('guardianship').select('id').where('id', '=', g.id).execute()),
    ...(await db.selectFrom('ledger_entry').select('id').where('guardianship_id', '=', g.id).execute()),
    ...(await db.selectFrom('file').select('id').where('guardianship_id', '=', g.id).execute()),
  ]);
  expect(left).toEqual([]);
});
