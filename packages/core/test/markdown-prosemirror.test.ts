// Tests of the ProseMirror schema and the mapper (docs/M2-DESIGN.md Section 11).
// The hand-made trees are in normal form (Section 9.1). Thus the map from the tree to ProseMirror and back
// gives the same tree.

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Mark, Node as PmNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import {
  MarkdownTreeError,
  PM_MARK_NAMES,
  PM_NODE_NAMES,
  ProseMirrorMapError,
  RAW_BLOCK_REASONS,
  RAW_INLINE_REASONS,
  createProseMirrorSchema,
  mdastToProseMirror,
  parseMarkdown,
  proseMirrorSchemaSpec,
  proseMirrorToMdast,
  readMarkdownFile,
  semanticTree,
  writeMarkdown,
  type MdBlock,
  type MdCitationItem,
  type MdInline,
  type MdListItem,
  type MdRoot,
  type PmDocJson,
  type PmMarkJson,
  type PmNodeJson,
} from '../src/markdown/index.js';

const schema = createProseMirrorSchema();

// ---------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------

/** Load the JSON with the schema, check it, and compare `toJSON()` with the JSON. */
function load(json: PmDocJson): PmNode {
  const node = PmNode.fromJSON(schema, json);
  node.check();
  expect(node.toJSON()).toEqual(json);
  return node;
}

/** Remove the positions of a tree. */
function withoutPositions<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (key, item: unknown) => (key === 'position' ? undefined : item)),
  ) as T;
}

/** Freeze an object and all objects in it. A change to a frozen object throws in strict mode. */
function deepFreeze<T>(value: T): T {
  const stack: unknown[] = [value];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    if (typeof item !== 'object' || item === null || Object.isFrozen(item)) continue;
    Object.freeze(item);
    stack.push(...Object.values(item));
  }
  return value;
}

/** Collect the node names and the mark names of a JSON document. */
function namesIn(json: PmNodeJson): { nodes: Set<string>; marks: Set<string> } {
  const nodes = new Set<string>();
  const marks = new Set<string>();
  const stack: PmNodeJson[] = [json];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    nodes.add(node.type);
    for (const mark of node.marks ?? []) marks.add(mark.type);
    stack.push(...(node.content ?? []));
  }
  return { nodes, marks };
}

const text = (value: string): MdInline => ({ type: 'text', value });
const em = (...children: MdInline[]): MdInline => ({ type: 'emphasis', children });
const strong = (...children: MdInline[]): MdInline => ({ type: 'strong', children });
const code = (value: string): MdInline => ({ type: 'inlineCode', value });
const link = (url: string, title: string | null, ...children: MdInline[]): MdInline => ({
  type: 'link',
  url,
  title,
  children,
});
const para = (...children: MdInline[]): MdBlock => ({ type: 'paragraph', children });
const item = (...children: MdBlock[]): MdListItem => ({ type: 'listItem', children });
const root = (...children: MdBlock[]): MdRoot => ({ type: 'root', children });

const pmText = (value: string, ...marks: PmMarkJson[]): PmNodeJson =>
  marks.length > 0 ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const pmPara = (...content: PmNodeJson[]): PmNodeJson =>
  content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' };
const doc = (...content: PmNodeJson[]): PmDocJson => ({ type: 'doc', content });

const BOLD: PmMarkJson = { type: 'bold' };
const ITALIC: PmMarkJson = { type: 'italic' };
const CODE: PmMarkJson = { type: 'code' };
const pmLink = (href: string, title: string | null = null): PmMarkJson => ({
  type: 'link',
  attrs: { href, title },
});

const cite = (key: string, fields: Partial<MdCitationItem> = {}): MdCitationItem => ({
  key,
  kind: key.startsWith('fig:') || key.startsWith('tab:') ? 'reference' : 'citation',
  suppressAuthor: false,
  prefix: '',
  suffix: '',
  ...fields,
});

const CELL = { colspan: 1, rowspan: 1, colwidth: null };

// ---------------------------------------------------------------------------------------
// Cases: a tree in normal form and its ProseMirror JSON
// ---------------------------------------------------------------------------------------

interface Case {
  name: string;
  tree: MdRoot;
  json: PmDocJson;
}

const CASES: Case[] = [
  {
    name: 'a tree with no blocks (one empty paragraph)',
    tree: root(),
    json: doc(pmPara()),
  },
  {
    name: 'a paragraph with text',
    tree: root(para(text('Tumours grow.'))),
    json: doc(pmPara(pmText('Tumours grow.'))),
  },
  ...([1, 2, 3, 4, 5, 6] as const).map((depth): Case => ({
    name: `a heading of level ${depth}`,
    tree: root({ type: 'heading', depth, children: [text('Results')] }),
    json: doc({
      type: 'heading',
      attrs: { level: depth, attributes: null },
      content: [pmText('Results')],
    }),
  })),
  {
    name: 'an empty heading',
    tree: root({ type: 'heading', depth: 2, children: [] }),
    json: doc({ type: 'heading', attrs: { level: 2, attributes: null } }),
  },
  {
    name: 'a thematic break',
    tree: root(para(text('a')), { type: 'thematicBreak' }, para(text('b'))),
    json: doc(pmPara(pmText('a')), { type: 'horizontalRule' }, pmPara(pmText('b'))),
  },
  {
    name: 'a block quote',
    tree: root({ type: 'blockquote', children: [para(text('Quote.')), para(text('More.'))] }),
    json: doc({ type: 'blockquote', content: [pmPara(pmText('Quote.')), pmPara(pmText('More.'))] }),
  },
  {
    name: 'an empty block quote (one empty paragraph)',
    tree: root({ type: 'blockquote', children: [] }),
    json: doc({ type: 'blockquote', content: [pmPara()] }),
  },
  {
    name: 'a tight bullet list',
    tree: root({
      type: 'list',
      ordered: false,
      start: null,
      delimiter: null,
      spread: false,
      children: [item(para(text('one'))), item(para(text('two')))],
    }),
    json: doc({
      type: 'bulletList',
      attrs: { tight: true },
      content: [
        { type: 'listItem', content: [pmPara(pmText('one'))] },
        { type: 'listItem', content: [pmPara(pmText('two'))] },
      ],
    }),
  },
  {
    name: 'a loose ordered list with a start number and a parenthesis',
    tree: root({
      type: 'list',
      ordered: true,
      start: 3,
      delimiter: 'paren',
      spread: true,
      children: [item(para(text('one')), para(text('more'))), item(para(text('two')))],
    }),
    json: doc({
      type: 'orderedList',
      attrs: { start: 3, delimiter: 'paren', tight: false },
      content: [
        { type: 'listItem', content: [pmPara(pmText('one')), pmPara(pmText('more'))] },
        { type: 'listItem', content: [pmPara(pmText('two'))] },
      ],
    }),
  },
  {
    name: 'an empty list item (one empty paragraph)',
    tree: root({
      type: 'list',
      ordered: true,
      start: 1,
      delimiter: 'period',
      spread: false,
      children: [item(para(text('one'))), item()],
    }),
    json: doc({
      type: 'orderedList',
      attrs: { start: 1, delimiter: 'period', tight: true },
      content: [
        { type: 'listItem', content: [pmPara(pmText('one'))] },
        { type: 'listItem', content: [pmPara()] },
      ],
    }),
  },
  {
    name: 'a list item that starts with a code block',
    tree: root({
      type: 'list',
      ordered: false,
      start: null,
      delimiter: null,
      spread: false,
      children: [item({ type: 'code', lang: 'r', value: 'x <- 1' }, para(text('after')))],
    }),
    json: doc({
      type: 'bulletList',
      attrs: { tight: true },
      content: [
        {
          type: 'listItem',
          content: [
            pmPara(),
            {
              type: 'codeBlock',
              attrs: { language: 'r' },
              content: [pmText('x <- 1')],
            },
            pmPara(pmText('after')),
          ],
        },
      ],
    }),
  },
  {
    name: 'a nested list',
    tree: root({
      type: 'list',
      ordered: false,
      start: null,
      delimiter: null,
      spread: false,
      children: [
        item(para(text('outer')), {
          type: 'list',
          ordered: true,
          start: 1,
          delimiter: 'period',
          spread: false,
          children: [item(para(text('inner')))],
        }),
      ],
    }),
    json: doc({
      type: 'bulletList',
      attrs: { tight: true },
      content: [
        {
          type: 'listItem',
          content: [
            pmPara(pmText('outer')),
            {
              type: 'orderedList',
              attrs: { start: 1, delimiter: 'period', tight: true },
              content: [{ type: 'listItem', content: [pmPara(pmText('inner'))] }],
            },
          ],
        },
      ],
    }),
  },
  {
    name: 'a code block with a language',
    tree: root({ type: 'code', lang: 'python', value: 'def f():\n    return 1' }),
    json: doc({
      type: 'codeBlock',
      attrs: { language: 'python' },
      content: [pmText('def f():\n    return 1')],
    }),
  },
  {
    name: 'an empty code block with no language',
    tree: root({ type: 'code', lang: null, value: '' }),
    json: doc({ type: 'codeBlock', attrs: { language: null } }),
  },
  {
    name: 'a pipe table',
    tree: root({
      type: 'table',
      align: ['left', null, 'right'],
      columnWidths: null,
      children: [
        {
          type: 'tableRow',
          children: [
            { type: 'tableCell', children: [text('Group')] },
            { type: 'tableCell', children: [strong(text('n'))] },
            { type: 'tableCell', children: [text('Volume')] },
          ],
        },
        {
          type: 'tableRow',
          children: [
            { type: 'tableCell', children: [text('Control')] },
            { type: 'tableCell', children: [] },
            { type: 'tableCell', children: [{ type: 'inlineMath', value: '3.2' }] },
          ],
        },
      ],
    }),
    json: doc({
      type: 'table',
      attrs: { columnWidths: null },
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableHeader',
              attrs: { ...CELL, align: 'left' },
              content: [pmPara(pmText('Group'))],
            },
            {
              type: 'tableHeader',
              attrs: { ...CELL, align: null },
              content: [pmPara(pmText('n', BOLD))],
            },
            {
              type: 'tableHeader',
              attrs: { ...CELL, align: 'right' },
              content: [pmPara(pmText('Volume'))],
            },
          ],
        },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              attrs: { ...CELL, align: 'left' },
              content: [pmPara(pmText('Control'))],
            },
            { type: 'tableCell', attrs: { ...CELL, align: null }, content: [pmPara()] },
            {
              type: 'tableCell',
              attrs: { ...CELL, align: 'right' },
              content: [pmPara({ type: 'inlineMath', attrs: { latex: '3.2' } })],
            },
          ],
        },
      ],
    }),
  },
  {
    name: 'a wide pipe table with column widths',
    tree: root({
      type: 'table',
      align: ['center', null],
      columnWidths: [30, 50],
      children: [
        {
          type: 'tableRow',
          children: [
            { type: 'tableCell', children: [text('a')] },
            { type: 'tableCell', children: [text('b')] },
          ],
        },
      ],
    }),
    json: doc({
      type: 'table',
      attrs: { columnWidths: [30, 50] },
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableHeader',
              attrs: { ...CELL, align: 'center' },
              content: [pmPara(pmText('a'))],
            },
            {
              type: 'tableHeader',
              attrs: { ...CELL, align: null },
              content: [pmPara(pmText('b'))],
            },
          ],
        },
      ],
    }),
  },
  {
    name: 'a footnote reference and its definition',
    tree: root(para(text('Text'), { type: 'footnoteReference', label: '1' }, text('.')), {
      type: 'footnoteDefinition',
      label: '1',
      children: [para(text('The note.'))],
    }),
    json: doc(
      pmPara(pmText('Text'), { type: 'footnoteReference', attrs: { label: '1' } }, pmText('.')),
      { type: 'footnoteDefinition', attrs: { label: '1' }, content: [pmPara(pmText('The note.'))] },
    ),
  },
  {
    name: 'an empty footnote definition',
    tree: root(para({ type: 'footnoteReference', label: '1' }), {
      type: 'footnoteDefinition',
      label: '1',
      children: [],
    }),
    json: doc(pmPara({ type: 'footnoteReference', attrs: { label: '1' } }), {
      type: 'footnoteDefinition',
      attrs: { label: '1' },
    }),
  },
  ...RAW_BLOCK_REASONS.map((reason): Case => ({
    name: `a raw block with the reason ${reason}`,
    tree: root({ type: 'rawBlock', value: `::: {.x}\nraw ${reason}\n:::`, reason }),
    json: doc({ type: 'rawBlock', attrs: { value: `::: {.x}\nraw ${reason}\n:::`, reason } }),
  })),
  ...RAW_INLINE_REASONS.map((reason): Case => ({
    name: `a raw inline with the reason ${reason}`,
    tree: root(
      para(text('a '), { type: 'rawInline', value: `<b>${reason}</b>`, reason }, text(' b')),
    ),
    json: doc(
      pmPara(
        pmText('a '),
        { type: 'rawInline', attrs: { value: `<b>${reason}</b>`, reason } },
        pmText(' b'),
      ),
    ),
  })),
  {
    name: 'emphasis, strong emphasis and inline code',
    tree: root(para(em(text('a')), text(' '), strong(text('b')), text(' '), code('c'))),
    json: doc(
      pmPara(pmText('a', ITALIC), pmText(' '), pmText('b', BOLD), pmText(' '), pmText('c', CODE)),
    ),
  },
  {
    name: 'emphasis directly after strong emphasis',
    tree: root(para(strong(text('Terms.')), em(text('Tumour')))),
    json: doc(pmPara(pmText('Terms.', BOLD), pmText('Tumour', ITALIC))),
  },
  {
    name: 'a link with a title and marks in it',
    tree: root(
      para(
        link(
          'https://example.org',
          'Example',
          text('see '),
          strong(text('this')),
          text(' '),
          code('x'),
        ),
      ),
    ),
    json: doc(
      pmPara(
        pmText('see ', pmLink('https://example.org', 'Example')),
        pmText('this', pmLink('https://example.org', 'Example'), BOLD),
        pmText(' ', pmLink('https://example.org', 'Example')),
        pmText('x', pmLink('https://example.org', 'Example'), CODE),
      ),
    ),
  },
  {
    name: 'two adjacent links',
    tree: root(para(link('a', null, text('one')), link('b', null, text('two')))),
    json: doc(pmPara(pmText('one', pmLink('a')), pmText('two', pmLink('b')))),
  },
  {
    name: 'a hard break',
    tree: root(para(text('line one'), { type: 'break' }, text('line two'))),
    json: doc(pmPara(pmText('line one'), { type: 'hardBreak' }, pmText('line two'))),
  },
  {
    name: 'inline math and display math',
    tree: root(
      para(
        text('Inline '),
        { type: 'inlineMath', value: 'x^2' },
        text(' and display '),
        { type: 'displayMath', value: 'V(t) = V_0 e^{kt}' },
        text('.'),
      ),
    ),
    json: doc(
      pmPara(
        pmText('Inline '),
        { type: 'inlineMath', attrs: { latex: 'x^2' } },
        pmText(' and display '),
        { type: 'displayMath', attrs: { latex: 'V(t) = V_0 e^{kt}', attributes: null } },
        pmText('.'),
      ),
    ),
  },
  {
    name: 'a bracketed citation group',
    tree: root(
      para(text('Growth '), {
        type: 'citationGroup',
        mode: 'bracketed',
        items: [
          cite('smith2020', { prefix: 'see', suffix: ', p. 3' }),
          cite('fig:growth', { suppressAuthor: true }),
        ],
      }),
    ),
    json: doc(
      pmPara(pmText('Growth '), {
        type: 'citation',
        attrs: {
          mode: 'bracketed',
          items: [
            cite('smith2020', { prefix: 'see', suffix: ', p. 3' }),
            cite('fig:growth', { suppressAuthor: true }),
          ],
        },
      }),
    ),
  },
  {
    name: 'a textual citation group with marks',
    tree: root(
      para(
        em({
          type: 'citationGroup',
          mode: 'textual',
          items: [cite('lee2021', { suffix: 'p. 4' })],
        }),
        text(' showed it.'),
      ),
    ),
    json: doc(
      pmPara(
        {
          type: 'citation',
          attrs: { mode: 'textual', items: [cite('lee2021', { suffix: 'p. 4' })] },
          marks: [ITALIC],
        },
        pmText(' showed it.'),
      ),
    ),
  },
];

// ---------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------

describe('ProseMirror schema', () => {
  it('has the node names of Section 11.2 in schema order', () => {
    expect(PM_NODE_NAMES).toEqual([
      'doc',
      'paragraph',
      'heading',
      'blockquote',
      'bulletList',
      'orderedList',
      'listItem',
      'codeBlock',
      'horizontalRule',
      'table',
      'tableRow',
      'tableHeader',
      'tableCell',
      'footnoteDefinition',
      'rawBlock',
      'text',
      'hardBreak',
      'citation',
      'inlineMath',
      'displayMath',
      'footnoteReference',
      'rawInline',
    ]);
    expect(Object.keys(schema.nodes)).toEqual(PM_NODE_NAMES);
  });

  it('has the marks link, bold, code and italic in rank order', () => {
    expect(PM_MARK_NAMES).toEqual(['link', 'bold', 'code', 'italic']);
    const reversed = [...PM_MARK_NAMES]
      .reverse()
      .map((name) => schema.marks[name].create(name === 'link' ? { href: 'u' } : null));
    expect(Mark.setFrom(reversed).map((mark) => mark.type.name)).toEqual(PM_MARK_NAMES);
    expect(schema.marks.link.spec.inclusive).toBe(false);
    expect(schema.marks.code.excludes(schema.marks.bold)).toBe(false);
    expect(schema.marks.code.excludes(schema.marks.code)).toBe(true);
  });

  it('gives the groups, the content and the default attributes of Section 11.2', () => {
    const rows = PM_NODE_NAMES.map((name) => {
      const type = schema.nodes[name];
      const defaults = Object.fromEntries(
        Object.entries(type.spec.attrs ?? {}).map(([key, spec]) => [key, spec.default]),
      );
      return [name, type.spec.group ?? '', type.spec.content ?? '', defaults];
    });
    expect(rows).toEqual([
      ['doc', '', 'block+', {}],
      ['paragraph', 'block', 'inline*', {}],
      ['heading', 'block', 'inline*', { level: 1, attributes: null }],
      ['blockquote', 'block', 'block+', {}],
      ['bulletList', 'block list', 'listItem+', { tight: true }],
      ['orderedList', 'block list', 'listItem+', { start: 1, delimiter: 'period', tight: true }],
      ['listItem', '', 'paragraph block*', {}],
      ['codeBlock', 'block', 'text*', { language: null }],
      ['horizontalRule', 'block', '', {}],
      ['table', 'block', 'tableRow+', { columnWidths: null }],
      ['tableRow', '', '(tableCell | tableHeader)*', {}],
      ['tableHeader', '', 'paragraph', { colspan: 1, rowspan: 1, colwidth: null, align: null }],
      ['tableCell', '', 'paragraph', { colspan: 1, rowspan: 1, colwidth: null, align: null }],
      ['footnoteDefinition', 'block', 'block*', { label: '' }],
      ['rawBlock', 'block', '', { value: '', reason: 'html-block' }],
      ['text', 'inline', '', {}],
      ['hardBreak', 'inline', '', {}],
      ['citation', 'inline', '', { mode: 'bracketed', items: [] }],
      ['inlineMath', 'inline', '', { latex: '' }],
      ['displayMath', 'inline', '', { latex: '', attributes: null }],
      ['footnoteReference', 'inline', '', { label: '' }],
      ['rawInline', 'inline', '', { value: '', reason: 'html-inline' }],
    ]);
  });

  it('gives the other spec fields of Section 11.2', () => {
    const spec = (name: (typeof PM_NODE_NAMES)[number]) => schema.nodes[name].spec;
    expect(spec('codeBlock')).toMatchObject({ code: true, marks: '', defining: true });
    expect(spec('table')).toMatchObject({ tableRole: 'table', isolating: true });
    expect(spec('tableRow')).toMatchObject({ tableRole: 'row' });
    expect(spec('tableHeader')).toMatchObject({ tableRole: 'header_cell', isolating: true });
    expect(spec('tableCell')).toMatchObject({ tableRole: 'cell', isolating: true });
    expect(spec('footnoteDefinition')).toMatchObject({ defining: true, isolating: true });
    expect(spec('hardBreak')).toMatchObject({ inline: true, selectable: false });
    for (const name of ['heading', 'blockquote', 'listItem'] as const) {
      expect(spec(name).defining).toBe(true);
    }
    for (const name of [
      'citation',
      'inlineMath',
      'displayMath',
      'footnoteReference',
      'rawInline',
    ] as const) {
      expect(spec(name)).toMatchObject({ inline: true, atom: true });
    }
    expect(spec('rawBlock').atom).toBe(true);
    expect(schema.nodes.rawBlock.isAtom).toBe(true);
    expect(schema.topNodeType.name).toBe('doc');
  });

  it('uses no DOM: the specs have no toDOM and no parseDOM', () => {
    const specs = [
      ...Object.values(proseMirrorSchemaSpec.nodes),
      ...Object.values(proseMirrorSchemaSpec.marks ?? {}),
    ];
    for (const spec of specs) {
      expect(spec).not.toHaveProperty('toDOM');
      expect(spec).not.toHaveProperty('parseDOM');
    }
  });

  it('makes a new schema at each call', () => {
    const other = createProseMirrorSchema();
    expect(other).not.toBe(schema);
    expect(Object.keys(other.nodes)).toEqual(Object.keys(schema.nodes));
  });

  it('accepts the Tiptap JSON of a link and an ordered list, and ignores the Tiptap-only attributes', () => {
    const json = doc(
      {
        type: 'orderedList',
        attrs: { start: 1, type: null, delimiter: 'period', tight: true },
        content: [{ type: 'listItem', content: [pmPara(pmText('a'))] }],
      },
      pmPara({
        type: 'text',
        text: 'link',
        marks: [
          {
            type: 'link',
            attrs: {
              href: 'https://example.org',
              title: null,
              target: '_blank',
              rel: 'noopener',
              class: null,
            },
          } as unknown as PmMarkJson,
        ],
      }),
    );
    const tree = proseMirrorToMdast(json);
    expect(tree).toEqual(
      root(
        {
          type: 'list',
          ordered: true,
          start: 1,
          delimiter: 'period',
          spread: false,
          children: [item(para(text('a')))],
        },
        para(link('https://example.org', null, text('link'))),
      ),
    );
  });

  describe('attribute checks', () => {
    const invalid: [string, PmDocJson][] = [
      ['a heading of level 7', doc({ type: 'heading', attrs: { level: 7 } })],
      ['a heading level that is not an integer', doc({ type: 'heading', attrs: { level: 1.5 } })],
      [
        'a heading with incorrect M2b attributes',
        doc({ type: 'heading', attrs: { attributes: { id: 3 } } }),
      ],
      [
        'an ordered list with a negative start',
        doc({
          type: 'orderedList',
          attrs: { start: -1 },
          content: [{ type: 'listItem', content: [pmPara()] }],
        }),
      ],
      [
        'an ordered list with an unknown delimiter',
        doc({
          type: 'orderedList',
          attrs: { delimiter: 'dot' },
          content: [{ type: 'listItem', content: [pmPara()] }],
        }),
      ],
      [
        'a list with a tight value that is not true or false',
        doc({
          type: 'bulletList',
          attrs: { tight: 'yes' },
          content: [{ type: 'listItem', content: [pmPara()] }],
        }),
      ],
      ['a code block with a numeric language', doc({ type: 'codeBlock', attrs: { language: 3 } })],
      [
        'a table with a zero column width',
        doc({ type: 'table', attrs: { columnWidths: [0, 1] }, content: [{ type: 'tableRow' }] }),
      ],
      [
        'a table cell with an unknown alignment',
        doc({
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [{ type: 'tableCell', attrs: { align: 'justify' }, content: [pmPara()] }],
            },
          ],
        }),
      ],
      [
        'a raw block with an unknown reason',
        doc({ type: 'rawBlock', attrs: { value: 'x', reason: 'html-inline' } }),
      ],
      [
        'a raw inline with an unknown reason',
        doc(pmPara({ type: 'rawInline', attrs: { value: 'x', reason: 'html-block' } })),
      ],
      [
        'a raw block with a value that is not a string',
        doc({ type: 'rawBlock', attrs: { value: null, reason: 'html-block' } }),
      ],
      [
        'a citation with an unknown mode',
        doc(pmPara({ type: 'citation', attrs: { mode: 'inline', items: [cite('a')] } })),
      ],
      [
        'a citation item with no key',
        doc(
          pmPara({
            type: 'citation',
            attrs: { mode: 'bracketed', items: [{ ...cite('a'), key: undefined }] },
          }),
        ),
      ],
      [
        'a citation item with an unknown kind',
        doc(
          pmPara({
            type: 'citation',
            attrs: { mode: 'bracketed', items: [{ ...cite('a'), kind: 'note' }] },
          }),
        ),
      ],
      [
        'math with a LaTeX value that is not a string',
        doc(pmPara({ type: 'inlineMath', attrs: { latex: 3 } })),
      ],
      [
        'a footnote reference with a numeric label',
        doc(pmPara({ type: 'footnoteReference', attrs: { label: 1 } })),
      ],
      [
        'a link with no href',
        doc(
          pmPara({
            type: 'text',
            text: 'a',
            marks: [{ type: 'link', attrs: { title: null } } as unknown as PmMarkJson],
          }),
        ),
      ],
      [
        'a link with a numeric title',
        doc(
          pmPara(
            pmText('a', { type: 'link', attrs: { href: 'u', title: 3 as unknown as string } }),
          ),
        ),
      ],
    ];
    for (const [name, json] of invalid) {
      it(`refuses ${name}`, () => {
        expect(() => PmNode.fromJSON(schema, json).check()).toThrow(RangeError);
        expect(() => proseMirrorToMdast(json)).toThrow(ProseMirrorMapError);
      });
    }
  });
});

describe('mapper cases in the two directions', () => {
  for (const { name, tree, json } of CASES) {
    describe(name, () => {
      it('maps the tree to the ProseMirror JSON', () => {
        expect(mdastToProseMirror(tree)).toEqual(json);
      });

      it('maps the ProseMirror JSON to the tree', () => {
        expect(proseMirrorToMdast(json)).toEqual(tree);
      });

      it('gives JSON that loads with the schema and agrees with toJSON()', () => {
        load(mdastToProseMirror(tree));
      });
    });
  }

  it('has a case for each node type and each mark of the schema', () => {
    const nodes = new Set<string>();
    const marks = new Set<string>();
    for (const { json } of CASES) {
      const names = namesIn(json);
      names.nodes.forEach((name) => nodes.add(name));
      names.marks.forEach((name) => marks.add(name));
    }
    expect([...nodes].sort()).toEqual([...PM_NODE_NAMES].sort());
    expect([...marks].sort()).toEqual([...PM_MARK_NAMES].sort());
  });
});

describe('a document with every node type', () => {
  const tree: MdRoot = root(
    { type: 'heading', depth: 1, children: [text('Results')] },
    para(
      text('Text with '),
      em(text('emphasis')),
      text(', '),
      strong(text('strong')),
      text(', '),
      code('code'),
      text(', a '),
      link('https://example.org', 'Title', text('link')),
      text(', '),
      { type: 'citationGroup', mode: 'bracketed', items: [cite('smith2020'), cite('fig:growth')] },
      text(', '),
      { type: 'inlineMath', value: 'x' },
      text(', '),
      { type: 'displayMath', value: 'y' },
      text(', '),
      { type: 'rawInline', value: '<b>', reason: 'html-inline' },
      text('a note'),
      { type: 'footnoteReference', label: '1' },
      { type: 'break' },
      text('and a new line.'),
    ),
    { type: 'thematicBreak' },
    { type: 'blockquote', children: [para(text('Quote.'))] },
    {
      type: 'list',
      ordered: false,
      start: null,
      delimiter: null,
      spread: false,
      children: [item(para(text('bullet')))],
    },
    {
      type: 'list',
      ordered: true,
      start: 2,
      delimiter: 'period',
      spread: false,
      children: [item(para(text('number')))],
    },
    { type: 'code', lang: 'js', value: 'let x = 1;' },
    {
      type: 'table',
      align: [null, 'right'],
      columnWidths: null,
      children: [
        {
          type: 'tableRow',
          children: [
            { type: 'tableCell', children: [text('a')] },
            { type: 'tableCell', children: [text('b')] },
          ],
        },
        {
          type: 'tableRow',
          children: [
            { type: 'tableCell', children: [text('1')] },
            { type: 'tableCell', children: [text('2')] },
          ],
        },
      ],
    },
    { type: 'rawBlock', value: '::: {.panel}\nText.\n:::', reason: 'fenced-div' },
    { type: 'footnoteDefinition', label: '1', children: [para(text('The note.'))] },
  );

  it('maps the tree to JSON with each node name and each mark name', () => {
    const names = namesIn(mdastToProseMirror(tree));
    expect([...names.nodes].sort()).toEqual([...PM_NODE_NAMES].sort());
    expect([...names.marks].sort()).toEqual([...PM_MARK_NAMES].sort());
  });

  it('gives JSON that loads with the schema', () => {
    load(mdastToProseMirror(tree));
  });

  it('maps the JSON back to the same tree', () => {
    expect(proseMirrorToMdast(mdastToProseMirror(tree))).toEqual(tree);
  });

  it('gives the same semantic tree after the map to ProseMirror and back', () => {
    expect(semanticTree(proseMirrorToMdast(mdastToProseMirror(tree)))).toEqual(semanticTree(tree));
  });

  it('does not change the input tree and the JSON shares no object with it', () => {
    const frozen = deepFreeze(structuredClone(tree));
    const json = mdastToProseMirror(frozen);
    expect(frozen).toEqual(tree);
    const back = proseMirrorToMdast(deepFreeze(json));
    expect(back).toEqual(tree);
    const paragraph = json.content[1]?.content ?? [];
    const citation = paragraph.find((node) => node.type === 'citation');
    expect((citation?.attrs?.items as MdCitationItem[])[0]).not.toBe(
      ((tree.children[1] as { children: MdInline[] }).children[9] as { items: MdCitationItem[] })
        .items[0],
    );
  });
});

describe('marks', () => {
  const ALL = [pmLink('u'), BOLD, CODE, ITALIC];

  it('writes the marks of a node in the order link, bold, code, italic', () => {
    const variants: MdInline[] = [
      link('u', null, strong(em(code('x')))),
      em(strong(link('u', null, code('x')))),
      strong(link('u', null, em(code('x')))),
    ];
    for (const variant of variants) {
      expect(mdastToProseMirror(root(para(variant)))).toEqual(doc(pmPara(pmText('x', ...ALL))));
    }
  });

  it('gives one nesting for strong emphasis in emphasis and emphasis in strong emphasis', () => {
    const a = mdastToProseMirror(root(para(strong(em(text('a'))))));
    const b = mdastToProseMirror(root(para(em(strong(text('a'))))));
    expect(a).toEqual(b);
    expect(a).toEqual(doc(pmPara(pmText('a', BOLD, ITALIC))));
    expect(proseMirrorToMdast(a)).toEqual(proseMirrorToMdast(b));
  });

  it('reads marks in any order and gives the same tree', () => {
    const sorted = doc(pmPara(pmText('x', ...ALL)));
    const reversed = doc(pmPara(pmText('x', ...[...ALL].reverse())));
    expect(proseMirrorToMdast(reversed)).toEqual(proseMirrorToMdast(sorted));
    expect(mdastToProseMirror(proseMirrorToMdast(reversed))).toEqual(sorted);
  });

  it('joins adjacent text nodes with the same marks', () => {
    const json = mdastToProseMirror(root(para(strong(text('a')), strong(text('b')), text('c'))));
    expect(json).toEqual(doc(pmPara(pmText('ab', BOLD), pmText('c'))));
  });

  it('keeps a strong span over an atom as one strong node', () => {
    const json = doc(
      pmPara(
        pmText('a', BOLD),
        { type: 'inlineMath', attrs: { latex: 'x' }, marks: [BOLD] },
        pmText('b', BOLD),
      ),
    );
    expect(proseMirrorToMdast(json)).toEqual(
      root(para(strong(text('a'), { type: 'inlineMath', value: 'x' }, text('b')))),
    );
  });

  it('removes the code mark from an atom, because only text can be inline code', () => {
    const json = doc(pmPara({ type: 'inlineMath', attrs: { latex: 'x' }, marks: [CODE] }));
    expect(proseMirrorToMdast(json)).toEqual(root(para({ type: 'inlineMath', value: 'x' })));
  });

  it('maps a link over two runs with different marks to one link node', () => {
    const json = doc(pmPara(pmText('a', pmLink('u', 'T')), pmText('b', pmLink('u', 'T'), ITALIC)));
    expect(proseMirrorToMdast(json)).toEqual(root(para(link('u', 'T', text('a'), em(text('b'))))));
  });
});

describe('ProseMirror JSON to the tree', () => {
  it('removes empty paragraphs', () => {
    const json = doc(
      pmPara(),
      pmPara(pmText('a')),
      { type: 'blockquote', content: [pmPara(), pmPara(pmText('b')), pmPara()] },
      { type: 'footnoteDefinition', attrs: { label: '1' }, content: [pmPara()] },
      pmPara(),
    );
    expect(proseMirrorToMdast(json)).toEqual(
      root(
        para(text('a')),
        { type: 'blockquote', children: [para(text('b'))] },
        {
          type: 'footnoteDefinition',
          label: '1',
          children: [],
        },
      ),
    );
  });

  it('gives a tree with no blocks for a doc with one empty paragraph', () => {
    expect(proseMirrorToMdast(doc(pmPara()))).toEqual(root());
  });

  it('maps a code block with an empty language to a code block with no language', () => {
    const json = doc({ type: 'codeBlock', attrs: { language: '' }, content: [pmText('x')] });
    expect(proseMirrorToMdast(json)).toEqual(root({ type: 'code', lang: null, value: 'x' }));
  });

  it('keeps the M2b attributes of a heading and of display math', () => {
    const attributes = {
      id: 'eq:model',
      classes: ['a'],
      keyValues: [['k', 'v']] as [string, string][],
    };
    const json = doc(
      { type: 'heading', attrs: { level: 2, attributes }, content: [pmText('Model')] },
      pmPara({ type: 'displayMath', attrs: { latex: 'x', attributes } }),
    );
    load(json);
    expect(proseMirrorToMdast(json)).toEqual(
      root(
        { type: 'heading', depth: 2, children: [text('Model')], attributes },
        para({ type: 'displayMath', value: 'x', attributes }),
      ),
    );
  });

  it('takes the alignment of each column from the first row', () => {
    const json = doc({
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', attrs: { align: 'center' }, content: [pmPara(pmText('a'))] },
            { type: 'tableHeader', attrs: { align: null }, content: [pmPara(pmText('b'))] },
          ],
        },
        {
          type: 'tableRow',
          content: [
            { type: 'tableHeader', attrs: { align: 'left' }, content: [pmPara(pmText('1'))] },
            { type: 'tableCell', attrs: { align: 'right' }, content: [pmPara(pmText('2'))] },
          ],
        },
      ],
    });
    const tree = proseMirrorToMdast(json);
    expect(tree.children[0]).toMatchObject({
      type: 'table',
      align: ['center', null],
      columnWidths: null,
    });
  });

  it('reads a document with deep nesting', () => {
    let inner: PmNodeJson = pmPara(pmText('deep'));
    for (let i = 0; i < 500; i += 1) inner = { type: 'blockquote', content: [inner] };
    let expected: MdBlock = para(text('deep'));
    for (let i = 0; i < 500; i += 1) expected = { type: 'blockquote', children: [expected] };
    expect(proseMirrorToMdast(doc(inner))).toEqual(root(expected));
  });

  describe('JSON that does not agree with the schema', () => {
    const cases: [string, unknown, number[]][] = [
      ['a top node that is not a doc', pmPara(pmText('a')), []],
      ['a value that is not an object', 'doc', []],
      ['a doc with no blocks', { type: 'doc', content: [] }, []],
      ['an unknown node type', doc(pmPara({ type: 'mention' } as unknown as PmNodeJson)), [0, 0]],
      [
        'an unknown mark type',
        doc(pmPara(pmText('a', { type: 'underline' } as unknown as PmMarkJson))),
        [0, 0],
      ],
      ['an empty text node', doc(pmPara(pmText(''))), [0, 0]],
      [
        'a list item that does not start with a paragraph',
        doc({
          type: 'bulletList',
          content: [{ type: 'listItem', content: [{ type: 'codeBlock', content: [pmText('x')] }] }],
        }),
        [0, 0],
      ],
      ['marks in a code block', doc({ type: 'codeBlock', content: [pmText('x', BOLD)] }), [0]],
      ['a block in a paragraph', doc(pmPara({ type: 'horizontalRule' })), [0]],
      [
        'two link marks on one text node',
        doc(pmPara(pmText('a', pmLink('u'), pmLink('v')))),
        [0, 0],
      ],
      [
        'a table cell with two paragraphs',
        doc({
          type: 'table',
          content: [
            { type: 'tableRow', content: [{ type: 'tableCell', content: [pmPara(), pmPara()] }] },
          ],
        }),
        [0, 0, 0],
      ],
      [
        'a table cell with a column span',
        doc({
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableHeader', content: [pmPara()] },
                { type: 'tableHeader', attrs: { colspan: 2 }, content: [pmPara()] },
              ],
            },
          ],
        }),
        [0, 0, 1],
      ],
    ];
    for (const [name, json, path] of cases) {
      it(`throws ProseMirrorMapError with the path for ${name}`, () => {
        let error: unknown;
        try {
          proseMirrorToMdast(json as PmDocJson);
        } catch (caught) {
          error = caught;
        }
        expect(error).toBeInstanceOf(ProseMirrorMapError);
        expect((error as ProseMirrorMapError).path).toEqual(path);
      });
    }
  });
});

describe('tree to ProseMirror JSON', () => {
  it('gives the problem table-shape for a table with no columns', () => {
    const tree = root(para(text('a')), {
      type: 'table',
      align: [],
      columnWidths: null,
      children: [],
    });
    let error: unknown;
    try {
      mdastToProseMirror(tree);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(MarkdownTreeError);
    expect((error as MarkdownTreeError).problems).toEqual([{ code: 'table-shape', path: [1] }]);
  });

  it('maps a document with deep nesting', () => {
    let inner: MdBlock = para(text('deep'));
    for (let i = 0; i < 500; i += 1) inner = { type: 'blockquote', children: [inner] };
    const json = mdastToProseMirror(root(inner));
    load(json);
    let depth = 0;
    for (
      let node: PmNodeJson | undefined = json.content[0];
      node?.type === 'blockquote';
      node = node.content?.[0]
    ) {
      depth += 1;
    }
    expect(depth).toBe(500);
  });
});

// ---------------------------------------------------------------------------------------
// The editor path with the parser: Markdown -> tree -> ProseMirror JSON -> tree -> Markdown
// ---------------------------------------------------------------------------------------

const MARKDOWN_INPUTS: string[] = [
  '',
  'Text with *emphasis*, **strong**, `code` and a [link](https://example.org "Title").\n',
  '***both*** and **_both_** and *a **b** c*\n',
  'Tumours grow [@smith2020; see @lee2021, p. 3].\n',
  '@smith2020 [p. 4] showed this, and Figure [-@fig:growth] shows it.\n',
  'Inline $x^2$ and display $$ y = mx + b $$ math.\n',
  'Note[^1] and a second note[^n].\n\n[^1]: The note text.\n\n[^n]: More text.\n\n    With a second paragraph.\n',
  '| Group | n |\n|:------|--:|\n| a     | 1 |\n| **b** | $2$ |\n',
  '> Quote\n>\n> - item one\n> - item two\n',
  '1. one\n2. two\n\n   more text\n\n3) three\n',
  '- a\n\n  ```js\n  let x = 1;\n  ```\n\n- \n- c\n',
  '```\ncode\n\n  indented\n```\n',
  'a\n\n***\n\nb\n',
  '<div>\nraw block\n</div>\n',
  'Text <b>raw</b> text and \\cite{x}.\n',
  '::: {.panel}\nText in a div.\n:::\n',
  '# Heading {#sec:x}\n\n## Second\n',
  'line one\\\nline two\n',
  '[link **bold `code`**](https://example.org)\n',
  'A [reference link][ref].\n\n[ref]: https://example.org\n',
  'H~2~O and x^2^ and ~~old~~.\n',
  '![image](a.png)\n',
];

function projectMarkdownFiles(): string[] {
  const dir = fileURLToPath(new URL('../../../fixtures/projects/minimal/', import.meta.url));
  const files: string[] = [];
  const stack = [dir];
  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) stack.push(path);
      else if (entry.name.endsWith('.md')) files.push(path);
    }
  }
  return files.sort();
}

describe('the editor path with the parser', () => {
  const check = (body: string) => {
    const tree = parseMarkdown(body);
    const json = mdastToProseMirror(tree);
    load(json);
    const back = proseMirrorToMdast(json);
    expect(semanticTree(back)).toEqual(semanticTree(tree));
    expect(writeMarkdown(back)).toBe(writeMarkdown(tree));
    expect(mdastToProseMirror(back)).toEqual(json);
    expect(withoutPositions(back)).toEqual(back);
  };

  MARKDOWN_INPUTS.forEach((body, index) => {
    it(`keeps the meaning of Markdown input ${index + 1}`, () => check(body));
  });

  for (const file of projectMarkdownFiles()) {
    const name = relative(fileURLToPath(new URL('../../../', import.meta.url)), file);
    it(`keeps the meaning of the project file ${name}`, () => {
      check(readMarkdownFile(readFileSync(file, 'utf8')).body);
    });
  }
});
