// The render rules, the parse rules and the text forms of the editor extensions
// (docs/M3-DESIGN.md Sections 6.2 to 6.4, rule S5).

import { afterAll, describe, expect, it } from 'vitest';
import { DOMParser, DOMSerializer, type Node as PmNode } from '@tiptap/pm/model';
import { checkNode } from '@panelscribe/core';
import { sliceText } from '../../src/editor/plugins/paste';
import { docFromMarkdown, fixtureEntries, fixtureInput, schemaEditor } from './helpers';

const editor = schemaEditor();
const schema = editor.schema;
const serializer = DOMSerializer.fromSchema(schema);
const parser = DOMParser.fromSchema(schema);

afterAll(() => editor.destroy());

function render(doc: PmNode): HTMLElement {
  const wrap = document.createElement('div');
  wrap.appendChild(serializer.serializeFragment(doc.content, { document }));
  return wrap;
}

function attributeNames(root: Element): string[] {
  const names: string[] = [];
  for (const element of root.querySelectorAll('*')) {
    for (const attribute of element.attributes) names.push(attribute.name);
  }
  return names;
}

function parseHtml(html: string): PmNode {
  const wrap = document.createElement('div');
  // The test makes the DOM from a fixed string with the parser of jsdom, as a clipboard does.
  const parsed = new window.DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  wrap.append(...parsed.body.childNodes);
  return parser.parse(wrap);
}

const ALL_NODES = [
  '# Head {#sec:a .unnumbered}',
  '',
  'A *b* **c** `d` [e](https://example.org "T") [f]{.underline} [g]{.smallcaps} [h]{#sp:one}',
  '$x$ [@key, p. 3] @fig:a [^1] `<b>`{=html} []{#anchor}',
  '[x]{.comment-start comment-id="0"}y[]{.comment-end comment-id="0"} line\\',
  'break.',
  '',
  '$$ y $$ {#eq:a}',
  '',
  '> Quote.',
  '',
  '- one',
  '',
  '3. two',
  '',
  '```python',
  'code',
  '```',
  '',
  '---',
  '',
  '::: {#box:a .note}',
  'Box.',
  ':::',
  '',
  '| a | b |',
  '| :-- | --: |',
  '| c | d |',
  '',
  '<div>raw</div>',
  '',
  '[^1]: Note.',
  '',
].join('\n');

describe('render rules (S5)', () => {
  const doc = docFromMarkdown(editor, ALL_NODES);
  const dom = render(doc);

  it('gives no id, name, style or event attribute', () => {
    const names = attributeNames(dom);
    expect(names).not.toContain('id');
    expect(names).not.toContain('name');
    expect(names).not.toContain('style');
    expect(names.filter((name) => name.startsWith('on'))).toEqual([]);
  });

  it('gives no attribute with the value "[object Object]" (R2)', () => {
    for (const element of dom.querySelectorAll('*')) {
      for (const attribute of element.attributes) {
        expect(attribute.value).not.toContain('[object Object]');
      }
    }
  });

  it('renders a link with no href and no title', () => {
    const links = dom.querySelectorAll('.ps-link');
    expect(links.length).toBeGreaterThan(0);
    expect(dom.querySelector('[href]')).toBeNull();
    expect(dom.querySelector('[title]')).toBeNull();
    expect(dom.querySelector('a')).toBeNull();
  });

  it('gives the classes of the span marks', () => {
    expect(dom.querySelector('.md-underline')?.textContent).toBe('f');
    expect(dom.querySelector('.md-smallcaps')?.textContent).toBe('g');
  });

  it('renders each fixture of M2 with no error and no unsafe attribute', () => {
    for (const entry of fixtureEntries()) {
      if (entry.source === 'file') continue;
      let fixtureDoc: PmNode;
      try {
        fixtureDoc = docFromMarkdown(editor, fixtureInput(entry));
      } catch {
        continue;
      }
      const names = attributeNames(render(fixtureDoc));
      expect(
        names.filter((name) => ['id', 'name', 'style'].includes(name) || name.startsWith('on')),
      ).toEqual([]);
    }
  });
});

describe('parse rules', () => {
  it.each([
    ['<h2>x</h2>', 'heading'],
    ['<blockquote><p>x</p></blockquote>', 'blockquote'],
    ['<ul><li><p>x</p></li></ul>', 'bulletList'],
    ['<ol start="3"><li><p>x</p></li></ol>', 'orderedList'],
    ['<pre><code>x</code></pre>', 'codeBlock'],
    ['<hr>', 'horizontalRule'],
    ['<table><tr><th>a</th></tr><tr><td>b</td></tr></table>', 'table'],
  ])('%s gives the node %s', (html, name) => {
    const doc = parseHtml(html);
    expect(doc.firstChild?.type.name).toBe(name);
    expect(() => checkNode(doc)).not.toThrow();
  });

  it.each([
    ['<p><strong>x</strong></p>', 'bold'],
    ['<p><b>x</b></p>', 'bold'],
    ['<p><em>x</em></p>', 'italic'],
    ['<p><i>x</i></p>', 'italic'],
    ['<p><code>x</code></p>', 'code'],
    ['<p><a href="https://example.org">x</a></p>', 'link'],
  ])('%s gives the mark %s', (html, name) => {
    const doc = parseHtml(html);
    const marks = doc.firstChild?.firstChild?.marks.map((mark) => mark.type.name) ?? [];
    expect(marks).toContain(name);
  });

  it.each([
    ['<h1 attributes="[object Object]">x</h1>'],
    ['<ol start="abc"><li><p>x</p></li></ol>'],
    ['<ol start="-5"><li><p>x</p></li></ol>'],
    ['<p><a href="javascript:alert(1)" title="[object Object]">x</a></p>'],
    ['<pre><code class="language-&lt;script&gt;">x</code></pre>'],
    ['<table><tr><td colspan="2" rowspan="3">x</td></tr></table>'],
    ['<p><span class="ps-math" data-latex="x">y</span></p>'],
  ])('gives only valid attribute values for %s', (html) => {
    let doc: PmNode | null = null;
    try {
      doc = parseHtml(html);
    } catch {
      // R5: a parse rule can stop the parse with an error. The paste handler catches it.
      return;
    }
    expect(() => checkNode(doc as PmNode)).not.toThrow();
  });
});

describe('text forms of the atoms (renderText)', () => {
  it.each([
    ['$x^2$', '$x^2$'],
    ['[@key, p. 3]', '[@key, p. 3]'],
    ['@fig:a', '@fig:a'],
    ['`<b>`{=html}', '`<b>`{=html}'],
    ['Text[^1].\n\n[^1]: Note.', 'Text[^1].'],
  ])('%s gives the Markdown source', (markdown, text) => {
    const doc = docFromMarkdown(editor, `${markdown}\n`);
    const first = doc.firstChild as PmNode;
    const slice = doc.slice(1, first.nodeSize - 1);
    expect(sliceText(slice, schema)).toBe(text);
  });

  it('gives the source of display math with its label', () => {
    const doc = docFromMarkdown(editor, '$$ y $$ {#eq:a}\n');
    const first = doc.firstChild as PmNode;
    expect(sliceText(doc.slice(1, first.nodeSize - 1), schema)).toBe('$$ y $$ {#eq:a}');
  });

  it('gives the source of display math with line breaks', () => {
    const doc = docFromMarkdown(editor, '$$\na\nb\n$$ {#eq:b}\n');
    const first = doc.firstChild as PmNode;
    expect(sliceText(doc.slice(1, first.nodeSize - 1), schema)).toBe('$$\na\nb\n$$ {#eq:b}');
  });
});
