// Screenshots of the main screens in light and dark mode.
// The files are outputs for review. The test does not compare pixels.

import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import {
  EXAMPLE,
  expect,
  openApp,
  openExampleProject,
  openScenario,
  showInspectorTab,
  test,
  text,
} from './fixtures';

const SCREENSHOT_DIR = fileURLToPath(new URL('./screenshots/', import.meta.url));

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });

/** Move the pointer away, so that no element shows its hover state. Then write the screenshot. */
async function shoot(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${SCREENSHOT_DIR}${name}.png` });
}

for (const mode of ['light', 'dark'] as const) {
  test.describe(`screenshots in ${mode} mode`, () => {
    test.beforeEach(async ({ page }, testInfo) => {
      test.skip(
        testInfo.project.name !== 'chromium',
        'Only the Chromium project writes screenshots.',
      );
      await page.emulateMedia({ colorScheme: mode });
    });

    test(`the start screen and the open project in ${mode} mode`, async ({ page }) => {
      await openApp(page);
      await expect(page.locator('html')).toHaveAttribute('data-colour-mode', mode);
      await expect(page.getByRole('list', { name: text('recent.title') })).toBeVisible();
      await shoot(page, `start-${mode}`);
      await openExampleProject(page);
      await expect(page.getByTestId('story')).toContainText(EXAMPLE.story[0]);
      await shoot(page, `project-${mode}`);
    });

    test(`the History tab in ${mode} mode`, async ({ page }) => {
      await openApp(page);
      await openExampleProject(page);
      await page.keyboard.press('Control+Shift+S');
      await page.keyboard.type('Sent to PI');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeHidden();
      await showInspectorTab(page, text('inspector.history'));
      await expect(page.getByTestId('history-size')).toBeVisible();
      // Wait until the quiet message goes away, so that the status bar shows only the milestone.
      await expect(page.getByTestId('status-notice')).toHaveText('', { timeout: 5000 });
      await shoot(page, `history-${mode}`);
    });

    test(`the Trash tab in ${mode} mode`, async ({ page }) => {
      await openApp(page);
      await openExampleProject(page);
      const navigator = page.getByRole('navigation', { name: text('nav.label') });
      await navigator.getByRole('button', { name: new RegExp(EXAMPLE.story[1]) }).click();
      await page.getByRole('button', { name: text('result.move_to_trash') }).click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: text('result.move_to_trash') })
        .click();
      await expect(page.getByRole('alertdialog')).toBeHidden();
      await navigator.getByRole('button', { name: text('nav.overview'), exact: true }).click();
      await showInspectorTab(page, text('inspector.trash'));
      await expect(page.getByTestId('trash-entry')).toHaveCount(1);
      await expect(page.getByTestId('status-notice')).toHaveText('', { timeout: 5000 });
      await shoot(page, `trash-${mode}`);
    });

    test(`the recovery dialog in ${mode} mode`, async ({ page }) => {
      await openScenario(page, 'recovery');
      const dialog = page.getByRole('dialog', { name: text('recovery.title') });
      await expect(dialog.getByTestId('recovered-edit')).toHaveCount(2);
      await shoot(page, `recovery-${mode}`);
    });
  });
}
