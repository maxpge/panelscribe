// e2e tests of changes from a different program: the reload, the read-only reopen and the conflict copies.

import {
  EXAMPLE,
  expect,
  externalWrite,
  openApp,
  openExampleProject,
  openScenario,
  readMockFile,
  showInspectorTab,
  test,
  text,
} from './fixtures';

test.describe('external changes', () => {
  test('a change of a Result from a different program shows in less than 1 s (T2)', async ({
    page,
  }) => {
    await openApp(page);
    await openExampleProject(page);
    const growth = await readMockFile(page, 'results/growth.md');
    const story = page.getByTestId('story');
    await expect(story).toContainText(EXAMPLE.story[1]);

    await externalWrite(
      page,
      'results/growth.md',
      growth.replace('title: Tumour growth needs X', 'title: Growth of tumours needs X'),
    );
    await expect(story).toContainText('Growth of tumours needs X', { timeout: 1000 });
    await expect(page.getByTestId('status-notice')).toHaveText(text('change.reloaded'));
    // The message goes away after 3 s.
    await expect(page.getByTestId('status-notice')).toHaveText('', { timeout: 5000 });
  });

  test('a long Result title from a different program does not make the Navigator wider', async ({
    page,
  }) => {
    await openApp(page);
    await openExampleProject(page);
    const growth = await readMockFile(page, 'results/growth.md');
    const longTitle = 'Growth of tumours needs X in each of the three mouse models';
    await externalWrite(
      page,
      'results/growth.md',
      growth.replace('title: Tumour growth needs X', `title: ${longTitle}`),
    );
    const navigator = page.getByRole('navigation', { name: text('nav.label') });
    await expect(navigator).toContainText(longTitle);
    // The title gets an ellipsis and a tooltip. The Navigator has no horizontal scroll bar.
    await expect(navigator.getByTitle(longTitle)).toBeVisible();
    const widths = await navigator.evaluate((element) => ({
      scroll: element.scrollWidth,
      client: element.clientWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  });

  test('a correction of panelscribe.yaml opens a read-only project again (T6)', async ({
    page,
  }) => {
    await openScenario(page, 'too-new');
    const bar = page.getByTestId('read-only-bar');
    await expect(bar).toContainText(
      text('error.project_read_only_format_too_new', { found: 2, supported: 1 }),
    );
    await expect(page.getByTestId('read-only-tag')).toBeVisible();

    const project = await readMockFile(page, 'panelscribe.yaml');
    await externalWrite(
      page,
      'panelscribe.yaml',
      project.replace('format_version: 2', 'format_version: 1'),
    );
    await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.title })).toBeVisible();
    await expect(bar).toBeHidden();
    await expect(page.getByTestId('read-only-tag')).toBeHidden();
    await expect(page.getByTestId('problem-count')).toHaveText(
      text('statusbar.problems', { count: 0 }),
    );
  });
});

test.describe('conflict copies', () => {
  test('a conflict copy shows as a problem', async ({ page }) => {
    await openScenario(page, 'conflict-copy');
    await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.title })).toBeVisible();
    const copy = "sections/introduction (Ada's conflicted copy 2026-12-14).md";
    const message = text('problem.conflict_copy', {
      path: copy,
      original: 'sections/introduction.md',
      provider: text('provider.dropbox'),
    });
    await expect(page.getByTestId('problem-count')).toHaveText(
      text('statusbar.problems', { count: 1 }),
    );
    await expect(page.getByRole('main').getByText(message)).toBeVisible();
    await page.getByTestId('problem-count').click();
    const inspector = page.getByRole('complementary', { name: text('inspector.label') });
    await expect(inspector.getByRole('tab', { name: text('problems.title') })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(inspector.getByText(message)).toBeVisible();
  });

  test('a new conflict copy from a sync program shows as a problem', async ({ page }) => {
    await openApp(page);
    await openExampleProject(page);
    await page.evaluate(() =>
      window.__panelscribeMock?.addConflictCopy(
        'results/growth (conflict 1).md',
        'results/growth.md',
        'google_drive',
      ),
    );
    await showInspectorTab(page, text('problems.title'));
    await expect(
      page.getByRole('complementary').getByText(
        text('problem.conflict_copy', {
          path: 'results/growth (conflict 1).md',
          original: 'results/growth.md',
          provider: text('provider.google_drive'),
        }),
      ),
    ).toBeVisible();
  });
});
