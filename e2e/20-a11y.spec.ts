import { expect, test } from '@playwright/test';
import { audit, signIn } from './helpers.ts';

const ROUTES = [
  '/', '/aufgaben', '/personen', '/kommunikation', '/dokumente',
  '/einstellungen', '/einstellungen/email', '/einstellungen/datenschutz', '/einstellungen/export',
  '/einstellungen/felder', '/einstellungen/sicherheit', '/einstellungen/zugaenge', '/einstellungen/rollen', '/einstellungen/api', '/einstellungen/webhooks', '/einstellungen/protokoll', '/einstellungen/agenten',
];

test('accessibility: no serious or critical axe findings on any admin route', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  const found: string[] = [];
  for (const route of ROUTES) {
    await page.goto(`/app${route}`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('main h1, main h2').first()).toBeVisible();
    found.push(...(await audit(page, route)));
  }
  expect(found).toEqual([]);
});

test('accessibility: sign-in, landing page and an open person sheet', async ({ page }) => {
  // Not signed in yet: the sign-in page first.
  await page.goto('/app/anmelden');
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
  const found = await audit(page, '/anmelden');
  await page.goto('/');
  found.push(...(await audit(page, 'landing')));
  await signIn(page);
  await page.goto('/app/personen?neu=1');
  await expect(page.getByRole('dialog')).toBeVisible();
  found.push(...(await audit(page, 'person sheet')));
  expect(found).toEqual([]);
});

test('keyboard: skip link first, palette opens and closes from the keyboard', async ({ page }) => {
  await signIn(page);
  await page.goto('/app/personen');
  await expect(page.getByRole('heading', { name: 'Personen', level: 1 })).toBeVisible();
  // From the top of the document, as after a fresh page load.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Zum Inhalt springen' })).toBeInViewport();
  await expect(page.getByRole('link', { name: 'Zum Inhalt springen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog');
  await expect(palette).toBeVisible();
  await page.keyboard.type('Einstellungen');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/app\/einstellungen$/);
  await expect(palette).toBeHidden();
});
