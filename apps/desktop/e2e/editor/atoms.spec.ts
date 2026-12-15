// e2e tests of inserting each atom kind and of undo and redo (docs/M3-DESIGN.md Section 5.7, A5, A6).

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

/** Fill the TeX of the open math dialog and apply it. */
async function applyMath(page: import('@playwright/test').Page, latex: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: editorText('editor.math.title') });
  await expect(dialog).toBeVisible();
  // The display math dialog also has a "Label" field, so target the TeX field by its name.
  await dialog.locator('[name="latex"]').fill(latex);
  await dialog.getByRole('button', { name: editorText('editor.math.apply') }).click();
  await expect(dialog).toBeHidden();
}

test.describe('insert each atom kind', () => {
  test('a citation from the picker is a bracketed citation atom', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await focusEditorEnd(page);
    await page.keyboard.press('Control+Shift+c');
    await expect(page.locator('.ps-picker [role="listbox"]')).toBeVisible();
    const before = await editorBox(page).locator('.ps-citation').count();
    await page.keyboard.press('Enter');
    await expect(editorBox(page).locator('.ps-citation')).toHaveCount(before + 1);
  });

  test('a figure reference from the picker is a reference atom', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.press('Control+Shift+f');
    await expect(page.locator('.ps-picker [role="listbox"]')).toBeVisible();
    const before = await editorBox(page).locator('.ps-citation--reference').count();
    await page.keyboard.press('Enter');
    await expect(editorBox(page).locator('.ps-citation--reference')).toHaveCount(before + 1);
  });

  test('inline math is an inline math atom', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.press('Control+Shift+m');
    await applyMath(page, 'a^2 + b^2');
    await expect(editorBox(page).locator('.ps-math:not(.ps-display-math)')).toHaveCount(1);
  });

  test('display math is a display math atom', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    const displayMath = editorBox(page).locator('.ps-display-math');
    const before = await displayMath.count();
    await runCommand(page, editorText('palette.display_math'));
    await applyMath(page, 'E = mc^2');
    await expect(displayMath).toHaveCount(before + 1);
  });

  test('a footnote is a footnote reference atom', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    const before = await editorBox(page).locator('.ps-footnote-ref').count();
    await page.keyboard.press('Control+Alt+f');
    await expect(editorBox(page).locator('.ps-footnote-ref')).toHaveCount(before + 1);
  });
});

test.describe('undo and redo', () => {
  test('undo and redo of typed text', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.type(' UNIQUEWORD');
    await expect(editorBox(page)).toContainText('UNIQUEWORD');
    await page.keyboard.press('Control+z');
    await expect(editorBox(page)).not.toContainText('UNIQUEWORD');
    await page.keyboard.press('Control+Shift+z');
    await expect(editorBox(page)).toContainText('UNIQUEWORD');
  });

  test('undo and redo of a citation atom', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await focusEditorEnd(page);
    const citations = editorBox(page).locator('.ps-citation');
    await expect(citations).toHaveCount(2);
    await page.keyboard.press('Control+Shift+c');
    await expect(page.locator('.ps-picker [role="listbox"]')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(citations).toHaveCount(3);
    // One undo step gives back the "@", the filter text and the atom together.
    await page.keyboard.press('Control+z');
    await expect(citations).toHaveCount(2);
    await page.keyboard.press('Control+Shift+z');
    await expect(citations).toHaveCount(3);
  });
});
