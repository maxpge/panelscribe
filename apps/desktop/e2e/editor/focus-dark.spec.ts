// e2e tests of focus mode, the colour mode and the contrast of the text and the marks
// (docs/M3-DESIGN.md Sections 5.12 and 11, A15, A16).

import {
  editorBox,
  expect,
  focusEditorEnd,
  openEditorProject,
  openSection,
  runCommand,
  test,
  text,
} from '../fixtures';

/** The WCAG contrast of the editor text and of the spelling mark against the background. */
async function contrast(
  page: import('@playwright/test').Page,
): Promise<{ textRatio: number; markRatio: number }> {
  // Type a misspelling so a spelling mark exists.
  await focusEditorEnd(page);
  await page.keyboard.type(' teh');
  await expect(editorBox(page).locator('.ps-spelling', { hasText: 'teh' })).toHaveCount(1, {
    timeout: 8000,
  });
  return page.evaluate(() => {
    const parse = (value: string): [number, number, number] => {
      const match = value.match(/rgba?\(([^)]+)\)/);
      const parts = (match?.[1] ?? '0,0,0').split(',').map((n) => parseFloat(n));
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
    };
    const lum = ([r, g, b]: [number, number, number]): number => {
      const channel = (v: number): number => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const ratio = (a: [number, number, number], b: [number, number, number]): number => {
      const [hi = 0, lo = 0] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const opaqueBackground = (start: Element): [number, number, number] => {
      let node: Element | null = start;
      while (node !== null) {
        const value = getComputedStyle(node).backgroundColor;
        if (value !== '' && !value.includes('rgba(0, 0, 0, 0)') && value !== 'transparent') {
          return parse(value);
        }
        node = node.parentElement;
      }
      return [255, 255, 255];
    };
    const editor = document.querySelector('.ps-editor');
    const mark = document.querySelector('.ps-spelling');
    if (editor === null || mark === null) throw new Error('No editor or mark.');
    const style = getComputedStyle(editor);
    const background = opaqueBackground(editor);
    const markStyle = getComputedStyle(mark);
    const markColour = markStyle.textDecorationColor || markStyle.color;
    return {
      textRatio: ratio(parse(style.color), background),
      markRatio: ratio(parse(markColour), background),
    };
  });
}

test.describe('focus mode and the colour mode', () => {
  test('the command palette starts and stops focus mode, and Esc stops it', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const shell = page.locator('.shell');
    const navigator = page.getByRole('navigation', { name: text('nav.label') });
    await expect(navigator).toBeVisible();

    await runCommand(page, text('palette.toggle_focus_mode'));
    await expect(shell).toHaveClass(/focus-mode/);
    await expect(navigator).toBeHidden();
    await expect(page.getByTestId('focus-mode-message')).toHaveText(text('focus_mode.on'));

    // Esc stops focus mode.
    await focusEditorEnd(page);
    await page.keyboard.press('Escape');
    await expect(shell).not.toHaveClass(/focus-mode/);
    await expect(navigator).toBeVisible();
  });

  test('the command palette changes the colour mode', async ({ page }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const html = page.locator('html');
    const before = await html.getAttribute('data-colour-mode');
    await runCommand(page, text('palette.toggle_colour_mode'));
    await expect(html).not.toHaveAttribute('data-colour-mode', before ?? 'light');
    const after = await html.getAttribute('data-colour-mode');
    expect([before, after].sort()).toEqual(['dark', 'light']);
    // Toggle back to the first mode.
    await runCommand(page, text('palette.toggle_colour_mode'));
    await expect(html).toHaveAttribute('data-colour-mode', before ?? 'light');
  });

  test('the light mode has a contrast of 4.5:1 for the text and 3:1 for the marks', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const html = page.locator('html');
    await runCommand(page, text('palette.toggle_colour_mode'));
    if ((await html.getAttribute('data-colour-mode')) !== 'light') {
      await runCommand(page, text('palette.toggle_colour_mode'));
    }
    await expect(html).toHaveAttribute('data-colour-mode', 'light');
    const { textRatio, markRatio } = await contrast(page);
    expect(textRatio).toBeGreaterThanOrEqual(4.5);
    expect(markRatio).toBeGreaterThanOrEqual(3);
  });

  test('the dark mode has a contrast of 4.5:1 for the text and 3:1 for the marks', async ({
    page,
  }) => {
    await openEditorProject(page);
    await openSection(page, text('nav.methods'));
    const html = page.locator('html');
    await runCommand(page, text('palette.toggle_colour_mode'));
    if ((await html.getAttribute('data-colour-mode')) !== 'dark') {
      await runCommand(page, text('palette.toggle_colour_mode'));
    }
    await expect(html).toHaveAttribute('data-colour-mode', 'dark');
    const { textRatio, markRatio } = await contrast(page);
    expect(textRatio).toBeGreaterThanOrEqual(4.5);
    expect(markRatio).toBeGreaterThanOrEqual(3);
  });

  for (const mode of ['light', 'dark'] as const) {
    test(`the ${mode} mode has a contrast of 3:1 for the atom borders and 4.5:1 for the dimmed text of focus mode`, async ({
      page,
    }) => {
      await openEditorProject(page, 'rich');
      await openSection(page, text('nav.introduction'));
      const html = page.locator('html');
      if ((await html.getAttribute('data-colour-mode')) !== mode) {
        await runCommand(page, text('palette.toggle_colour_mode'));
      }
      await expect(html).toHaveAttribute('data-colour-mode', mode);
      await expect(editorBox(page).locator('.ps-citation').first()).toBeVisible();
      // The cursor goes into the first list item. Then focus mode dims the other paragraphs.
      await editorBox(page).locator('li').first().click();
      await runCommand(page, text('palette.toggle_focus_mode'));
      await expect(page.locator('.shell')).toHaveClass(/focus-mode/);
      await expect(editorBox(page).locator('li.ps-current')).toHaveCount(1);
      const result = await page.evaluate(() => {
        const parse = (value: string): [number, number, number, number] => {
          const match = value.match(/rgba?\(([^)]+)\)/);
          const parts = (match?.[1] ?? '0,0,0').split(',').map((n) => parseFloat(n));
          return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
        };
        const lum = ([r, g, b]: number[]): number => {
          const channel = (v: number): number => {
            const c = v / 255;
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * channel(r ?? 0) + 0.7152 * channel(g ?? 0) + 0.0722 * channel(b ?? 0);
        };
        const ratio = (a: number[], b: number[]): number => {
          const [hi = 0, lo = 0] = [lum(a), lum(b)].sort((x, y) => y - x);
          return (hi + 0.05) / (lo + 0.05);
        };
        const background = (start: Element): number[] => {
          let node: Element | null = start;
          while (node !== null) {
            const value = parse(getComputedStyle(node).backgroundColor);
            if ((value[3] ?? 1) > 0) return value.slice(0, 3);
            node = node.parentElement;
          }
          return [255, 255, 255];
        };
        // The colour that shows: the colour with the opacity of the element and its ancestors.
        const shown = (element: Element, colour: number[]): number[] => {
          let opacity = 1;
          for (let node: Element | null = element; node !== null; node = node.parentElement) {
            opacity *= parseFloat(getComputedStyle(node).opacity);
          }
          const behind = background(element.closest('.ps-editor') ?? element);
          return colour.slice(0, 3).map((c, i) => c * opacity + (behind[i] ?? 0) * (1 - opacity));
        };
        const borders: Record<string, number> = {};
        for (const selector of [
          '.ps-citation--reference',
          '.ps-citation:not(.ps-citation--reference)',
          '.ps-math',
          '.ps-footnote-ref',
        ]) {
          const element = document.querySelector(`.ps-editor ${selector}`);
          if (element === null) throw new Error(`No element ${selector}.`);
          const style = getComputedStyle(element);
          const behind = background(element.parentElement ?? element);
          borders[selector] = ratio(parse(style.borderTopColor), behind);
        }
        const texts: Record<string, number> = {};
        const dimmed = [
          ...document.querySelectorAll(
            '.ps-editor > p:not(.ps-current), .ps-editor li:not(.ps-current) p',
          ),
        ];
        if (dimmed.length === 0) throw new Error('No dimmed paragraph.');
        dimmed.forEach((element, index) => {
          const colour = shown(element, parse(getComputedStyle(element).color));
          texts[`${element.tagName}${index}`] = ratio(colour, background(element));
        });
        const lists = [...document.querySelectorAll('.ps-editor ul, .ps-editor ol')].map(
          (element) => getComputedStyle(element).listStyleType,
        );
        return { borders, texts, lists };
      });
      for (const [selector, value] of Object.entries(result.borders)) {
        expect.soft(value, `border of ${selector}`).toBeGreaterThanOrEqual(3);
      }
      for (const [name, value] of Object.entries(result.texts)) {
        expect.soft(value, `dimmed text ${name}`).toBeGreaterThanOrEqual(4.5);
      }
      // The lists show their markers.
      expect(result.lists.length).toBeGreaterThan(0);
      for (const type of result.lists) expect.soft(type).not.toBe('none');
    });
  }
});
