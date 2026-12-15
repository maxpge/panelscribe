// e2e tests of open, type, autosave and the last place (docs/M3-DESIGN.md Section 16.2, A3, A4, A12).

import {
  editorBox,
  expect,
  focusEditorEnd,
  openEditorProject,
  openSection,
  readMockFile,
  test,
  text,
  windowState,
} from '../fixtures';

const METHODS = 'sections/methods.md';

test.describe('the section editor opens and saves', () => {
  test('type, wait and the text is on the disk in less than 2 s (A3, A4)', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const before = await readMockFile(page, METHODS);
    expect(before).toContain('cubic millimetres.');

    await focusEditorEnd(page);
    await page.keyboard.type(' We also used calipers.');

    // The text is on the disk in less than 2 s after the last key (A4). The autosave waits 1 s.
    await expect
      .poll(() => readMockFile(page, METHODS), { timeout: 2000 })
      .toContain('cubic millimetres. We also used calipers.');
    await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.saved'));

    // The file still parses: the canonical form has no new text and no removed text.
    const after = await readMockFile(page, METHODS);
    expect(after.startsWith('## Imaging {#sec:imaging}')).toBe(true);
    expect(after.endsWith(':::\n')).toBe(true);
  });

  test('the word count and the outline update after a change', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const words = page.getByTestId('status-words');
    await expect(words).toBeVisible();
    const first = await words.innerText();
    await focusEditorEnd(page);
    await page.keyboard.type(' one two three four five');
    await expect(words).not.toHaveText(first);
    // The outline has the section total and the two headings of the Methods text.
    const outline = page.getByTestId('outline');
    await expect(outline).toContainText(text('nav.methods'));
    await expect(outline.getByRole('link', { name: /Imaging/ })).toBeVisible();
    await expect(outline.getByRole('link', { name: /Growth model/ })).toBeVisible();
  });

  test('the editor opens a file again at the last place of the cursor (A12)', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    // The place is written 2 s after the selection stops.
    await page.waitForTimeout(2600);

    // A reload starts the mock project again, but keeps editor-state.json in sessionStorage.
    await page.reload();
    await page.getByRole('button', { name: text('start.open'), exact: true }).click();
    await openSection(page, text('nav.methods'));
    await expect(editorBox(page)).toBeVisible();
    await page.waitForTimeout(500);

    // The restored cursor is at the end of the last block, not at the start of the file.
    await page.evaluate(() =>
      (document.querySelector('.ps-editor') as HTMLElement | null)?.focus(),
    );
    await page.keyboard.type('HERE');
    const dom = (await editorBox(page).innerText()).replace(/\s+/g, '');
    expect(dom).toMatch(/millimetres\.?HERE/);
    expect(dom.startsWith('HERE')).toBe(false);
  });

  test('an open with no edit makes no record, no snapshot and no write', async ({ page }) => {
    // The scenario "large" has the document test of 117,243 characters in the Discussion.
    await openEditorProject(page, 'large');
    for (const name of ['nav.introduction', 'nav.discussion', 'nav.methods']) {
      await openSection(page, text(name));
      await expect(editorBox(page)).toBeVisible();
      await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.saved'));
      // A click moves the cursor and runs transactions with no change of the text.
      await editorBox(page).click();
      // The autosave waits 1 s and the recovery log 0.5 s.
      await page.waitForTimeout(1600);
    }
    const calls = await page.evaluate(() => window.__panelscribeMock?.writeCalls() ?? null);
    expect(calls).toEqual([]);
    await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.saved'));
  });

  test('a read-only file that was only viewed does not stop the close of the window', async ({
    page,
  }) => {
    await openEditorProject(page, 'limits');
    await openSection(page, 'limit-export-change');
    await expect(page.locator('.ps-editor-bar')).toBeVisible();
    await page.waitForTimeout(1600);
    expect(await page.evaluate(() => window.__panelscribeMock?.writeCalls() ?? null)).toEqual([]);
    await page.evaluate(() => window.__panelscribeMock?.requestClose());
    await expect.poll(async () => (await windowState(page)).closed).toBe(true);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });
});
