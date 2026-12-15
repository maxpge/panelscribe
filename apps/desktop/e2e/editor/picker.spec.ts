// e2e tests of the "@" picker with the keyboard only (docs/M3-DESIGN.md Section 5.8, A9, A10).

import {
  editorBox,
  editorText,
  expect,
  focusEditorEnd,
  openEditorProject,
  openSection,
  test,
  text,
} from '../fixtures';

// Each editor has its own listbox ID: ps-picker-listbox-<number>.
const LISTBOX = '.ps-picker [role="listbox"]';

/** Open the picker at the end of the text: a space, then "@", so "@" follows a space and opens it. */
async function openPicker(page: import('@playwright/test').Page): Promise<void> {
  await focusEditorEnd(page);
  await page.keyboard.type(' @');
  await expect(page.locator(LISTBOX)).toBeVisible();
}

test.describe('the "@" picker', () => {
  test('"@" opens the picker, the Introduction shows the literature first, and the ARIA is correct', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await openPicker(page);

    const listbox = page.locator(LISTBOX);
    await expect(listbox).toHaveAttribute('role', 'listbox');
    await expect(listbox).toHaveAttribute('aria-label', editorText('picker.label'));
    // The editor keeps the text cursor and points at the listbox and the active option.
    const editor = editorBox(page);
    const listboxId = await listbox.getAttribute('id');
    expect(listboxId).toMatch(/^ps-picker-listbox-\d+$/);
    // ARIA 1.2 does not permit aria-expanded on the role textbox.
    await expect(editor).not.toHaveAttribute('aria-expanded');
    await expect(editor).toHaveAttribute('aria-controls', listboxId ?? '');
    await expect(editor).toHaveAttribute('aria-activedescendant', `${listboxId}-option-0`);
    await expect(page.locator(`[id="${listboxId}-option-0"]`)).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // In the Introduction the literature group comes first.
    await expect(page.locator('.ps-picker-heading').first()).toHaveText(
      editorText('picker.group.literature'),
    );

    await page.keyboard.press('Escape');
    await expect(listbox).toBeHidden();
    await expect(editor).not.toHaveAttribute('aria-controls');
  });

  test('the Methods section shows the figures first', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await openPicker(page);
    await expect(page.locator('.ps-picker-heading').first()).toHaveText(
      editorText('picker.group.figures'),
    );
  });

  test('typing after "@" filters the items', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await openPicker(page);
    await page.keyboard.type('smith');
    const options = page.locator('.ps-picker-option');
    await expect(options.filter({ hasText: 'smith2020' })).toHaveCount(1);
    await expect(options.filter({ hasText: 'lee2021' })).toHaveCount(0);
  });

  test('ArrowDown moves the active option', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await openPicker(page);
    const editor = editorBox(page);
    const listboxId = await page.locator(LISTBOX).getAttribute('id');
    await expect(editor).toHaveAttribute('aria-activedescendant', `${listboxId}-option-0`);
    await page.keyboard.press('ArrowDown');
    await expect(editor).toHaveAttribute('aria-activedescendant', `${listboxId}-option-1`);
    await expect(page.locator(`[id="${listboxId}-option-1"]`)).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('Enter inserts the item as a citation atom and closes the picker', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await openPicker(page);
    await page.keyboard.press('Enter');
    await expect(page.locator(LISTBOX)).toBeHidden();
    await expect(editorBox(page).locator('.ps-citation').first()).toBeVisible();
  });

  test('Shift+Enter inserts the item and keeps the picker open', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await focusEditorEnd(page);
    // The Introduction already has two citation atoms; wait for the node views to render.
    const citations = editorBox(page).locator('.ps-citation');
    await expect(citations).toHaveCount(2);
    await page.keyboard.type(' @');
    await expect(page.locator(LISTBOX)).toBeVisible();
    await page.keyboard.press('Shift+Enter');
    // One more atom went in and the picker is still open for the next item.
    await expect(citations).toHaveCount(3);
    await expect(page.locator(LISTBOX)).toBeVisible();
    await expect(editorBox(page)).toHaveAttribute('aria-controls', /^ps-picker-listbox-\d+$/);
    await page.keyboard.press('Escape');
  });

  test('"@" in an e-mail address does not open the picker', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await focusEditorEnd(page);
    // A space then "user@": the "@" follows a letter, so it does not open the picker (an e-mail).
    await page.keyboard.type(' user@');
    await expect(page.locator(LISTBOX)).toBeHidden();
    await expect(editorBox(page)).not.toHaveAttribute('aria-controls');
  });

  test('"@" in a code block does not open the picker', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await focusEditorEnd(page);
    // A new, empty code block. "@" after a space in code does not open the picker (canOpenAt).
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+Alt+c');
    await page.keyboard.type(' @');
    await expect(page.locator(LISTBOX)).toBeHidden();
    await expect(editorBox(page)).not.toHaveAttribute('aria-controls');
  });

  test('Ctrl+Shift+F opens the picker that shows only the figures and panels', async ({ page }) => {
    await openEditorProject(page);
    // Also in the Introduction (literature first), the figure shortcut shows only the figures.
    await openSection(page, text('nav.introduction'));
    await focusEditorEnd(page);
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('Control+Shift+f');
    await expect(page.locator(LISTBOX)).toBeVisible();
    await expect(page.locator('.ps-picker-heading')).toHaveCount(1);
    await expect(page.locator('.ps-picker-heading')).toHaveText(editorText('picker.group.figures'));
    await page.keyboard.press('Escape');
  });

  test('Ctrl+Shift+C opens the picker that shows only the literature', async ({ page }) => {
    await openEditorProject(page);
    // Also in the Methods (figures first), the citation shortcut shows only the literature.
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('Control+Shift+c');
    await expect(page.locator(LISTBOX)).toBeVisible();
    await expect(page.locator('.ps-picker-heading')).toHaveCount(1);
    await expect(page.locator('.ps-picker-heading')).toHaveText(
      editorText('picker.group.literature'),
    );
    await page.keyboard.press('Escape');
  });

  test('the picker on the last visible line stays in the window (Section 5.8)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openEditorProject(page, 'large');
    await openSection(page, text('nav.discussion'));
    const editor = editorBox(page);
    await expect(editor).toBeVisible();
    const box = await editor.boundingBox();
    if (box === null) throw new Error('The editor has no box.');
    // A line near the bottom of the window.
    await page.mouse.click(box.x + 100, 740);
    await page.keyboard.press('End');
    await page.keyboard.type(' @');
    const listbox = page.locator(LISTBOX);
    await expect(listbox).toBeVisible();
    const place = await listbox.boundingBox();
    if (place === null) throw new Error('The listbox has no box.');
    expect(place.y).toBeGreaterThanOrEqual(0);
    expect(place.y + place.height).toBeLessThanOrEqual(800);
    // The popup is over the cursor, thus it does not cover the line of the cursor.
    const caret = await page.evaluate(() => {
      const range = document.getSelection()?.getRangeAt(0);
      return range?.getBoundingClientRect().top ?? 0;
    });
    expect(place.y + place.height).toBeLessThanOrEqual(caret);
  });

  test('the picker at the right side of a narrow window does not scroll the work area to the side', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 960, height: 700 });
    await openEditorProject(page);
    await openSection(page, text('nav.introduction'));
    await focusEditorEnd(page);
    await page.keyboard.press('Enter');
    await page.keyboard.type('The levels of X go up in many tumours and in many cell lines of');
    await page.keyboard.type(' @');
    const listbox = page.locator(LISTBOX);
    await expect(listbox).toBeVisible();
    const place = await listbox.boundingBox();
    if (place === null) throw new Error('The listbox has no box.');
    expect(place.x).toBeGreaterThanOrEqual(0);
    expect(place.x + place.width).toBeLessThanOrEqual(960);
    const scrolled = await page.evaluate(
      () => [...document.querySelectorAll('*')].filter((element) => element.scrollLeft > 0).length,
    );
    expect(scrolled).toBe(0);
    expect(await page.locator('.work').evaluate((element) => element.scrollLeft)).toBe(0);
  });
});
