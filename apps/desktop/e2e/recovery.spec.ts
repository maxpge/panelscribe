// e2e tests of the recovery dialog and the dialog of an interrupted change.

import { EXAMPLE, expect, openScenario, readMockFile, test, text } from './fixtures';

test.describe('recovery', () => {
  test('the recovery dialog keeps one edit and discards one edit (T1)', async ({ page }) => {
    await openScenario(page, 'recovery');
    const dialog = page.getByRole('dialog', { name: text('recovery.title') });
    await expect(dialog).toBeVisible();
    const edits = dialog.getByTestId('recovered-edit');
    await expect(edits).toHaveCount(2);
    const growth = edits.filter({ hasText: 'results/growth.md' });
    const introduction = edits.filter({ hasText: 'sections/introduction.md' });
    await expect(growth).not.toContainText(text('recovery.disk_changed'));
    await expect(introduction).toContainText(text('recovery.disk_changed'));

    await growth.getByRole('button', { name: text('recovery.keep') }).click();
    await expect(edits).toHaveCount(1);
    await introduction.getByRole('button', { name: text('recovery.discard') }).click();
    await expect(dialog).toBeHidden();

    expect(await readMockFile(page, 'results/growth.md')).toContain(
      'key_message: Loss of X halves tumour growth in two mouse models.',
    );
    expect(await readMockFile(page, 'sections/introduction.md')).not.toContain(
      'A new paragraph that the editor did not save.',
    );
    await page.getByTestId('story').getByRole('button', { name: EXAMPLE.story[1] }).click();
    await expect(
      page.getByText('Loss of X halves tumour growth in two mouse models.'),
    ).toBeVisible();
  });

  test('the dialog closes with Esc and the shell is usable again', async ({ page }) => {
    await openScenario(page, 'recovery');
    const dialog = page.getByRole('dialog', { name: text('recovery.title') });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: text('topbar.inspector'), exact: true }).click();
    await expect(page.getByRole('complementary', { name: text('inspector.label') })).toBeVisible();
  });

  test('an interrupted change offers the restore of the snapshot from before the change', async ({
    page,
  }) => {
    await openScenario(page, 'interrupted');
    const dialog = page.getByRole('alertdialog', { name: text('interrupted.title') });
    await expect(dialog).toContainText(text('interrupted.kind.bulk_rewrite'));
    await expect(dialog.getByRole('button', { name: text('interrupted.restore') })).toBeFocused();
    await dialog.getByRole('button', { name: text('interrupted.restore') }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('story')).toContainText(EXAMPLE.story[0]);
    expect(await readMockFile(page, 'results/x-up.md')).toContain('title: X is up in tumours');
  });
});
