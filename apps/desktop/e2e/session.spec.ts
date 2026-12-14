// e2e tests of the session bars and the session problems: the cloud folder offer, the format change,
// a locked project, a shared project ID and the recent projects.

import { EXAMPLE, expect, openApp, openScenario, showInspectorTab, test, text } from './fixtures';

test.describe('session', () => {
  test('the cloud folder offer is a bar, not a modal dialog, and the answer removes it', async ({
    page,
  }) => {
    await openScenario(page, 'cloud');
    const offer = page.getByRole('region', {
      name: text('cloud.offer_title', { provider: text('provider.dropbox') }),
    });
    await expect(offer).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The user can work while the offer shows.
    await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.title })).toBeVisible();
    await offer.getByRole('button', { name: text('cloud.offer_app_data') }).click();
    await expect(offer).toBeHidden();
    await showInspectorTab(page, text('inspector.history'));
    await expect(page.getByText(text('history.location_app_data'))).toBeVisible();
  });

  test('the format change of an old project gives write access', async ({ page }) => {
    await openScenario(page, 'needs-migration');
    const bar = page.getByRole('region', { name: text('migration.title') });
    await expect(bar).toContainText(text('migration.text', { found: 1, supported: 2 }));
    await bar.getByRole('button', { name: text('migration.start') }).click();
    await expect(bar).toBeHidden();
    await expect(page.getByTestId('read-only-tag')).toBeHidden();
    await expect(page.getByTestId('status-notice')).toHaveText(
      text('migration.done', { supported: 2 }),
    );
    await showInspectorTab(page, text('inspector.history'));
    await expect(page.getByTestId('history-panel')).toContainText(
      text('history.kind.before_migration'),
    );
  });

  test('a locked project is read-only and has no history', async ({ page }) => {
    await openScenario(page, 'read-only-locked');
    await expect(page.getByTestId('read-only-bar')).toContainText(
      text('error.project_read_only_locked'),
    );
    await showInspectorTab(page, text('inspector.history'));
    await expect(page.getByText(text('history.not_available'))).toBeVisible();
    await page.keyboard.press('Control+Shift+S');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a shared project ID shows as a problem with a button that gives a new ID after a question', async ({
    page,
  }) => {
    await openScenario(page, 'shared-id');
    await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.title })).toBeVisible();
    await showInspectorTab(page, text('problems.title'));
    const inspector = page.getByRole('complementary', { name: text('inspector.label') });
    await expect(inspector).toContainText(
      text('problem.project_id_shared', { path: '/mock/x-growth-paper-copy' }),
    );
    await inspector.getByRole('button', { name: text('problem.assign_new_id') }).click();
    const confirm = page.getByRole('alertdialog', { name: text('problem.assign_new_id') });
    await expect(confirm).toContainText(text('problem.assign_new_id_confirm'));
    await expect(confirm.getByRole('button', { name: text('dialog.cancel') })).toBeFocused();
    await confirm.getByRole('button', { name: text('problem.assign_new_id') }).click();
    await expect(confirm).toBeHidden();
    await expect(inspector.getByText(text('problems.none'))).toBeVisible();
  });

  test('the start screen lists the recent projects and a missing folder', async ({ page }) => {
    await openApp(page);
    const list = page.getByRole('list', { name: text('recent.title') });
    const items = list.getByRole('listitem');
    await expect(items).toHaveCount(2);
    await expect(items.nth(1)).toContainText(text('recent.missing'));
    await expect(items.nth(1).getByRole('button', { name: text('recent.open') })).toBeDisabled();
    await items
      .nth(1)
      .getByRole('button', { name: text('recent.forget') })
      .click();
    await expect(items).toHaveCount(1);
    await items
      .first()
      .getByRole('button', { name: text('recent.open') })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.title })).toBeVisible();
  });
});
