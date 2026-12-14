// e2e tests of the trash: move a Result file to the trash and restore it.

import {
  EXAMPLE,
  expect,
  openApp,
  openExampleProject,
  readMockFile,
  showInspectorTab,
  test,
  text,
} from './fixtures';

test('delete a Result to the trash and restore it', async ({ page }) => {
  await openApp(page);
  await openExampleProject(page);
  const before = await readMockFile(page, 'results/x-up.md');
  const navigator = page.getByRole('navigation', { name: text('nav.label') });
  await navigator.getByRole('button', { name: new RegExp(EXAMPLE.story[0]) }).click();
  await page.getByRole('button', { name: text('result.move_to_trash') }).click();
  // The question gives the effect: the story still uses the Result.
  const confirm = page.getByRole('alertdialog', { name: text('result.move_to_trash') });
  await expect(confirm).toContainText(text('result.move_to_trash_confirm', { id: 'x-up' }));
  await confirm.getByRole('button', { name: text('result.move_to_trash') }).click();
  await expect(confirm).toBeHidden();

  await expect(page.getByTestId('status-notice')).toHaveText(
    text('trash.moved', { path: 'results/x-up.md' }),
  );
  await expect(
    page.getByText(text('project.result_unreadable', { id: 'x-up', file: 'results/x-up.md' })),
  ).toBeVisible();
  await expect(page.getByTestId('problem-count')).not.toHaveText(
    text('statusbar.problems', { count: 0 }),
  );

  await showInspectorTab(page, text('inspector.trash'));
  const entry = page.getByTestId('trash-entry');
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText('results/x-up.md');
  await expect(entry).toContainText(text('trash.reason.delete'));
  await entry.getByRole('button', { name: text('trash.restore') }).click();

  await expect(page.getByText(text('trash.empty'))).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.story[0] })).toBeVisible();
  await expect(page.getByTestId('problem-count')).toHaveText(
    text('statusbar.problems', { count: 0 }),
  );
  expect(await readMockFile(page, 'results/x-up.md')).toBe(before);
});
