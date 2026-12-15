// e2e tests of the command palette and the editor keyboard shortcuts (docs/M3-DESIGN.md Section 12, A14).

import {
  editorBox,
  editorText,
  expect,
  focusEditorEnd,
  openEditorProject,
  openSection,
  runCommand,
  test,
  text,
} from '../fixtures';

/** Type a word at the end and select it. */
async function typeAndSelect(page: import('@playwright/test').Page, word: string): Promise<void> {
  await focusEditorEnd(page);
  await page.keyboard.type(` ${word}`);
  for (let i = 0; i < word.length; i += 1) await page.keyboard.press('Shift+ArrowLeft');
}

test.describe('the command palette and the editor shortcuts', () => {
  test('Control+K opens the palette and filters the commands', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: text('palette.label') });
    await expect(palette).toBeVisible();
    await page.keyboard.type(editorText('palette.bold'));
    // The list has the editor command "Bold".
    await expect(palette.getByRole('option', { name: editorText('palette.bold') })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  });

  test('Ctrl+B makes the selection bold and Ctrl+B again removes the bold', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await typeAndSelect(page, 'boldword');
    await page.keyboard.press('Control+b');
    await expect(editorBox(page).locator('strong', { hasText: 'boldword' })).toHaveCount(1);
    await page.keyboard.press('Control+b');
    await expect(editorBox(page).locator('strong', { hasText: 'boldword' })).toHaveCount(0);
  });

  test('Ctrl+I makes the selection italic', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await typeAndSelect(page, 'italicword');
    await page.keyboard.press('Control+i');
    await expect(editorBox(page).locator('em', { hasText: 'italicword' })).toHaveCount(1);
  });

  test('the palette command "Bold" makes the selection bold', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await typeAndSelect(page, 'paletteword');
    await runCommand(page, editorText('palette.bold'));
    await expect(editorBox(page).locator('strong', { hasText: 'paletteword' })).toHaveCount(1);
  });

  test('the palette command "Heading 2" makes the block a level-2 heading', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    // A new, empty paragraph with a unique word.
    await page.keyboard.press('Enter');
    await page.keyboard.type('HeadingTarget');
    await runCommand(page, editorText('palette.heading_2'));
    await expect(editorBox(page).locator('h2', { hasText: 'HeadingTarget' })).toHaveCount(1);
  });

  test('Ctrl+S saves the file now', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.type(' a change to save');
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.saved'), {
      timeout: 5000,
    });
  });
});
