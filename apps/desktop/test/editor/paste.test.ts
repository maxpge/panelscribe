// Copy, cut, paste and drop (docs/M3-DESIGN.md Section 6.4, rules S6 and S17, review cases R3 to R6).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { checkNode } from '@panelscribe/core';
import { forgetCopy } from '../../src/editor/schema/clip';
import {
  checkPastedSlice,
  cleanPastedHtml,
  hideStyleAttributes,
  PASTE_HTML_LIMIT,
  pasteSlice,
  sliceText,
  textToSlice,
} from '../../src/editor/plugins/paste';
import { subscribeNotices } from '../../src/editor/plugins/notices';
import { destroyEditor, fullEditor, markdownOf, textPos } from './helpers';

let editor: Editor | null = null;

beforeEach(() => forgetCopy());

afterEach(() => {
  if (editor !== null) destroyEditor(editor);
  editor = null;
  forgetCopy();
});

function open(markdown = 'Start.\n'): Editor {
  editor = fullEditor(markdown);
  editor.setEditable(true, false);
  return editor;
}

/** A clipboard data object for the events of jsdom. */
class FakeClipboard {
  readonly data = new Map<string, string>();
  readonly files: File[] = [];
  readonly types: string[] = [];
  getData(type: string): string {
    return this.data.get(type) ?? '';
  }
  setData(type: string, value: string): void {
    this.data.set(type, value);
  }
  clearData(): void {
    this.data.clear();
  }
}

function clipboardEvent(type: string, clipboard: FakeClipboard): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: clipboard });
  return event;
}

/** Paste text and HTML at the end of the first paragraph. */
function paste(current: Editor, text: string, html = ''): void {
  const view = current.view;
  const end = (view.state.doc.firstChild?.nodeSize ?? 2) - 1;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
  const clipboard = new FakeClipboard();
  clipboard.setData('text/plain', text);
  if (html !== '') clipboard.setData('text/html', html);
  view.dom.dispatchEvent(clipboardEvent('paste', clipboard));
}

/** Paste text and HTML at a position. */
function pasteAt(current: Editor, pos: number, text: string, html = ''): void {
  const view = current.view;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
  const clipboard = new FakeClipboard();
  clipboard.setData('text/plain', text);
  if (html !== '') clipboard.setData('text/html', html);
  view.dom.dispatchEvent(clipboardEvent('paste', clipboard));
}

/** Copy the text between two positions with the copy event. Give the clipboard. */
function copy(current: Editor, from: number, to: number): FakeClipboard {
  const view = current.view;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
  const clipboard = new FakeClipboard();
  view.dom.dispatchEvent(clipboardEvent('copy', clipboard));
  return clipboard;
}

function typesOf(current: Editor): string[] {
  const names: string[] = [];
  current.state.doc.descendants((node) => {
    names.push(node.type.name);
    return true;
  });
  return names;
}

describe('plain text', () => {
  it('makes a paragraph for each blank line and a space for each line end', () => {
    const current = open();
    const slice = textToSlice('one\ntwo\r\n\r\nthree\n\n\nfour', current.schema);
    const texts: string[] = [];
    slice.content.forEach((node) => texts.push(node.textContent));
    expect(texts).toEqual(['one two', 'three', 'four']);
  });

  it('does not read Markdown syntax in pasted text (R4, no paste rules)', () => {
    const current = open();
    paste(current, 'a *b* c **d** `e` $x$');
    expect(markdownOf(current)).toBe('Start.a \\*b\\* c \\*\\*d\\*\\* \\`e\\` \\$x$\n');
    expect(typesOf(current)).not.toContain('inlineMath');
  });

  it('pastes two paragraphs', () => {
    const current = open();
    paste(current, ' one \n\n two');
    expect(markdownOf(current)).toBe('Start.one\n\ntwo\n');
  });
});

describe('paste into a table cell', () => {
  const TABLE = '| a | b |\n|---|---|\n| c | d |\n';
  const WRITTEN = (cell: string): string => `| a | b |\n| --- | --- |\n| ${cell} | d |\n`;

  it.each([
    ['two paragraphs of text', 'one\n\ntwo', '', 'cone two'],
    ['an HTML list', 'l1 l2', '<ul><li>l1</li><li>l2</li></ul>', 'cl1 l2'],
    ['an HTML heading and a paragraph', 'H p', '<h2>H</h2><p>p</p>', 'cH p'],
    [
      'an HTML table',
      'x y',
      '<table><tr><th>x</th><th>y</th></tr><tr><td>z</td><td>w</td></tr></table>',
      'cx y z w',
    ],
    ['bold text in two paragraphs', 'B t', '<p><strong>B</strong></p><p>t</p>', 'c**B** t'],
  ])('pastes %s as text of the cell and keeps the table', (_name, text, html, cell) => {
    const current = open(TABLE);
    pasteAt(current, textPos(current.state.doc, 'c') + 1, text, html);
    expect(typesOf(current).filter((name) => name === 'table')).toHaveLength(1);
    expect(markdownOf(current)).toBe(WRITTEN(cell));
    expect(() => checkNode(current.state.doc)).not.toThrow();
  });

  it('pastes text with a line break as one line of the cell', () => {
    const current = open(TABLE);
    pasteAt(current, textPos(current.state.doc, 'c') + 1, 'x y', '<p>x<br>y</p>');
    expect(markdownOf(current)).toBe(WRITTEN('cx y'));
  });
});

describe('HTML', () => {
  it('keeps the bold and italic marks of simple HTML', () => {
    const current = open();
    paste(current, 'a b c', '<p>a <strong>b</strong> <em>c</em></p>');
    expect(markdownOf(current)).toBe('Start.a **b** *c*\n');
  });

  it.each([
    [
      'Word',
      "<html xmlns:o='urn:schemas-microsoft-com:office:office'><body><p class=MsoNormal><b><span style='font-size:12.0pt'>Bold</span></b> text<o:p></o:p></p></body></html>",
    ],
    [
      'Google Docs',
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:700;">Bold</span><span style="font-weight:400;"> text</span></p></b>',
    ],
    ['LibreOffice', '<p style="margin-bottom: 0cm"><b>Bold</b> text</p>'],
  ])('pastes the HTML of %s as valid content (open issue O12)', (_name, html) => {
    const current = open();
    paste(current, 'Bold text', html);
    expect(() => checkNode(current.state.doc)).not.toThrow();
    expect(current.state.doc.textContent).toContain('Bold');
    expect(current.state.doc.textContent).toContain('text');
    expect(() => markdownOf(current)).not.toThrow();
  });

  it('changes the style attributes to tags and removes style, link and script elements', () => {
    const html = cleanPastedHtml(
      '<style>p{}</style><link rel="stylesheet" href="x.css"><b style="font-weight:normal"><p><span style="font-weight:700">B</span><span style="font-style:italic">I</span></p></b><script>x</script>',
    );
    expect(html).not.toMatch(/style=|<style|<link|<script/);
    expect(html).toContain('<strong>B</strong>');
    expect(html).toContain('<em>I</em>');
    expect(html).not.toMatch(/<b[\s>]/);
  });

  it('gives HTML with no style attribute and no link element the same text', () => {
    const html = '<p>a <strong>b</strong></p>';
    expect(cleanPastedHtml(html)).toBe(html);
  });

  describe('with the production CSP, which does not apply style attributes', () => {
    // Under "style-src 'self'", Chromium does not apply the style attributes of pasted HTML:
    // element.style is empty, but getAttribute('style') gives the text. This stub does the same.
    beforeEach(() => {
      const empty = document.createElement('div').style;
      vi.spyOn(HTMLElement.prototype, 'style', 'get').mockReturnValue(empty);
    });
    afterEach(() => vi.restoreAllMocks());

    it.each([
      [
        'Google Docs',
        '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:700;">Bold</span><span style="font-weight:400;"> text</span></p></b>',
        'Start.**Bold** text\n',
      ],
      [
        'Google Docs with italic',
        '<b style="font-weight:normal;"><p><span style="font-weight:400;">plain </span><span style="font-style:italic;font-weight:400">italic</span></p></b>',
        'Start.plain *italic*\n',
      ],
      [
        'Word',
        "<p class=MsoNormal><b><span style='font-size:12.0pt'>Bold</span></b> text</p>",
        'Start.**Bold** text\n',
      ],
      [
        'a span with font-weight bold',
        '<p><span style="font-weight: bold">Bold</span> text</p>',
        'Start.**Bold** text\n',
      ],
      [
        'an i tag with font-style normal',
        '<p><i style="font-style: normal">plain</i> text</p>',
        'Start.plain text\n',
      ],
    ])('keeps the marks of the HTML of %s', (_name, html, markdown) => {
      const current = open();
      paste(current, 'Bold text', html);
      expect(markdownOf(current)).toBe(markdown);
    });
  });

  it.each([
    ['invalid heading attributes (R2)', '<h1 attributes="[object Object]">x</h1>'],
    ['an ordered list with start="abc" (R5)', '<ol start="abc"><li>x</li></ol>'],
    ['a script', '<p>x</p><script>window.pasted = 1</script>'],
    ['an image with an event attribute', '<p>x<img src="y" onerror="window.pasted = 1"></p>'],
    ['a link with a javascript: address', '<p><a href="javascript:window.pasted=1">x</a></p>'],
    ['a style attribute', '<p style="color:red"><span style="font-size:40px">x</span></p>'],
    ['a code block with a bad language', '<pre><code class="language-a&quot;b">x</code></pre>'],
    [
      'a data-pm-slice context with invalid attributes',
      '<h1 data-pm-slice="1 1 [&quot;heading&quot;,{&quot;level&quot;:99,&quot;attributes&quot;:&quot;bad&quot;}]">x</h1>',
    ],
    [
      'a data-pm-slice context with a raw block',
      '<p data-pm-slice="0 0 [&quot;rawBlock&quot;,{&quot;value&quot;:&quot;x&quot;}]">x</p>',
    ],
    ['a raw node with no token', '<code data-ps-clip="0123456789abcdef0123">x</code>'],
  ])('pastes HTML with %s as valid content (S6)', (_name, html) => {
    const current = open();
    (window as unknown as { pasted?: number }).pasted = 0;
    paste(current, 'x', html);
    expect(() => checkNode(current.state.doc)).not.toThrow();
    expect(() => markdownOf(current)).not.toThrow();
    expect((window as unknown as { pasted?: number }).pasted).toBe(0);
    expect(typesOf(current)).not.toContain('rawBlock');
    expect(typesOf(current)).not.toContain('rawInline');
    expect(current.state.doc.textContent).toContain('x');
  });

  it('pastes a link with a safe address', () => {
    const current = open();
    paste(current, 'x', '<p><a href="https://example.org/a">x</a></p>');
    expect(markdownOf(current)).toBe('Start.[x](https://example.org/a)\n');
  });

  it('pastes a link with a javascript: address as text', () => {
    const current = open();
    paste(current, 'x', '<p><a href="javascript:alert(1)">x</a></p>');
    expect(markdownOf(current)).toBe('Start.x\n');
  });

  it('makes paragraphs from a table with colspan 2 (R6, G10)', () => {
    const current = open();
    paste(
      current,
      'a b c',
      '<table><tr><th colspan="2">a</th></tr><tr><td>b</td><td>c</td></tr></table>',
    );
    expect(typesOf(current)).not.toContain('table');
    expect(current.state.doc.textContent).toContain('a');
    expect(() => markdownOf(current)).not.toThrow();
  });

  it('makes paragraphs from a table with rows of different lengths (R6)', () => {
    const current = open();
    paste(current, 'a b c', '<table><tr><td>a</td></tr><tr><td>b</td><td>c</td></tr></table>');
    expect(typesOf(current)).not.toContain('table');
    expect(() => markdownOf(current)).not.toThrow();
  });

  it('keeps a rectangular table', () => {
    const current = open();
    paste(
      current,
      'a b c d',
      '<table><tr><th>a</th><th>b</th></tr><tr><td>c</td><td>d</td></tr></table>',
    );
    expect(typesOf(current)).toContain('table');
    expect(markdownOf(current)).toContain('| a | b |');
  });

  it('pastes HTML larger than 1 MB as text and shows a notice', () => {
    const current = open();
    const notices: string[] = [];
    const stop = subscribeNotices((key) => notices.push(key));
    const html = `<p><strong>big</strong>${'x'.repeat(PASTE_HTML_LIMIT)}</p>`;
    const { slice, kept } = pasteSlice(current.view, 'big text', html, false);
    stop();
    expect(kept).toBe(false);
    expect(notices).toEqual(['editor.paste.too_large']);
    expect(slice.content.textBetween(0, slice.content.size)).toBe('big text');
  });

  it('pastes the text when the HTML parse stops with an error', () => {
    const current = open();
    const { slice } = pasteSlice(
      current.view,
      'fallback',
      '<ol start="abc"><li>x</li></ol>',
      false,
    );
    expect(slice.size).toBeGreaterThan(0);
  });
});

describe('the check of a pasted slice', () => {
  it('makes text from a slice with a raw node when raw nodes are not permitted', () => {
    const current = open('A `<b>`{=html} c.\n');
    const doc = current.state.doc;
    const slice = doc.slice(1, (doc.firstChild?.content.size ?? 0) + 1);
    const checked = checkPastedSlice(slice, current.schema, false);
    expect(checked).not.toBe(slice);
    const names: string[] = [];
    checked.content.descendants((node) => {
      names.push(node.type.name);
      return true;
    });
    expect(names).not.toContain('rawInline');
    expect(sliceText(slice, current.schema)).toBe('A `<b>`{=html} c.');
  });

  it('gives the same slice when all is valid', () => {
    const current = open('A *b* c.\n');
    const slice = current.state.doc.slice(1, 6);
    expect(checkPastedSlice(slice, current.schema, false)).toBe(slice);
  });
});

describe('the internal clipboard (S17)', () => {
  const text = 'A `<b>`{=html} and $x$ c.\n';

  it('copies each node type with no error (R3)', () => {
    const current = open(
      [
        '# Head {#sec:a}',
        '',
        'A [b]{#one} `<b>`{=html} $x$ [@key] [x]{.comment-start comment-id="0"}c[]{.comment-end comment-id="0"}[^1].',
        '',
        '$$ y $$ {#eq:a}',
        '',
        '::: {#box:a}',
        'Box.',
        ':::',
        '',
        '| a | b |',
        '| --- | --- |',
        '| c | d |',
        '',
        '<div>raw</div>',
        '',
        '[^1]: Note.',
        '',
      ].join('\n'),
    );
    const clipboard = copy(current, 0, current.state.doc.content.size);
    expect(clipboard.getData('text/html')).toContain('data-ps-clip');
    expect(clipboard.getData('text/plain')).toContain('Head');
  });

  it('pastes the kept slice for the token of the last copy', () => {
    const current = open(text);
    const doc = current.state.doc;
    const clipboard = copy(current, 1, (doc.firstChild?.nodeSize ?? 2) - 1);
    const html = clipboard.getData('text/html');
    expect(html).toMatch(/data-ps-clip="[0-9A-Za-z-]{16,64}"/);
    const { kept } = pasteSlice(current.view, clipboard.getData('text/plain'), html, false);
    expect(kept).toBe(true);
    paste(current, clipboard.getData('text/plain'), html);
    expect(markdownOf(current)).toBe('A `<b>`{=html} and $x$ c.A `<b>`{=html} and $x$ c.\n');
  });

  it('does not use the kept slice for a wrong token', () => {
    const current = open(text);
    const doc = current.state.doc;
    const clipboard = copy(current, 1, (doc.firstChild?.nodeSize ?? 2) - 1);
    const html = clipboard
      .getData('text/html')
      .replace(/data-ps-clip="[^"]*"/g, 'data-ps-clip="ffffffffffffffffffff"');
    const { kept } = pasteSlice(current.view, 'other text', html, false);
    expect(kept).toBe(false);
    paste(current, 'other text', html);
    expect(typesOf(current).filter((name) => name === 'rawInline')).toHaveLength(1);
    expect(() => checkNode(current.state.doc)).not.toThrow();
  });

  it('uses the kept slice when the HTML has no token but the text is the copied text', () => {
    const current = open('A *b* c.\n');
    const clipboard = copy(current, 1, 8);
    const { kept } = pasteSlice(
      current.view,
      clipboard.getData('text/plain'),
      '<p>A <i>b</i> c.</p>',
      false,
    );
    expect(kept).toBe(true);
  });

  it('cuts with no error and the cut text goes away', () => {
    const current = open(text);
    const view = current.view;
    const from = textPos(view.state.doc, 'and');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, from + 4)));
    const clipboard = new FakeClipboard();
    view.dom.dispatchEvent(clipboardEvent('cut', clipboard));
    expect(clipboard.getData('text/plain')).toBe('and ');
    expect(markdownOf(current)).toBe('A `<b>`{=html} $x$ c.\n');
  });
});

describe('drop', () => {
  it('does nothing with a drop of files', () => {
    const current = open();
    const before = current.state.doc;
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', {
      value: { files: [new File(['x'], 'x.png')], getData: () => '' },
    });
    current.view.dom.dispatchEvent(event);
    expect(current.state.doc).toBe(before);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('Word lists and content that the editor does not keep (O12)', () => {
  // The production CSP: the style attributes are not applied (see above).
  beforeEach(() => {
    const empty = document.createElement('div').style;
    vi.spyOn(HTMLElement.prototype, 'style', 'get').mockReturnValue(empty);
  });
  afterEach(() => vi.restoreAllMocks());

  /** A list paragraph of Word, with its marker in a span with the style mso-list:Ignore. */
  function wordItem(level: number, marker: string, text: string): string {
    return (
      `<p class=MsoListParagraphCxSpMiddle style='margin-left:${36 * level}.0pt;text-indent:-18.0pt;mso-list:l0 level${level} lfo1'>` +
      `<![if !supportLists]><span style='font-family:Symbol;mso-fareast-font-family:Symbol'>` +
      `<span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span>` +
      `<![endif]>${text}<o:p></o:p></p>\n`
    );
  }

  function wordHtml(items: string): string {
    return (
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body lang=EN-GB><!--StartFragment-->' +
      `<p class=MsoNormal>Before.<o:p></o:p></p>\n${items}<p class=MsoNormal>After.<o:p></o:p></p>` +
      '<!--EndFragment--></body></html>'
    );
  }

  it.each([
    [
      'a bullet list with a nested item',
      wordItem(1, '·', 'Item one') + wordItem(2, 'o', 'Nested item') + wordItem(1, '·', 'Item two'),
      '- Item one\n  - Nested item\n- Item two\n',
    ],
    [
      'a numbered list',
      wordItem(1, '1.', 'First') + wordItem(1, '2.', 'Second'),
      '1. First\n2. Second\n',
    ],
    [
      'a numbered list that starts at 3',
      wordItem(1, '3.', 'Third') + wordItem(1, '4.', 'Fourth'),
      '3. Third\n4. Fourth\n',
    ],
    [
      'a numbered list with a nested bullet list',
      wordItem(1, '1.', 'First') + wordItem(2, '§', 'Point') + wordItem(1, '2.', 'Second'),
      '1. First\n   - Point\n2. Second\n',
    ],
  ])('makes a Markdown list from %s, with no marker text', (_name, items, list) => {
    const current = open('');
    paste(current, 'x', wordHtml(items));
    expect(markdownOf(current)).toBe(`Before.\n\n${list}\nAfter.\n`);
  });

  it('shows a notice when the pasted HTML has an image, a subscript or a superscript', () => {
    const current = open();
    const notices: string[] = [];
    const stop = subscribeNotices((key) => notices.push(key));
    paste(current, 'x', '<p>H<sub>2</sub>O and x<sup>2</sup> and an <img src="a.png"> image</p>');
    stop();
    expect(notices).toEqual(['editor.paste.dropped']);
    expect(markdownOf(current)).toBe('Start.H2O and x2 and an image\n');
  });

  it('shows no notice for HTML with only text, marks and lists', () => {
    const current = open();
    const notices: string[] = [];
    const stop = subscribeNotices((key) => notices.push(key));
    paste(current, 'x', '<p><b>Bold</b> text</p><ul><li>One</li></ul>');
    stop();
    expect(notices).toEqual([]);
  });
});

describe('hideStyleAttributes (no CSP error at the parse of pasted HTML)', () => {
  it('renames the style attributes in the tags and keeps the text', () => {
    expect(
      hideStyleAttributes('<p style="font-weight:700" data-x="1">style=1 <b STYLE = "a">b</b></p>'),
    ).toBe(
      '<p data-ps-style="font-weight:700" data-x="1">style=1 <b data-ps-style = "a">b</b></p>',
    );
  });

  it('gives HTML with no style attribute from cleanPastedHtml', () => {
    const html = cleanPastedHtml(
      '<b style="font-weight:normal"><span style="font-weight:700">Bold</span> <span style="font-style:italic">it</span></b>',
    );
    expect(html).not.toMatch(/style/i);
    expect(html).toContain('<strong>Bold</strong>');
    expect(html).toContain('<em>it</em>');
  });
});
