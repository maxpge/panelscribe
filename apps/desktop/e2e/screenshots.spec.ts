// Screenshots of the main screens in light and dark mode.
// The files are outputs for review. The test does not compare pixels.

import { fileURLToPath } from 'node:url';
import { EXAMPLE, expect, openApp, openExampleProject, test } from './fixtures';

const SCREENSHOT_DIR = fileURLToPath(new URL('./screenshots/', import.meta.url));

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });

for (const mode of ['light', 'dark'] as const) {
  test(`screenshots of the start screen and the open project in ${mode} mode`, async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium',
      'Only the Chromium project writes screenshots.',
    );
    await page.emulateMedia({ colorScheme: mode });
    await openApp(page);
    await expect(page.locator('html')).toHaveAttribute('data-colour-mode', mode);
    await page.screenshot({ path: `${SCREENSHOT_DIR}start-${mode}.png` });
    await openExampleProject(page);
    await expect(page.getByTestId('story')).toContainText(EXAMPLE.story[0]);
    // Move the pointer away, so that no element shows its hover state.
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `${SCREENSHOT_DIR}project-${mode}.png` });
  });
}
