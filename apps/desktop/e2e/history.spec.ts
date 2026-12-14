// e2e tests of the history: Save milestone, the restore with a confirmation and the restored linked files.

import {
  EXAMPLE,
  expect,
  externalWrite,
  openApp,
  openExampleProject,
  readMockFile,
  showInspectorTab,
  test,
  text,
} from './fixtures';

const NEW_TITLE = 'X is up in all tumours';

test.describe('history', () => {
  test('save a milestone, change a file, restore the milestone and see the old state', async ({
    page,
  }) => {
    await openApp(page);
    await openExampleProject(page);

    // Save a milestone with the keyboard shortcut.
    await page.keyboard.press('Control+Shift+S');
    const dialog = page.getByRole('dialog', { name: text('history.milestone_dialog_title') });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('textbox', { name: text('history.milestone_name_label') }),
    ).toBeFocused();
    await page.keyboard.type('Sent to PI');
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('last-milestone')).toContainText('Sent to PI');

    // A different program changes the title of the first Result.
    const xUp = await readMockFile(page, 'results/x-up.md');
    await externalWrite(page, 'results/x-up.md', xUp.replace(EXAMPLE.story[0], NEW_TITLE));
    const story = page.getByTestId('story');
    await expect(story).toContainText(NEW_TITLE);

    // Restore the milestone. The confirmation comes first.
    await showInspectorTab(page, text('inspector.history'));
    const milestones = page.getByRole('list', { name: text('history.milestones') });
    const item = milestones.getByRole('listitem').filter({ hasText: 'Sent to PI' });
    // The Restore button has a description with the name and the time of the snapshot.
    const restoreButton = item.getByRole('button', { name: text('history.restore'), exact: true });
    await expect(restoreButton).toHaveAccessibleDescription(/^Sent to PI /);
    await restoreButton.click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText(text('history.restore_confirm'));
    await expect(confirm.getByRole('button', { name: text('history.cancel') })).toBeFocused();
    await confirm.getByRole('button', { name: text('history.restore_button') }).click();
    await expect(confirm).toBeHidden();

    await expect(story).toContainText(EXAMPLE.story[0]);
    await expect(story).not.toContainText(NEW_TITLE);
    await expect(page.getByTestId('restore-result')).toContainText(
      text('history.restored', { count: 1 }),
    );
    await expect(page.getByTestId('status-notice')).toHaveText(
      text('history.restored', { count: 1 }),
    );
    const snapshots = page.getByRole('list', { name: text('history.snapshots') });
    await expect(snapshots.getByRole('listitem').first()).toContainText(
      text('history.kind.before_restore'),
    );
    expect(await readMockFile(page, 'results/x-up.md')).toBe(xUp);
  });

  test('Cancel in the confirmation does not change the files', async ({ page }) => {
    await openApp(page);
    await openExampleProject(page);
    await showInspectorTab(page, text('inspector.history'));
    const before = await readMockFile(page, 'results/x-up.md');
    await page
      .getByRole('list', { name: text('history.milestones') })
      .getByRole('button', { name: text('history.restore'), exact: true })
      .click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('alertdialog')).toBeHidden();
    expect(await readMockFile(page, 'results/x-up.md')).toBe(before);
  });

  test('the restore result shows the folder of the restored linked files (T4)', async ({
    page,
  }) => {
    await openApp(page);
    await openExampleProject(page);
    const script = '/mock/analysis/fig2.R';
    const old = await page.evaluate(
      (path) => window.__panelscribeMock?.readLinkedFile(path),
      script,
    );
    await page.keyboard.press('Control+Shift+S');
    await page.keyboard.type('Old script');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.evaluate(
      (path) => window.__panelscribeMock?.writeLinkedFile(path, '# A new script\n'),
      script,
    );

    await showInspectorTab(page, text('inspector.history'));
    await page
      .getByRole('list', { name: text('history.milestones') })
      .getByRole('listitem')
      .filter({ hasText: 'Old script' })
      .getByRole('button', { name: text('history.restore'), exact: true })
      .click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: text('history.restore_button') })
      .click();

    const linked = page.getByTestId('restore-linked');
    await expect(linked).toContainText(text('history.restore_linked'));
    const path = linked.locator('code');
    await expect(path).toContainText('/mock/x-growth-paper/.panelscribe/restored/');
    const folder = (await path.textContent())?.match(/(\.panelscribe\/restored\/.+)$/)?.[1];
    expect(folder).toMatch(/^\.panelscribe\/restored\/\d{8}-\d{6}-\d{3}-[0-9a-f]{8}$/);
    const restored = await page.evaluate(
      (path) => window.__panelscribeMock?.readRestoredFile(path),
      `${folder}/0-fig2.R`,
    );
    expect(restored).toBe(old);
    expect(
      await page.evaluate((path) => window.__panelscribeMock?.readLinkedFile(path), script),
    ).toBe('# A new script\n');
  });

  test('the palette command Save milestone opens the dialog', async ({ page }) => {
    await openApp(page);
    await openExampleProject(page);
    await page.keyboard.press('Control+K');
    await page.keyboard.type(text('palette.save_milestone'));
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('dialog', { name: text('history.milestone_dialog_title') }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  });
});
