import { expect, test } from '@playwright/test';
import { addAccount, addEntry, addGuardianship } from '../tests/betreuung/fixtures.ts';
import { signIn, withDb } from './helpers.ts';

/** L0: the navigation inside one guardianship. The pages themselves belong to the lanes. */
test.beforeEach(({ page }) => signIn(page));

const PAGES = [['Übersicht', ''], ['Buchungen', '/buchungen'], ['Belege', '/belege'], ['Vermögen', '/vermoegen'], ['Fristen', '/fristen'], ['Kontakte', '/kontakte'], ['Papiere', '/papiere']] as const;

test('start, navigation and switcher: one guardianship opens at once, every entry opens a page', async ({ page }) => {
  // None yet: the list.
  await page.goto('/app/');
  await expect(page).toHaveURL(/\/app\/betreuungen$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  const helga = await withDb(async (db, org) => {
    const g = await addGuardianship(db, org, { file_number: '12 XVII 345/25' });
    const giro = await addAccount(db, g, 'current', 'Girokonto', 100_000);
    await addEntry(db, g, giro, '2026-11-03', -4_500, 'Apotheke');
    return g.id;
  });
  await page.goto('/app/');
  await expect(page).toHaveURL(new RegExp(`/app/b/${helga}$`));
  const rail = page.locator('.rail');
  await expect(rail.locator('.case-switch')).toContainText('Helga Brinkmann');
  await expect(rail.locator('.case-switch')).toContainText('12 XVII 345/25');
  const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
  await expect(nav.getByRole('link', { name: 'Buchungen 1 offen' })).toBeVisible();
  await expect(nav.getByRole('link')).toHaveCount(PAGES.length);
  for (const [label, path] of PAGES) {
    await nav.getByRole('link', { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`/app/b/${helga}${path}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  }
  await expect(page.getByText('Es berät nicht im Einzelfall')).toBeVisible();
  for (const path of ['/angaben', '/zeitraeume', '/daten', '/import/00000000-0000-4000-8000-000000000000']) {
    await page.goto(`/app/b/${helga}${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }

  // A second one: the start is the list, the switcher leads across, the settings keep the person in view.
  const werner = await withDb(async (db, org) => (await addGuardianship(db, org, { relationship: 'child', person: { first_name: 'Werner', last_name: 'Albrecht' } })).id);
  await page.goto('/app/');
  await expect(page).toHaveURL(/\/app\/betreuungen$/);
  await page.goto(`/app/b/${helga}/fristen`);
  await rail.locator('.case-switch summary').click();
  await rail.getByRole('link', { name: 'Werner Albrecht' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/b/${werner}$`));
  await rail.getByRole('link', { name: 'Einstellungen' }).click();
  await expect(rail.locator('.case-switch')).toContainText('Werner Albrecht');
});

test('phone: five tabs, the rest behind Mehr, the name on top', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await withDb(async (db) => (await db.selectFrom('guardianship').select('id').orderBy('created_at').executeTakeFirstOrThrow()).id);
  await page.goto(`/app/b/${id}`);
  await expect(page.locator('.topbar .case-switch')).toContainText('Helga Brinkmann');
  const tabs = page.getByRole('navigation', { name: 'Hauptbereiche' });
  await expect(tabs.getByRole('link')).toHaveText([/^Übersicht/, /^Buchungen/, /^Belege/, /^Papiere/]);
  await tabs.getByRole('button', { name: 'Mehr' }).click();
  const more = page.getByRole('dialog');
  // In this order; an extension may add its own entries after them.
  for (const [i, name] of [/^Vermögen/, /^Fristen/, /^Kontakte/, /^Einstellungen/].entries()) await expect(more.getByRole('listitem').getByRole('link').nth(i)).toHaveText(name);
  await more.getByRole('link', { name: 'Fristen' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/b/${id}/fristen$`));
});
