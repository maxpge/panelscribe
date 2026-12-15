// e2e tests of the clipboard commands: open a link and paste as Markdown (docs/M3-DESIGN.md
// Sections 5.9 and 12, A19).

import {
  editorBox,
  editorText,
  expect,
  externalWrite,
  focusEditorEnd,
  openEditorProject,
  openSection,
  readMockFile,
  runCommand,
  test,
  text,
} from '../fixtures';

test.describe('the clipboard commands', () => {
  test('"Open the link" shows the full address and opens the link only after "Open" (S3)', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    // Make a link from a new word.
    await page.keyboard.type(' linktext');
    for (let i = 0; i < 'linktext'.length; i += 1) await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Control+Alt+k');
    const dialog = page.getByRole('dialog', { name: editorText('editor.link.title') });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox').fill('https://example.org/page');
    await dialog.getByRole('button', { name: editorText('editor.link.apply') }).click();
    await expect(dialog).toBeHidden();
    // A link renders as a span (it does not navigate); "Open the link" opens it in the browser.
    await expect(editorBox(page).locator('.ps-link', { hasText: 'linktext' })).toHaveCount(1);
    // The cursor is in the link: the status bar shows the address.
    await expect(page.getByTestId('status-link')).toHaveText(
      text('statusbar.link', { url: 'https://example.org/page' }),
    );

    // "Open the link" shows a dialog with the full address. Nothing opens before "Open".
    await runCommand(page, editorText('palette.open_link'));
    const confirm = page.getByRole('alertdialog', { name: editorText('editor.open_link.title') });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByTestId('open-link-address')).toHaveText('https://example.org/page');
    await expect(
      confirm.getByRole('button', { name: editorText('editor.open_link.cancel') }),
    ).toBeFocused();
    expect(await page.evaluate(() => window.__panelscribeMock?.openedLinks() ?? [])).toEqual([]);
    await confirm.getByRole('button', { name: editorText('editor.open_link.open') }).click();
    await expect(confirm).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => window.__panelscribeMock?.openedLinks() ?? []), {
        timeout: 5000,
      })
      .toEqual(['https://example.org/page']);
  });

  test('"Cancel" and Esc in the link dialog open nothing, and a Unicode host shows as xn--', async ({
    page,
  }) => {
    await openEditorProject(page);
    await externalWrite(
      page,
      'sections/methods.md',
      'See [Nature](https://\u043d\u0430\u0442\u0443\u0440\u0435.com/) and [mail](mailto:a@example.org?attach=/etc/passwd).\n',
    );
    await openSection(page, text('nav.methods'));
    await editorBox(page).locator('.ps-link', { hasText: 'Nature' }).click();
    await runCommand(page, editorText('palette.open_link'));
    const confirm = page.getByRole('alertdialog', { name: editorText('editor.open_link.title') });
    await expect(confirm.getByTestId('open-link-address')).toHaveText('https://xn--80akwnjg.com/');
    await confirm.getByRole('button', { name: editorText('editor.open_link.cancel') }).click();
    await expect(confirm).toBeHidden();

    await editorBox(page).locator('.ps-link', { hasText: 'mail' }).click();
    await runCommand(page, editorText('palette.open_link'));
    await expect(confirm.getByTestId('open-link-address')).toHaveText(
      'mailto:a@example.org?attach=/etc/passwd',
    );
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    expect(await page.evaluate(() => window.__panelscribeMock?.openedLinks() ?? [])).toEqual([]);
  });

  test('"Paste as Markdown" parses the clipboard text as Markdown', async ({
    page,
    browserName,
  }) => {
    // WebKit does not know the "clipboard-write" permission, so this test runs in Chromium only.
    test.skip(
      browserName !== 'chromium',
      'WebKit does not support the clipboard-write permission.',
    );
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    // A new, empty paragraph, so the paste has a clean place.
    await page.keyboard.press('Enter');
    await page.evaluate(() => navigator.clipboard.writeText('a **strong** word'));
    // Use the shortcut so the editor keeps the focus (the clipboard read needs a focused document).
    await page.keyboard.press('Control+Alt+Shift+v');
    // The Markdown became a strong mark, not literal asterisks.
    await expect(editorBox(page).locator('strong', { hasText: 'strong' })).toHaveCount(1, {
      timeout: 5000,
    });
    await expect(editorBox(page)).not.toContainText('**strong**');
  });

  test('a paste of Google Docs HTML keeps the bold and italic marks with the production CSP (O12)', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.press('Enter');
    // The HTML of Google Docs: all text is in <b style="font-weight:normal">. The style attributes
    // give the marks. The production CSP of "vite preview" does not apply style attributes.
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData('text/plain', 'Bold plain italic');
      data.setData(
        'text/html',
        '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:700;">Bold</span><span style="font-weight:400;"> plain </span><span style="font-weight:400;font-style:italic;">italic</span></p></b>',
      );
      const editor = document.querySelector('.ps-editor');
      editor?.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await expect(editorBox(page).locator('strong', { hasText: 'Bold' })).toHaveCount(1);
    await expect(editorBox(page).locator('em', { hasText: 'italic' })).toHaveCount(1);
    await expect(editorBox(page).locator('strong', { hasText: 'plain' })).toHaveCount(0);
    await page.keyboard.press('Control+s');
    await expect
      .poll(() => readMockFile(page, 'sections/methods.md'), { timeout: 3000 })
      .toContain('**Bold** plain *italic*\n');
  });

  test('a paste of a Word list gives a Markdown list, and an image gives a notice (O12)', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    await focusEditorEnd(page);
    await page.keyboard.press('Enter');
    // The HTML of Word: each list paragraph has the style mso-list, and its marker is text in a
    // span with the style mso-list:Ignore, in a conditional comment.
    await page.evaluate(() => {
      const item = (level: number, marker: string, content: string) =>
        `<p class=MsoListParagraphCxSpMiddle style='text-indent:-18.0pt;mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>${content}<o:p></o:p></p>`;
      const data = new DataTransfer();
      data.setData('text/plain', 'Item one Item two');
      data.setData(
        'text/html',
        `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment-->${item(1, '·', 'Item one')}${item(2, 'o', 'Nested item')}${item(1, '·', 'Item two')}<p class=MsoNormal>H<sub>2</sub>O and an <img src="image001.png"> image.</p><!--EndFragment--></body></html>`,
      );
      const editor = document.querySelector('.ps-editor');
      editor?.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await expect(page.getByText(editorText('editor.paste.dropped'))).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect
      .poll(() => readMockFile(page, 'sections/methods.md'), { timeout: 3000 })
      .toContain('- Item one\n  - Nested item\n- Item two\n\nH2O and an image.\n');
  });
});
