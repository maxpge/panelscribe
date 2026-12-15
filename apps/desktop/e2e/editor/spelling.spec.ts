// e2e tests of the spell check (docs/M3-DESIGN.md Section 10.8, A13).
//
// The mock spell check marks each word that it does not know. It does not know the words of
// MOCK_MISSPELLED_WORDS (for example "teh" and "recieved"), and it does not know a made-up word such
// as "zzytok". It knows the words of the project files and of dictionary.txt.

import {
  editorBox,
  editorText,
  expect,
  focusEditorEnd,
  openEditorProject,
  openSection,
  readMockFile,
  test,
  text,
} from '../fixtures';

/** Open the spelling menu on the first marked word. */
async function openSpellingMenu(
  page: import('@playwright/test').Page,
  word: string,
): Promise<void> {
  const mark = editorBox(page).locator('.ps-spelling', { hasText: word });
  await expect(mark).toHaveCount(1, { timeout: 8000 });
  await mark.click();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu')).toBeVisible();
}

test.describe('the spell check', () => {
  test('a word that the spell check does not know gets a mark', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.type(' teh');
    const mark = editorBox(page).locator('.ps-spelling', { hasText: 'teh' });
    await expect(mark).toHaveCount(1, { timeout: 8000 });
    await expect(mark).toHaveText('teh');
  });

  test('a misspelled word in a code span gets no mark (the spell check skips code)', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    // Type "recieved" inside a code span, then a normal misspelling "teh" in text.
    await page.keyboard.type(' ');
    await page.keyboard.press('Control+e');
    await page.keyboard.type('recieved');
    await page.keyboard.press('Control+e');
    await page.keyboard.type(' teh');
    // The text misspelling is marked (the check runs); the code span is not.
    await expect(editorBox(page).locator('.ps-spelling', { hasText: 'teh' })).toHaveCount(1, {
      timeout: 8000,
    });
    await expect(editorBox(page).locator('.ps-spelling', { hasText: 'recieved' })).toHaveCount(0);
  });

  test('the citations and math of the rich introduction have no spelling marks', async ({
    page,
  }) => {
    await openEditorProject(page, 'rich');
    await openSection(page, text('nav.introduction'));
    await focusEditorEnd(page);
    // Wait for a spell pass. The known project words give no marks, and the atoms are skipped.
    await expect(editorBox(page).locator('.ps-citation .ps-spelling')).toHaveCount(0);
    await expect(editorBox(page).locator('.ps-math .ps-spelling')).toHaveCount(0);
    await expect(editorBox(page).locator('.ps-spelling')).toHaveCount(0);
  });

  test('"Add to the project dictionary" writes the word to dictionary.txt', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.type(' zzytok');
    await openSpellingMenu(page, 'zzytok');
    await page.getByRole('menuitem', { name: editorText('spelling.add') }).click();
    // The word is now in the project dictionary.
    await expect
      .poll(() => readMockFile(page, 'dictionary.txt'), { timeout: 5000 })
      .toContain('zzytok');
    // The editor reads dictionary.txt again, so the mark goes away.
    await expect(editorBox(page).locator('.ps-spelling', { hasText: 'zzytok' })).toHaveCount(0, {
      timeout: 8000,
    });
  });

  test('"Ignore" removes the mark for the session', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.type(' zzytok');
    await openSpellingMenu(page, 'zzytok');
    await page.getByRole('menuitem', { name: editorText('spelling.ignore') }).click();
    await expect(editorBox(page).locator('.ps-spelling', { hasText: 'zzytok' })).toHaveCount(0, {
      timeout: 8000,
    });
  });

  test('the spelling language changes which words the spell check marks', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    // "organization" is only in en-US, "organisation" only in en-GB (neither is a science word, so
    // the spell check does not accept them unconditionally); exactly one is marked in each language.
    await page.keyboard.type(' organization organisation');
    const us = editorBox(page).locator('.ps-spelling', { hasText: 'organization' });
    const gb = editorBox(page).locator('.ps-spelling', { hasText: 'organisation' });
    await expect(async () => {
      expect((await us.count()) + (await gb.count())).toBe(1);
    }).toPass({ timeout: 8000 });
    const usMarkedBefore = (await us.count()) === 1;
    // Change the spelling language. The marked word and the correct word swap.
    await page.getByTestId('spelling-language').click();
    await expect(usMarkedBefore ? gb : us).toHaveCount(1, { timeout: 8000 });
    await expect(usMarkedBefore ? us : gb).toHaveCount(0);
  });
});
