import { expect, test } from '@playwright/test';
import { draftPaper, workedYear, YEAR_1 } from '../tests/betreuung/fixtures.ts';
import { audit, signIn, withDb } from './helpers.ts';

test('accessibility: no serious or critical axe findings on any page of a guardianship', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  const { id, giro, paper } = await withDb(async (db, org) => {
    const w = await workedYear(db, org);
    return { id: w.g.id, giro: w.accounts.current, paper: await draftPaper(db, w.g, 'account', YEAR_1) };
  });
  const found: string[] = [];
  for (const route of ['/betreuungen', '/betreuungen/neu', ...['', '/fristen', '/kontakte', '/angaben', '/buchungen', '/zeitraeume', `/import/${giro}`, '/daten', '/belege', '/belege?view=statements', '/vermoegen', '/papiere', `/papiere/${paper}`].map((r) => `/b/${id}${r}`)]) {
    await page.goto(`/app${route}`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('main h1').first()).toBeVisible();
    found.push(...(await audit(page, route)));
  }
  expect(found).toEqual([]);
});
