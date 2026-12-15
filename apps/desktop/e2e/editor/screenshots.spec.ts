// Screenshots of the section editor for docs/screenshots/ (M3).
// The files are outputs for review. The test does not compare pixels. A later step copies the
// reviewed files to docs/screenshots/ with the prefix "m3-".

import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import {
  editorText,
  expect,
  externalWrite,
  focusEditorEnd,
  openEditorProject,
  openSection,
  readMockFile,
  runCommand,
  test,
  text,
} from '../fixtures';

const SCREENSHOT_DIR = fileURLToPath(new URL('../screenshots/', import.meta.url));
const METHODS = 'sections/methods.md';

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });

/** Move the pointer away, so that no element shows its hover state. Then write the screenshot. */
async function shoot(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${SCREENSHOT_DIR}${name}.png` });
}

test.describe('editor screenshots', () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', 'Only the Chromium project writes screenshots.');
  });

  for (const mode of ['light', 'dark'] as const) {
    test(`the section editor in ${mode} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode });
      await openEditorProject(page, 'rich');
      await expect(page.locator('html')).toHaveAttribute('data-colour-mode', mode);
      await openSection(page, text('nav.introduction'));
      await expect(page.locator('.ps-editor')).toBeVisible();
      // Wait for a citation chip, so the atoms are on the screen.
      await expect(page.locator('.ps-citation').first()).toBeVisible();
      await shoot(page, `m3-editor-${mode}`);
    });
  }

  test('focus mode', async ({ page }) => {
    await openEditorProject(page, 'rich');
    await openSection(page, text('nav.introduction'));
    await expect(page.locator('.ps-editor')).toBeVisible();
    await runCommand(page, text('palette.toggle_focus_mode'));
    await expect(page.locator('.shell')).toHaveClass(/focus-mode/);
    await expect(page.getByTestId('focus-mode-message')).toBeVisible();
    await shoot(page, 'm3-focus');
  });

  test('the "@" picker', async ({ page }) => {
    await openEditorProject(page, 'rich');
    await openSection(page, text('nav.introduction'));
    await focusEditorEnd(page);
    await page.keyboard.type(' @');
    await expect(page.locator('.ps-picker [role="listbox"]')).toBeVisible();
    await expect(page.locator('.ps-picker [role="option"]').first()).toBeVisible();
    await shoot(page, 'm3-picker');
  });

  test('the conflict message', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const original = await readMockFile(page, METHODS);
    await focusEditorEnd(page);
    await page.keyboard.type(' A local change.');
    await externalWrite(
      page,
      METHODS,
      `${original}\n\nAn external program added this paragraph.\n`,
    );
    const alert = page.locator('.ps-editor-conflict');
    await expect(alert).toBeVisible();
    await expect(
      alert.getByRole('button', { name: editorText('editor.conflict.load') }),
    ).toBeVisible();
    await shoot(page, 'm3-conflict');
  });

  test('a read-only file', async ({ page }) => {
    await openEditorProject(page, 'limits');
    await openSection(page, 'limit-too-deep');
    await expect(page.locator('.ps-editor-bar')).toContainText(
      editorText('editor.read_only.too_deep').replace(/\s*\{[^}]*\}/g, ''),
      { timeout: 15000 },
    );
    await expect(page.getByTestId('status-read-only')).toBeVisible();
    await shoot(page, 'm3-readonly');
  });
});
