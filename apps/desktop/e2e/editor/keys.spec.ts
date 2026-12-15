// e2e tests of keys that must not lose text: Backspace and Delete next to a table, Ctrl+End in a
// large document, and the undo groups (docs/M3-DESIGN.md Sections 6.7 and 6.8).

import {
  editorBox,
  expect,
  externalWrite,
  openEditorProject,
  openSection,
  readMockFile,
  test,
  text,
} from '../fixtures';
import type { Page } from '@playwright/test';

const METHODS = 'sections/methods.md';
const TABLE = 'Before.\n\n| a | b |\n| --- | --- |\n| cc | dd |\n\nAfter.\n';

/** Write the Methods file, then open it in the editor. */
async function openMethodsWith(page: Page, content: string): Promise<void> {
  await openEditorProject(page);
  await externalWrite(page, METHODS, content);
  await openSection(page, text('nav.methods'));
  await expect(editorBox(page)).toBeVisible();
}

/** Click at the start or at the end of the paragraph with this text. */
async function clickParagraph(page: Page, content: string, side: 'start' | 'end'): Promise<void> {
  await editorBox(page).locator('p', { hasText: content }).first().click();
  await page.keyboard.press(side === 'start' ? 'Home' : 'End');
}

test.describe('keys next to a table', () => {
  test('Backspace after a table, then a key: the cells keep their text', async ({ page }) => {
    await openMethodsWith(page, TABLE);
    await clickParagraph(page, 'After.', 'start');
    await page.keyboard.press('Backspace');
    await expect(editorBox(page).locator('.selectedCell')).toHaveCount(0);
    await page.keyboard.type('Z');
    await page.keyboard.press('Control+s');
    await expect
      .poll(() => readMockFile(page, METHODS))
      .toBe('Before.\n\n| a | b |\n| --- | --- |\n| cc | ddZ |\n\nAfter.\n');
  });

  test('Delete before a table, then a key: the cells keep their text', async ({ page }) => {
    await openMethodsWith(page, TABLE);
    await clickParagraph(page, 'Before.', 'end');
    await page.keyboard.press('Delete');
    await expect(editorBox(page).locator('.selectedCell')).toHaveCount(0);
    await page.keyboard.type('Z');
    await page.keyboard.press('Control+s');
    await expect
      .poll(() => readMockFile(page, METHODS))
      .toBe('Before.\n\n| Za | b |\n| --- | --- |\n| cc | dd |\n\nAfter.\n');
  });

  test('a selection of cells is visible', async ({ page }) => {
    await openMethodsWith(page, TABLE);
    // A drag of the mouse from one cell to the next cell selects the two cells.
    const from = await editorBox(page).locator('td', { hasText: 'cc' }).boundingBox();
    const to = await editorBox(page).locator('td', { hasText: 'dd' }).boundingBox();
    if (from === null || to === null) throw new Error('No cells.');
    await page.mouse.move(from.x + 4, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
    await page.mouse.up();
    const selected = editorBox(page).locator('.selectedCell');
    await expect(selected).toHaveCount(2);
    const background = await selected
      .first()
      .evaluate((cell) => getComputedStyle(cell).backgroundColor);
    expect(background).not.toBe('rgba(0, 0, 0, 0)');
  });
});

test.describe('keys next to a comment (G5)', () => {
  const COMMENT =
    'The volume [Check here.]{.comment-start comment-id="0"}grew fast[]{.comment-end comment-id="0"} in all mice.\n';

  /** Put the cursor next to a comment anchor: after the start or before the end. */
  async function cursorAt(page: Page, anchor: 'commentStart' | 'commentEnd'): Promise<void> {
    await editorBox(page).click();
    await page.evaluate((name) => {
      const element = document.querySelector('.ps-editor') as
        | (Element & {
            editor?: {
              state: {
                doc: {
                  descendants: (
                    visit: (node: { type: { name: string } }, pos: number) => boolean,
                  ) => void;
                };
              };
              commands: { setTextSelection: (pos: number) => boolean };
            };
          })
        | null;
      const editor = element?.editor;
      if (editor === undefined) throw new Error('The editor is not ready.');
      let target = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === name) target = name === 'commentStart' ? pos + 1 : pos;
        return target < 0;
      });
      editor.commands.setTextSelection(target);
    }, anchor);
  }

  test('Backspace after the start of a comment removes the character before the comment, not the comment', async ({
    page,
  }) => {
    await openMethodsWith(page, COMMENT);
    await cursorAt(page, 'commentStart');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Control+s');
    await expect
      .poll(() => readMockFile(page, METHODS), { timeout: 3000 })
      .toBe(
        'The volume[Check here.]{.comment-start comment-id="0"}grew fast[]{.comment-end comment-id="0"} in all mice.\n',
      );
  });

  test('Delete before the end of a comment removes the character after the comment, not the comment', async ({
    page,
  }) => {
    await openMethodsWith(page, COMMENT);
    await cursorAt(page, 'commentEnd');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Control+s');
    await expect
      .poll(() => readMockFile(page, METHODS), { timeout: 3000 })
      .toBe(
        'The volume [Check here.]{.comment-start comment-id="0"}grew fast[]{.comment-end comment-id="0"}in all mice.\n',
      );
  });
});

test.describe('reload keys (Section 7.3)', () => {
  test('F5, Ctrl+R and Ctrl+Shift+R do not reload the page, also when a component stops the key', async ({
    page,
  }) => {
    await openMethodsWith(page, 'Text.\n');
    await clickParagraph(page, 'Text.', 'end');
    // A listener of the bubble phase, after the listeners of the application, records the result.
    await page.evaluate(() => {
      const results: boolean[] = [];
      (window as unknown as { reloadResults: boolean[] }).reloadResults = results;
      window.addEventListener('keydown', (event) => {
        if (event.key === 'F5' || event.code === 'KeyR') results.push(event.defaultPrevented);
      });
      // Some components stop the propagation of a key event. The capture phase must stop the reload
      // before them.
      document.body.addEventListener('keydown', (event) => {
        if (event.key === 'F5') event.stopPropagation();
      });
    });
    await page.keyboard.press('Control+r');
    await page.keyboard.press('Control+Shift+R');
    await page.keyboard.type('Z');
    const results = await page.evaluate(
      () => (window as unknown as { reloadResults: boolean[] }).reloadResults,
    );
    expect(results).toEqual([true, true]);
    const prevented = await page.evaluate(() => {
      const event = new KeyboardEvent('keydown', { key: 'F5', bubbles: true, cancelable: true });
      document.activeElement?.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(true);
    // The editor keeps the text and the page is the same page.
    await expect(editorBox(page)).toContainText('Text.Z');
    expect(await page.evaluate(() => 'reloadResults' in (window as unknown as object))).toBe(true);
  });
});

test.describe('Ctrl+End and Ctrl+Home in a large document (Section 12.2)', () => {
  interface Place {
    empty: boolean;
    atEndOfBlock: boolean;
    atStartOfBlock: boolean;
    head: number;
    lastText: number;
    firstText: number;
  }

  /** The place of the cursor, and the positions of the first and the last text of the document. */
  async function cursorPlace(page: Page): Promise<Place> {
    return page.evaluate(() => {
      interface ResolvedPos {
        parentOffset: number;
        parent: { content: { size: number } };
      }
      interface Doc {
        descendants: (
          visit: (node: { isText: boolean; nodeSize: number }, pos: number) => void,
        ) => void;
      }
      const element = document.querySelector('.ps-editor') as
        | (Element & {
            editor?: {
              state: { selection: { empty: boolean; head: number; $head: ResolvedPos }; doc: Doc };
            };
          })
        | null;
      const state = element?.editor?.state;
      if (state === undefined) throw new Error('The editor is not ready.');
      let firstText = -1;
      let lastText = -1;
      state.doc.descendants((node, pos) => {
        if (!node.isText) return;
        if (firstText < 0) firstText = pos;
        lastText = pos + node.nodeSize;
      });
      const { selection } = state;
      return {
        empty: selection.empty,
        atEndOfBlock: selection.$head.parentOffset === selection.$head.parent.content.size,
        atStartOfBlock: selection.$head.parentOffset === 0,
        head: selection.head,
        lastText,
        firstText,
      };
    });
  }

  test('the first Ctrl+End goes to the end of the document, and the first Ctrl+Home goes to the start', async ({
    page,
  }) => {
    await openEditorProject(page, 'large');
    await openSection(page, text('nav.discussion'));
    const editor = editorBox(page);
    await expect(editor).toBeVisible();
    await editor.locator('p').first().click();
    await page.keyboard.press('Control+End');
    const end = await cursorPlace(page);
    expect(end).toMatchObject({ empty: true, atEndOfBlock: true, head: end.lastText });
    await page.keyboard.press('Control+Home');
    const start = await cursorPlace(page);
    expect(start).toMatchObject({ empty: true, atStartOfBlock: true, head: start.firstText });
  });
});

test.describe('undo groups (Section 6.8)', () => {
  test('Ctrl+S and Enter close the undo group', async ({ page }) => {
    await openMethodsWith(page, 'Start.\n');
    await clickParagraph(page, 'Start.', 'end');
    await page.keyboard.type('AAA');
    await page.keyboard.press('Control+s');
    await page.keyboard.type('BBB');
    await page.keyboard.press('Control+z');
    await expect(editorBox(page).locator('p').first()).toHaveText('Start.AAA');
    await page.keyboard.press('Enter');
    await page.keyboard.type('CCC');
    await page.keyboard.press('Control+z');
    await expect(editorBox(page).locator('p')).toHaveCount(1);
    await expect(editorBox(page).locator('p').first()).toHaveText('Start.AAA');
  });
});
