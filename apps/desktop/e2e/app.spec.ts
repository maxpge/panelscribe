// e2e tests of the browser build with the mock adapter.

import { test as plainTest, type Page } from '@playwright/test';
import { PRODUCTION_CSP } from '../csp.ts';
import {
  EXAMPLE,
  cspViolations,
  expect,
  openApp,
  openExampleProject,
  recordCspViolations,
  runCommand,
  test,
  text,
} from './fixtures';

test.describe('start', () => {
  test('the server sends the production Content Security Policy', async ({ page }) => {
    const response = await page.goto('/');
    expect(response?.headers()['content-security-policy']).toBe(PRODUCTION_CSP);
  });

  test('the application loads with no console errors and no CSP violations', async ({ page }) => {
    await openApp(page);
    await expect(page.getByRole('button', { name: text('start.open'), exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // The auto fixture checks the console, the page errors and the CSP violations after the test.
  });

  test('all main regions are visible and the inspector does not show', async ({ page }) => {
    await openApp(page);
    await expect(page.getByRole('banner', { name: text('topbar.label') })).toBeVisible();
    await expect(page.getByRole('navigation', { name: text('nav.label') })).toBeVisible();
    await expect(page.getByRole('main', { name: text('work.label') })).toBeVisible();
    await expect(page.getByRole('contentinfo', { name: text('statusbar.label') })).toBeVisible();
    await expect(page.getByRole('complementary')).toBeHidden();
    await expect(page.getByText(text('topbar.zotero_not_connected'))).toBeVisible();
    await expect(page.getByText(text('topbar.words_placeholder'))).toBeVisible();
  });

  test('the inspector opens and closes', async ({ page }) => {
    await openApp(page);
    const toggle = page.getByRole('button', { name: text('topbar.inspector'), exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const inspector = page.getByRole('complementary', { name: text('inspector.label') });
    await expect(inspector).toBeVisible();
    await inspector.getByRole('button', { name: text('inspector.close') }).click();
    await expect(inspector).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('project', () => {
  test('Open project shows the title, the authors and the story of the example project', async ({
    page,
  }) => {
    await openApp(page);
    await openExampleProject(page);
    await expect(page.getByTestId('project-name')).toHaveText(EXAMPLE.folder);
    await expect(
      page.getByText(text('topbar.profile', { profile: EXAMPLE.profile })),
    ).toBeVisible();
    await expect(page.getByTestId('authors').getByRole('listitem')).toHaveText([
      ...EXAMPLE.authors,
    ]);
    await expect(page.getByTestId('story').getByRole('heading', { level: 3 })).toHaveText([
      ...EXAMPLE.story,
    ]);
    const results = page
      .getByRole('navigation', { name: text('nav.label') })
      .getByRole('list', { name: text('nav.results_label') });
    await expect(results.getByRole('button')).toHaveText([
      new RegExp(EXAMPLE.story[0]),
      new RegExp(EXAMPLE.story[1]),
    ]);
    await expect(page.getByRole('main').getByText(text('problems.none'))).toBeVisible();
    await expect(page.getByTestId('problem-count')).toHaveText(
      text('statusbar.problems', { count: 0 }),
    );
  });

  test('a Result in the navigator opens the Result screen', async ({ page }) => {
    await openApp(page);
    await openExampleProject(page);
    const navigator = page.getByRole('navigation', { name: text('nav.label') });
    await navigator.getByRole('button', { name: new RegExp(EXAMPLE.story[1]) }).click();
    await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.story[1] })).toBeVisible();
    await expect(page.getByText('Loss of X halves tumour growth in vivo.')).toBeVisible();
    await navigator.getByRole('button', { name: text('nav.overview'), exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.title })).toBeVisible();
  });
});

test.describe('command palette', () => {
  test('Ctrl+K opens the palette and Esc closes it', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('Control+K');
    const palette = page.getByRole('dialog', { name: text('palette.label') });
    await expect(palette).toBeVisible();
    await expect(
      palette.getByRole('combobox', { name: text('palette.input_label') }),
    ).toBeFocused();
    await expect(palette.getByRole('option')).toHaveText([
      text('palette.open_project'),
      text('palette.toggle_inspector'),
      new RegExp(text('palette.toggle_colour_mode')),
      text('palette.show_about'),
    ]);
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  });

  test('the arrow keys select a command and Enter runs it', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('Control+K');
    await page.keyboard.press('ArrowDown');
    const selected = page.getByRole('option', { selected: true });
    await expect(selected).toHaveText(text('palette.toggle_inspector'));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('complementary', { name: text('inspector.label') })).toBeVisible();
  });

  test('the palette shows a message if no command contains the text', async ({ page }) => {
    await openApp(page);
    await page.keyboard.press('Control+K');
    await page.keyboard.type('xyz');
    await expect(page.getByText(text('palette.no_match'))).toBeVisible();
  });

  test('the palette command opens the example project', async ({ page }) => {
    await openApp(page);
    await runCommand(page, text('palette.open_project'));
    await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.title })).toBeVisible();
  });
});

test.describe('colour mode', () => {
  const background = (page: Page) =>
    page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  test('the palette command changes the colour mode', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page);
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-colour-mode', 'light');
    const light = await background(page);
    await runCommand(page, text('palette.toggle_colour_mode'));
    await expect(html).toHaveAttribute('data-colour-mode', 'dark');
    expect(await background(page)).not.toBe(light);
    await runCommand(page, text('palette.toggle_colour_mode'));
    await expect(html).toHaveAttribute('data-colour-mode', 'light');
    expect(await background(page)).toBe(light);
  });

  test('the application follows the colour mode of the system', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page);
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-colour-mode', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(html).toHaveAttribute('data-colour-mode', 'light');
  });
});

test.describe('About', () => {
  test('About shows the name, the version, the platform "browser" and the sidecars', async ({
    page,
  }) => {
    await openApp(page);
    await page.getByRole('button', { name: text('statusbar.about'), exact: true }).click();
    const about = page.getByTestId('about');
    await expect(about.getByRole('heading', { level: 1 })).toHaveText(
      text('about.title', { name: text('app.name') }),
    );
    await expect(about.getByTestId('about-name')).toHaveText(text('app.name'));
    await expect(about.getByTestId('about-version')).toHaveText(/^\d+\.\d+\.\d+/);
    const platform = about.getByTestId('about-platform');
    await expect(platform).toHaveAttribute('data-platform', 'browser');
    await expect(platform).toHaveText(text('about.platform_browser'));
    for (const name of ['pandoc', 'typst']) {
      await expect(about.getByTestId(`sidecar-${name}`)).toContainText(
        text('about.sidecar_not_found'),
      );
    }
    await about.getByRole('button', { name: text('about.close') }).click();
    await expect(about).toBeHidden();
  });

  test('the palette command shows About', async ({ page }) => {
    await openApp(page);
    await runCommand(page, text('palette.show_about'));
    await expect(page.getByTestId('about-platform')).toHaveAttribute('data-platform', 'browser');
  });
});

// This test does not use the auto fixture, because it causes a CSP violation on purpose.
plainTest('the CSP blocks an inline script', async ({ page }) => {
  await recordCspViolations(page);
  await page.goto('/');
  await expect(page.getByRole('banner')).toBeVisible();
  const ran = await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.__inlineScriptRan = true;';
    document.body.append(script);
    return (window as unknown as { __inlineScriptRan?: boolean }).__inlineScriptRan === true;
  });
  expect(ran).toBe(false);
  await expect.poll(() => cspViolations(page)).toContainEqual(expect.stringMatching(/^script-src/));
});
