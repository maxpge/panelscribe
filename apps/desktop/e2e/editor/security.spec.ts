// LD10: a hostile project runs no script (docs/M3-DESIGN.md Section 13, rules S1-S17).
//
// The scenario "hostile" loads fixtures/projects/hostile. Its files hold a script element, an
// "onerror" image, a "javascript:" link and URL, an iframe, a hostile SVG figure, a comment with a
// script author, dangerous span and div attributes, a front matter with a script, and a project title
// with a script. Each tries to set window.__pwned. The test proves that the flag stays undefined, that
// the page makes no request to the network host of the fixture, and that no dialog or new page opens.
//
// The paste test (second describe) pastes hostile clipboard HTML: inline code, style elements with
// @import, style sheet links, network images, objects, and javascript: and data: links. The Content
// Security Policy blocks the inline event handlers and inline styles of the pasted fragment; the test
// accepts only the directives "script-src-attr", "style-src-attr" and "style-src-elem", which prove
// that the policy stopped the inline code. The page must make no request to a different server.

import { test as rawTest, expect as rawExpect } from '@playwright/test';
import {
  test,
  expect,
  text,
  openSection,
  openResultByNumber,
  focusEditorEnd,
  readMockFile,
} from '../fixtures';

/** Open the hostile project. Its title is not the title of the example project, so wait for the shell. */
async function openHostile(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/?mockScenario=hostile');
  await expect(page.getByRole('banner')).toBeVisible();
  await page.getByRole('button', { name: text('start.open'), exact: true }).click();
  await expect(page.getByRole('navigation', { name: text('nav.label') })).toBeVisible();
}

test.describe('LD10 hostile project', () => {
  test('open, type and save hostile files and run no script', async ({ page }) => {
    const networkRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('example.org')) networkRequests.push(request.url());
    });
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    const newPages: string[] = [];
    page.context().on('page', (other) => newPages.push(other.url()));

    await openHostile(page);

    async function expectInert(where: string): Promise<void> {
      const state = await page.evaluate(() => ({
        pwned: (window as unknown as { __pwned?: unknown }).__pwned,
        frozenObject: Object.isFrozen(Object.prototype),
        shell: document.querySelectorAll('.ps-shell').length,
        pwnedId: document.querySelectorAll('#pwned').length,
        liveScripts: document.querySelectorAll('.ps-editor script, .ps-result script').length,
        liveFrames: document.querySelectorAll('.ps-editor iframe, .ps-result iframe').length,
      }));
      expect(state.pwned, `${where}: no script ran`).toBeUndefined();
      expect(state.frozenObject, `${where}: Object.prototype is frozen`).toBe(true);
      expect(state.shell, `${where}: no .ps-shell element from the content`).toBe(0);
      expect(state.pwnedId, `${where}: no #pwned element from the content`).toBe(0);
      expect(state.liveScripts, `${where}: no live script element`).toBe(0);
      expect(state.liveFrames, `${where}: no live iframe element`).toBe(0);
    }

    // The project title (a script and an onerror image) is in the top bar from the first paint.
    await expectInert('title');

    await openSection(page, 'Introduction');
    await expect(page.locator('.ps-editor')).toBeVisible();
    await expectInert('introduction');

    await openSection(page, 'Discussion');
    await expect(page.locator('.ps-editor')).toBeVisible();
    await expectInert('discussion');

    // The Result front matter holds a script title and script to-do items; the body holds raw HTML.
    await openResultByNumber(page, 1);
    await expectInert('result');

    // Type and save the Introduction. The raw blocks must stay byte for byte.
    await openSection(page, 'Introduction');
    await focusEditorEnd(page);
    await page.keyboard.type(' INERT_MARKER');
    await expect(page.getByTestId('save-state')).toHaveText(text('statusbar.saved'), {
      timeout: 4000,
    });
    const saved = await readMockFile(page, 'sections/introduction.md');
    expect(saved, 'the raw script block stays byte for byte').toContain(
      '<script>window.__pwned = 1</script>',
    );
    expect(saved, 'the raw onerror image stays byte for byte').toContain(
      '<img src=x onerror="window.__pwned=2">',
    );
    expect(saved, 'the typed text is saved').toContain('INERT_MARKER');
    await expectInert('after save');

    expect(networkRequests, 'no request to the network host of the content').toEqual([]);
    expect(dialogs, 'no dialog opens').toEqual([]);
    expect(newPages, 'no new page opens').toEqual([]);
  });
});

const HOSTILE_PASTE_HTML = [
  // A wrong clipboard token with a data-pm-slice context that names a raw block (the parse must not
  // make a raw node without the token of the last copy).
  '<div data-pm-slice="1 1 [&quot;rawBlock&quot;,{&quot;value&quot;:&quot;x&quot;,&quot;reason&quot;:&quot;html&quot;}]" data-ps-clip="0000000000000000">',
  '<script>window.__pwned = 40</script>',
  '<p onclick="window.__pwned=41" style="background:url(https://example.org/x)">hi <img src=x onerror="window.__pwned=42"></p>',
  '<svg onload="window.__pwned=43"><script>window.__pwned=44</script></svg>',
  '<iframe src="javascript:window.__pwned=45"></iframe>',
  '<a href="javascript:window.__pwned=46">link</a>',
  '<a href="data:text/html,<script>window.__pwned=47</script>">data link</a>',
  '<style>@import url(https://example.net/import.css); p { background: url(https://example.net/bg.png) }</style>',
  '<link rel="stylesheet" href="https://example.net/sheet.css">',
  '<p>An image: <img src="https://example.net/image.png" alt="net"></p>',
  '<object data="https://example.net/object.swf" type="application/x-shockwave-flash"></object>',
  '<embed src="https://example.net/embed.swf">',
  '<span data-ps-math="\\href{javascript:window.__pwned=48}{x}">math</span>',
  '<ol start="abc"><li>one</li></ol>',
  '<table><tr><th colspan="2">h</th></tr><tr><td>a</td><td>b</td></tr></table>',
  '</div>',
].join('');

// The CSP directives that the hostile paste may raise. They prove that the policy blocked the inline
// event handlers, the inline styles and the style elements of the fragment (no inline code ran).
const PASTE_CSP_ALLOWED = new Set(['script-src-attr', 'style-src-attr', 'style-src-elem']);

/** The raw nodes, the links with a javascript: or data: address, and the text of the editor document. */
async function editorFacts(
  page: import('@playwright/test').Page,
): Promise<{ raw: number; badLinks: number; text: string }> {
  return page.evaluate(() => {
    interface DocNode {
      type: { name: string };
      marks: { type: { name: string }; attrs: Record<string, unknown> }[];
      descendants: (visit: (node: DocNode) => void) => void;
      textContent: string;
    }
    const element = document.querySelector('.ps-editor') as
      (Element & { editor?: { state: { doc: DocNode } } }) | null;
    const doc = element?.editor?.state.doc;
    if (doc === undefined) throw new Error('The editor is not ready.');
    let raw = 0;
    let badLinks = 0;
    doc.descendants((node) => {
      if (node.type.name === 'rawBlock' || node.type.name === 'rawInline') raw += 1;
      for (const mark of node.marks) {
        const href = String(mark.attrs.href);
        if (mark.type.name === 'link' && /^\s*(javascript|data|vbscript):/i.test(href)) {
          badLinks += 1;
        }
      }
    });
    return { raw, badLinks, text: doc.textContent };
  });
}

// The paste raises CSP violations by design, so this test uses the base fixture, not the strict one
// that fails on any violation. It records the violations and checks that only the allowed ones happen.
rawTest('LD10 pasting hostile HTML runs no script', async ({ page, browserName }) => {
  // WebKit does not know the "clipboard-write" permission, and it reports the CSP "effectiveDirective"
  // as "script-src" / "style-src", not the "-attr" forms this test checks. So it runs in Chromium only.
  // The open-and-save LD10 test above still runs in both browsers.
  rawTest.skip(browserName !== 'chromium', 'WebKit clipboard and CSP directives differ.');
  await page.addInitScript(() => {
    const violations: string[] = [];
    (window as unknown as { __csp?: string[] }).__csp = violations;
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push(event.effectiveDirective);
    });
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const networkRequests: string[] = [];
  let pasted = false;
  page.on('request', (request) => {
    // After the paste, each request must go to the preview server of the test.
    const origin = new URL(page.url() === 'about:blank' ? request.url() : page.url()).origin;
    if (pasted && !request.url().startsWith(`${origin}/`)) networkRequests.push(request.url());
  });

  await page.goto('/?mockScenario=hostile');
  await rawExpect(page.getByRole('banner')).toBeVisible();
  await page.getByRole('button', { name: text('start.open'), exact: true }).click();
  await rawExpect(page.getByRole('navigation', { name: text('nav.label') })).toBeVisible();
  await openSection(page, 'Introduction');
  await focusEditorEnd(page);
  // The hostile file has raw nodes and links of its own. The paste must add none.
  const before = await editorFacts(page);

  await page.evaluate(async (html) => {
    const item = new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob(['plain text'], { type: 'text/plain' }),
    });
    await navigator.clipboard.write([item]);
  }, HOSTILE_PASTE_HTML);
  pasted = true;
  await page.keyboard.press('Control+v');

  // Give the paste and any blocked inline code time to run (it must not).
  await page.waitForTimeout(600);

  const result = await page.evaluate(() => ({
    pwned: (window as unknown as { __pwned?: unknown }).__pwned,
    csp: (window as unknown as { __csp?: string[] }).__csp ?? [],
    liveScripts: document.querySelectorAll('.ps-editor script').length,
    liveFrames: document.querySelectorAll('.ps-editor iframe').length,
    liveStyles: document.querySelectorAll('.ps-editor style, .ps-editor link').length,
    liveObjects: document.querySelectorAll('.ps-editor object, .ps-editor embed').length,
  }));

  rawExpect(result.pwned, 'no inline script ran').toBeUndefined();
  rawExpect(result.liveScripts, 'no live script in the editor').toBe(0);
  rawExpect(result.liveFrames, 'no live iframe in the editor').toBe(0);
  rawExpect(result.liveStyles, 'no style or link element in the editor').toBe(0);
  rawExpect(result.liveObjects, 'no object or embed element in the editor').toBe(0);
  const after = await editorFacts(page);
  rawExpect(after.text, 'the paste put its text into the editor').toContain('data link');
  rawExpect(after.raw, 'the paste made no raw node').toBe(before.raw);
  rawExpect(after.badLinks, 'the paste made no link with a javascript: or a data: address').toBe(
    before.badLinks,
  );
  rawExpect(networkRequests, 'no request to a server that is not the preview server').toEqual([]);
  const unexpected = result.csp.filter((directive) => !PASTE_CSP_ALLOWED.has(directive));
  rawExpect(unexpected, 'only inline-handler and inline-style blocks happen').toEqual([]);
  rawExpect(result.csp.length, 'the CSP blocked the inline code of the paste').toBeGreaterThan(0);
});
