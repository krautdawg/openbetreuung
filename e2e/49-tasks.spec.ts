import { expect, test } from '@playwright/test';
import { signIn } from './helpers.ts';

test('tasks: add a task for myself, tick it off (no navigation entry, the page stays)', async ({ page }) => {
  await signIn(page);
  await page.goto('/app/aufgaben');
  const form = page.getByRole('form', { name: 'Neue Aufgabe' });
  await form.getByLabel('Aufgabe').fill('Raumplan für 2027 abstimmen');
  await form.getByRole('button', { name: 'Aufgabe anlegen' }).click();
  await expect(page.getByRole('list', { name: 'Aufgaben' })).toContainText('Raumplan für 2027 abstimmen');
  await expect(page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: 'Aufgaben' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Raumplan für 2027 abstimmen erledigt' }).click();
  await page.getByRole('group', { name: 'Ansicht' }).getByRole('button', { name: 'Erledigt' }).click();
  await expect(page.getByRole('checkbox', { name: 'Raumplan für 2027 abstimmen erledigt' })).toBeChecked();
});
