// e2e tests of the read-only states of a section file (docs/M3-DESIGN.md Section 5.4, A17).
//
// The scenario "limits" has one file for each read-only reason that a file on the disk can cause:
// "limit-too-deep" (tooDeep), "limit-too-large" (tooLarge), "limit-time" (timeLimit), "limit-read-failed"
// (readFailed) and the Result "limit-front-matter" (frontMatter). The reason "session" uses the
// scenario "read-only-locked". The reason "check" (the mapper cannot write the file again with no
// change of meaning) is not reachable from a real file (a fuzz of 140,000 random inputs found none,
// and the M2 design proves a tree from parseMarkdown is always writable), so this test injects the
// worker result to prove the user interface of the "check" read-only state. The worker logic that
// decides "check" is in apps/desktop/src/editor/worker/handlers.ts and A's unit tests cover it.

import {
  editorBox,
  editorText,
  expect,
  openEditorProject,
  openResultByNumber,
  openSection,
  test,
  text,
} from '../fixtures';

/** The script that makes the markdown worker answer an "open" of a path with a "check" read-only. */
function injectCheckReadOnly(targetPath: string): string {
  return `
    (() => {
      const RealWorker = window.Worker;
      const TARGET = ${JSON.stringify(targetPath)};
      window.Worker = class extends RealWorker {
        constructor(url, options) {
          super(url, options);
          const openIds = new Set();
          const realPost = RealWorker.prototype.postMessage.bind(this);
          this.postMessage = (message) => {
            if (message && message.type === 'open' && message.path === TARGET) openIds.add(message.id);
            realPost(message);
          };
          let handler = null;
          super.addEventListener('message', (event) => {
            let data = event.data;
            if (data && data.ok && data.result && data.result.type === 'open' && openIds.has(data.id)) {
              openIds.delete(data.id);
              data = {
                id: data.id,
                ok: true,
                ms: data.ms,
                result: {
                  type: 'openReadOnly',
                  reason: 'check',
                  problems: [],
                  depth: null,
                  mappingChange: true,
                  message: null,
                },
              };
            }
            if (handler) handler({ data });
          });
          Object.defineProperty(this, 'onmessage', {
            configurable: true,
            get() { return handler; },
            set(fn) { handler = fn; },
          });
        }
      };
    })();
  `;
}

/** Check the read-only bar, the plain-text view and the status-bar reason of a section. */
async function expectReadOnly(
  page: import('@playwright/test').Page,
  barKey: Parameters<typeof editorText>[0],
  reasonText: string,
): Promise<void> {
  const bar = page.locator('.ps-editor-bar');
  await expect(bar).toContainText(editorText(barKey).replace(/\s*\{[^}]*\}/g, ''), {
    timeout: 15000,
  });
  await expect(page.locator('.ps-plain-text')).toBeVisible();
  await expect(page.getByTestId('status-read-only')).toContainText(reasonText);
  await expect(editorBox(page)).toBeHidden();
}

test.describe('read-only section files', () => {
  test('a file with more than 100 levels is read-only (tooDeep)', async ({ page }) => {
    await openEditorProject(page, 'limits');
    await openSection(page, 'limit-too-deep');
    await expectReadOnly(page, 'editor.read_only.too_deep', text('statusbar.read_only_too_deep'));
  });

  test('a file larger than 5 MB is read-only (tooLarge)', async ({ page }) => {
    await openEditorProject(page, 'limits');
    await openSection(page, 'limit-too-large');
    await expectReadOnly(page, 'editor.read_only.too_large', text('statusbar.read_only_too_large'));
  });

  test('a file that is not UTF-8 text is read-only (readFailed)', async ({ page }) => {
    await openEditorProject(page, 'limits');
    await openSection(page, 'limit-read-failed');
    // The read failed, so there is no plain text to show, only the bar and the status reason.
    const bar = page.locator('.ps-editor-bar');
    await expect(bar).toContainText('Panelscribe cannot read the file from the disk', {
      timeout: 15000,
    });
    await expect(page.getByTestId('status-read-only')).toContainText(
      text('statusbar.read_only_read_failed'),
    );
    await expect(editorBox(page)).toBeHidden();
    // The read-only bar of readFailed offers "Try again".
    await expect(bar.getByRole('button', { name: editorText('editor.try_again') })).toBeVisible();
  });

  test('a file that takes more than 2 s to open is read-only (timeLimit)', async ({ page }) => {
    // The file is 4.5 MiB of the M2 document test: a pathological-size input for the worker.
    await openEditorProject(page, 'limits');
    await openSection(page, 'limit-time');
    await expectReadOnly(
      page,
      'editor.read_only.time_limit',
      text('statusbar.read_only_time_limit'),
    );
  });

  test('a Result with an unclosed front matter is read-only (frontMatter)', async ({ page }) => {
    await openEditorProject(page, 'limits');
    // The limits scenario adds "limit-front-matter" as the third story Result.
    await openResultByNumber(page, 3);
    const bar = page.locator('.ps-editor-bar');
    await expect(bar).toContainText(editorText('editor.read_only.front_matter'), {
      timeout: 15000,
    });
    await expect(page.getByTestId('status-read-only')).toContainText(
      text('statusbar.read_only_front_matter'),
    );
  });

  test('a project that is open read-only makes every file read-only (session)', async ({
    page,
  }) => {
    await openEditorProject(page, 'read-only-locked');
    await openSection(page, text('nav.methods'));
    const bar = page.locator('.ps-editor-bar');
    await expect(bar).toContainText(editorText('editor.read_only.session'), { timeout: 15000 });
    await expect(page.getByTestId('status-read-only')).toContainText(
      text('statusbar.read_only_session'),
    );
  });

  test('a file that the mapper cannot write again is read-only (check, injected)', async ({
    page,
  }) => {
    await page.addInitScript(injectCheckReadOnly('sections/methods.md'));
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await expectReadOnly(page, 'editor.read_only.check', text('statusbar.read_only_check'));
  });
});
