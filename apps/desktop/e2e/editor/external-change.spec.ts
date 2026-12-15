// e2e tests of external changes: auto reload, the conflict message and the two snapshot kinds
// (docs/M3-DESIGN.md Sections 7.5 and 7.6, A7, A8, A20).

import {
  EXAMPLE,
  editorBox,
  editorText,
  expect,
  externalDelete,
  externalWrite,
  focusEditorEnd,
  openEditorProject,
  openResultByNumber,
  openScenario,
  openSection,
  readMockFile,
  readMockFileOrNull,
  showInspectorTab,
  test,
  text,
} from '../fixtures';

const METHODS = 'sections/methods.md';
const ADDED = 'An external program added this paragraph.';

/** Make the conflict bar of a changed file: type, then a different program writes the file. */
async function makeConflict(page: import('@playwright/test').Page): Promise<string> {
  await openSection(page, text('nav.methods'));
  const original = await readMockFile(page, METHODS);
  await focusEditorEnd(page);
  await page.keyboard.type(' A local change.');
  // A different program writes the file before the autosave. The save then finds a different hash.
  await externalWrite(page, METHODS, `${original}\n\n${ADDED}\n`);
  await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.conflict'), {
    timeout: 5000,
  });
  return original;
}

test.describe('external changes of a section file', () => {
  test('a change with no local edits loads the new version (A7)', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const original = await readMockFile(page, METHODS);
    await externalWrite(page, METHODS, `${original}\n\n${ADDED}\n`);
    // The editor loads the new text with no message to the user.
    await expect(editorBox(page)).toContainText(ADDED, { timeout: 5000 });
    await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.saved'));
  });

  test('a change with local edits shows the conflict message (A8)', async ({ page }) => {
    await openEditorProject(page);
    await makeConflict(page);
    const alert = page.locator('.ps-editor-conflict');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(editorText('editor.conflict.changed'));
    await expect(
      alert.getByRole('button', { name: editorText('editor.conflict.load') }),
    ).toBeVisible();
    await expect(
      alert.getByRole('button', { name: editorText('editor.conflict.keep') }),
    ).toBeVisible();
    await expect(
      alert.getByRole('button', { name: editorText('editor.conflict.compare') }),
    ).toBeVisible();
  });

  test('"Load the new version" takes a before-load snapshot and shows the disk text', async ({
    page,
  }) => {
    await openEditorProject(page);
    await makeConflict(page);
    await page
      .locator('.ps-editor-conflict')
      .getByRole('button', { name: editorText('editor.conflict.load') })
      .click();
    await expect(editorBox(page)).toContainText(ADDED, { timeout: 5000 });
    await expect(page.locator('.ps-editor-conflict')).toBeHidden();

    await showInspectorTab(page, text('inspector.history'));
    await expect(page.locator('[data-testid="snapshot"][data-kind="before-load"]')).toHaveCount(1);
  });

  test('"Keep my version" takes a before-save snapshot and keeps the local text', async ({
    page,
  }) => {
    await openEditorProject(page);
    await makeConflict(page);
    await page
      .locator('.ps-editor-conflict')
      .getByRole('button', { name: editorText('editor.conflict.keep') })
      .click();
    await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.saved'), {
      timeout: 5000,
    });
    // The file on the disk has the local change, not the external paragraph.
    const saved = await readMockFile(page, METHODS);
    expect(saved).toContain('A local change.');
    expect(saved).not.toContain(ADDED);

    await showInspectorTab(page, text('inspector.history'));
    await expect(page.locator('[data-testid="snapshot"][data-kind="before-save"]')).toHaveCount(1);
  });

  test('a section whose file is not on the disk shows the missing-file bar and can make it', async ({
    page,
  }) => {
    await openEditorProject(page);
    // A different program removes the Discussion file before the editor opens it.
    await openSection(page, text('nav.methods'));
    await externalDelete(page, 'sections/discussion.md');
    expect(await readMockFileOrNull(page, 'sections/discussion.md')).toBeNull();

    await openSection(page, text('nav.discussion'));
    const bar = page.locator('.ps-editor-bar');
    await expect(bar).toContainText(editorText('editor.file_missing'), { timeout: 5000 });
    const makeFile = bar.getByRole('button', { name: editorText('editor.make_file') });
    await expect(makeFile).toBeVisible();
    // "Make the file" writes an empty section file to the disk.
    await makeFile.click();
    await expect
      .poll(() => readMockFileOrNull(page, 'sections/discussion.md'), {
        timeout: 5000,
      })
      .not.toBeNull();
  });

  test('an external delete with local edits shows the removed-file conflict (A20)', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.type(' A local change.');
    await externalDelete(page, METHODS);
    const alert = page.locator('.ps-editor-conflict');
    await expect(alert).toContainText(editorText('editor.conflict.removed'), { timeout: 5000 });
    const makeAgain = alert.getByRole('button', {
      name: editorText('editor.conflict.make_again'),
    });
    await expect(makeAgain).toBeVisible();
    // "Make the file again" writes the local version back to the disk.
    await makeAgain.click();
    await expect.poll(() => readMockFileOrNull(page, METHODS), { timeout: 5000 }).not.toBeNull();
    const remade = await readMockFile(page, METHODS);
    expect(remade).toContain('A local change.');
  });

  test('a removed file that a different program makes again gives the conflict with the new version', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const original = await readMockFile(page, METHODS);
    await focusEditorEnd(page);
    await page.keyboard.type(' A local change.');
    await externalDelete(page, METHODS);
    const alert = page.locator('.ps-editor-conflict');
    await expect(alert).toContainText(editorText('editor.conflict.removed'), { timeout: 5000 });
    await expect(
      alert.getByRole('button', { name: editorText('editor.conflict.close') }),
    ).toBeVisible();
    await externalWrite(page, METHODS, `${original}\n${ADDED}\n`);
    await expect(alert).toContainText(editorText('editor.conflict.changed'), { timeout: 5000 });
    await alert.getByRole('button', { name: editorText('editor.conflict.load') }).click();
    await expect(editorBox(page)).toContainText(ADDED, { timeout: 5000 });
    await expect(editorBox(page)).not.toContainText('A local change.');
  });

  test('"Close the file" keeps the local text in the history and shows the missing-file bar', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.type(' A local change.');
    await externalDelete(page, METHODS);
    const alert = page.locator('.ps-editor-conflict');
    await expect(alert).toContainText(editorText('editor.conflict.removed'), { timeout: 5000 });
    await alert.getByRole('button', { name: editorText('editor.conflict.close') }).click();
    await expect(page.locator('.ps-editor-bar')).toContainText(editorText('editor.file_missing'), {
      timeout: 5000,
    });
    expect(await readMockFileOrNull(page, METHODS)).toBeNull();
    await showInspectorTab(page, text('inspector.history'));
    await expect(
      page
        .getByRole('list', { name: text('history.snapshots') })
        .getByRole('listitem')
        .first(),
    ).toContainText(text('history.kind.before_load'));
  });

  test('a restore of a milestone changes the open section, and the history keeps the local text (A20)', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const original = await readMockFile(page, METHODS);
    await page.keyboard.press('Control+Shift+S');
    const dialog = page.getByRole('dialog', { name: text('history.milestone_dialog_title') });
    await expect(dialog).toBeVisible();
    await page.keyboard.type('Before the edit');
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await focusEditorEnd(page);
    await page.keyboard.type(' A local change.');
    await showInspectorTab(page, text('inspector.history'));
    await page
      .getByRole('list', { name: text('history.milestones') })
      .getByRole('listitem')
      .filter({ hasText: 'Before the edit' })
      .getByRole('button', { name: text('history.restore'), exact: true })
      .click();
    const confirm = page.getByRole('alertdialog');
    await confirm.getByRole('button', { name: text('history.restore_button') }).click();
    await expect(confirm).toBeHidden();
    // The editor saves the local text before the restore. The restore then gives the old text.
    await expect(editorBox(page)).not.toContainText('A local change.', { timeout: 5000 });
    expect(await readMockFile(page, METHODS)).toBe(original);
    await expect(
      page
        .getByRole('list', { name: text('history.snapshots') })
        .getByRole('listitem')
        .first(),
    ).toContainText(text('history.kind.before_restore'));
  });

  test('a Result with a local edit goes to the trash and comes back with the edit (A20)', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openResultByNumber(page, 1);
    const editor = page.getByTestId('result-text').locator('.ps-editor');
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' A local change.');
    await page.getByRole('button', { name: text('result.move_to_trash') }).click();
    const confirm = page.getByRole('alertdialog', { name: text('result.move_to_trash') });
    await confirm.getByRole('button', { name: text('result.move_to_trash') }).click();
    await expect(confirm).toBeHidden();
    await expect(page.getByTestId('status-notice')).toHaveText(
      text('trash.moved', { path: 'results/x-up.md' }),
    );
    await showInspectorTab(page, text('inspector.trash'));
    await page
      .getByTestId('trash-entry')
      .getByRole('button', { name: text('trash.restore') })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.story[0] })).toBeVisible();
    expect(await readMockFile(page, 'results/x-up.md')).toContain('A local change.');
    await openResultByNumber(page, 1);
    await expect(page.getByTestId('result-text').locator('.ps-editor')).toContainText(
      'A local change.',
      { timeout: 5000 },
    );
  });

  test('a kept recovered edit shows in the section editor (A20)', async ({ page }) => {
    await openScenario(page, 'recovery');
    const dialog = page.getByRole('dialog', { name: text('recovery.title') });
    const introduction = dialog
      .getByTestId('recovered-edit')
      .filter({ hasText: 'sections/introduction.md' });
    await introduction.getByRole('button', { name: text('recovery.keep') }).click();
    await dialog
      .getByTestId('recovered-edit')
      .getByRole('button', { name: text('recovery.discard') })
      .click();
    await expect(dialog).toBeHidden();
    await openSection(page, text('nav.introduction'));
    await expect(editorBox(page)).toContainText('A new paragraph that the editor did not save.', {
      timeout: 5000,
    });
  });
});
