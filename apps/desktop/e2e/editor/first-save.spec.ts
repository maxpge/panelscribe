// e2e tests of the first save of a file that is not in the standard form (docs/M3-DESIGN.md
// Sections 5.4 and 7.4, A4). The scenario "limits" has the section "limit-export-change" with the
// text "*foo**bar*": the first save changes how Pandoc reads the text, so the editor is read-only
// until the user accepts, and the save takes a before-save snapshot first.

import {
  editorText,
  expect,
  focusEditorEnd,
  openEditorProject,
  openSection,
  showInspectorTab,
  test,
  text,
} from '../fixtures';

const SECTION = 'limit-export-change';

/** Open the scenario "limits" and the section whose first save changes the export. */
async function openExportChange(page: import('@playwright/test').Page): Promise<void> {
  await openEditorProject(page, 'limits');
  await openSection(page, SECTION);
}

test.describe('the first save of a file that is not in the standard form', () => {
  test('the export-change read-only bar names the number of places and offers the places', async ({
    page,
  }) => {
    await openExportChange(page);
    const bar = page.locator('.ps-editor-bar');
    await expect(bar).toContainText('changes how Pandoc reads this file');
    await expect(bar.getByRole('button', { name: editorText('editor.edit_file') })).toBeVisible();
    await expect(bar.getByRole('button', { name: editorText('editor.show_places') })).toBeVisible();
    // The status bar shows the read-only reason.
    await expect(page.getByTestId('status-read-only')).toContainText(
      text('statusbar.read_only_export_change'),
    );
  });

  test('after "Edit the file" the form note shows and the first save takes a before-save snapshot', async ({
    page,
  }) => {
    await openExportChange(page);
    await page
      .locator('.ps-editor-bar')
      .getByRole('button', { name: editorText('editor.edit_file') })
      .click();
    // The file is not canonical, so the status bar shows the form note.
    await expect(page.getByTestId('form-note')).toHaveText(text('statusbar.form_note'));

    await focusEditorEnd(page);
    await page.keyboard.type(' more');
    await page.keyboard.press('Control+s');
    await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.saved'), {
      timeout: 5000,
    });

    await showInspectorTab(page, text('inspector.history'));
    await expect(page.locator('[data-testid="snapshot"][data-kind="before-save"]')).toHaveCount(1);
  });

  test('a failed snapshot shows "Cannot save" and the "Save without a snapshot" button saves', async ({
    page,
  }) => {
    await openExportChange(page);
    await page
      .locator('.ps-editor-bar')
      .getByRole('button', { name: editorText('editor.edit_file') })
      .click();
    // The next snapshot fails. The save then cannot keep the snapshot.
    await page.evaluate(() => window.__panelscribeMock?.failNext('takeSnapshotWithText'));
    await focusEditorEnd(page);
    await page.keyboard.type(' more');
    await page.keyboard.press('Control+s');

    const bar = page.locator('.ps-editor-conflict');
    await expect(bar).toContainText(editorText('editor.cannot_save.snapshot'), { timeout: 5000 });
    await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.cannot_save'));
    const without = bar.getByRole('button', {
      name: editorText('editor.save_without_snapshot'),
    });
    await expect(without).toBeVisible();
    // The user saves without a snapshot. The file is then saved with no snapshot.
    await without.click();
    await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.saved'), {
      timeout: 5000,
    });
    // The save took no before-save snapshot. (The scenario seeds a milestone and an auto snapshot.)
    await showInspectorTab(page, text('inspector.history'));
    await expect(page.locator('[data-testid="snapshot"][data-kind="before-save"]')).toHaveCount(0);
  });
});
