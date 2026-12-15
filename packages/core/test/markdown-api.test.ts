// Tests of the public API of the Markdown mapper (docs/M2-DESIGN.md Section 6.2).
// The tests import the package index, as the CLI and the desktop application do.

import { describe, expect, it } from 'vitest';
import * as core from '../src/index.js';

/** The functions of Section 6.2 (and of docs/M2B-DESIGN.md Section 9.1) that the package index exports. */
const PUBLIC_FUNCTIONS = [
  'normalizeMarkdownText',
  'parseMarkdown',
  'writeMarkdown',
  'checkMarkdownTree',
  'normalizeMarkdownTree',
  'semanticTree',
  'readMarkdownFile',
  'writeMarkdownFile',
  'isCanonicalMarkdown',
  'listCitations',
  'listRawNodes',
  'listLabels',
  'mdastToProseMirror',
  'proseMirrorToMdast',
  'createProseMirrorSchema',
] as const;

/** Functions that only the mapper uses (Section 6.2), and the stub helper of the design step. */
const INTERNAL_NAMES = ['inlineToRuns', 'runsToInline', 'notBuilt', 'NOT_BUILT'] as const;

const RESULT_FILE = [
  '---',
  'id: growth',
  'title: Tumour growth needs X',
  '---',
  '',
  'Loss of X slowed tumour growth [@fig:growth.volume; @smith2020, p. 3].',
  '',
  '::: {.panel ref="volume"}',
  'Tumour volume over 21 days.',
  ':::',
  '',
].join('\n');

describe('public API of the Markdown mapper', () => {
  for (const name of PUBLIC_FUNCTIONS) {
    it(`the package index exports the function ${name}`, () => {
      expect(typeof (core as Record<string, unknown>)[name]).toBe('function');
    });
  }

  for (const name of INTERNAL_NAMES) {
    it(`the package index does not export ${name}`, () => {
      expect(name in core).toBe(false);
    });
  }

  it('the package index exports the error classes, the reason lists and the schema names', () => {
    expect(new core.MarkdownTreeError([])).toBeInstanceOf(Error);
    expect(new core.ProseMirrorMapError('x', [0]).path).toEqual([0]);
    expect(core.RAW_BLOCK_REASONS).toContain('fenced-div');
    expect(core.RAW_INLINE_REASONS).toContain('bracketed-span');
    expect(core.PM_NODE_NAMES).toContain('citation');
    // M2b keeps each raw reason (decision LD6) and adds the nodes and the mark of M2B-DESIGN 11.1.
    for (const reason of ['bracketed-span', 'heading-attributes', 'math-attributes'] as const) {
      expect(core.RAW_INLINE_REASONS).toContain(reason);
    }
    for (const name of ['div', 'spanAnchor', 'commentStart', 'commentEnd'] as const) {
      expect(core.PM_NODE_NAMES).toContain(name);
    }
    expect(core.PM_MARK_NAMES).toEqual(['link', 'bold', 'code', 'italic', 'span']);
  });

  it('reads and writes a result file with no change, through the editor path too', () => {
    const file = core.readMarkdownFile(RESULT_FILE);
    expect(file.frontMatter).not.toBeNull();
    expect(core.writeMarkdownFile(file)).toBe(RESULT_FILE);
    const tree = core.proseMirrorToMdast(core.mdastToProseMirror(file.tree));
    expect(core.writeMarkdownFile({ frontMatter: file.frontMatter, tree })).toBe(RESULT_FILE);
  });

  it('reads the fenced div of a legend as a div with its attributes (M2b rules D1 and LB4)', () => {
    const file = core.readMarkdownFile(RESULT_FILE);
    expect(core.listRawNodes(file.tree)).toEqual([]);
    const div = file.tree.children[1];
    expect(div?.type === 'div' ? div.attributes : null).toEqual({
      id: null,
      classes: ['panel'],
      keyValues: [['ref', 'volume']],
    });
    expect(core.listLabels(file.tree).map(({ label, source }) => ({ label, source }))).toEqual([
      { label: 'volume', source: 'panel' },
    ]);
  });

  it('lists the citation items in source order with the kind of each key', () => {
    const file = core.readMarkdownFile(RESULT_FILE);
    expect(core.listCitations(file.tree).map(({ key, kind }) => ({ key, kind }))).toEqual([
      { key: 'fig:growth.volume', kind: 'reference' },
      { key: 'smith2020', kind: 'citation' },
    ]);
  });
});

/**
 * Each pair of texts has a change of one value. The check of the writer (Section 10.5) compares
 * semantic trees. Thus the semantic tree must change for each value that Pandoc reads.
 */
const SEMANTIC_PAIRS: readonly (readonly [string, string, string])[] = [
  ['the URL of a link', '[a](http://a.example/x)', '[a](http://a.example/y)'],
  ['the title of a link', '[a](u "x")', '[a](u "y")'],
  ['the language of a code block', '```py\nx\n```', '```js\nx\n```'],
  ['the text of a code block', '```\nx\n```', '```\ny\n```'],
  ['the start number of a list', '3. a', '4. a'],
  ['the TeX of inline math', '$x$', '$y$'],
  ['the TeX of display math', '$$x$$', '$$y$$'],
  ['the alignment of a table column', '| a |\n|:--|\n| 1 |', '| a |\n|--:|\n| 1 |'],
  ['the prefix of a citation', '[see @a]', '[look @a]'],
  ['the suffix of a citation', '[@a, p. 1]', '[@a, p. 2]'],
  ['the value of a raw inline node', 'a <b x="1"> b', 'a <b x="2"> b'],
  ['the value of a raw block', '<div class="a">\n\nx\n\n</div>', '<div class="b">\n\nx\n\n</div>'],
];

describe('the semantic tree (Section 6.2)', () => {
  for (const [name, first, second] of SEMANTIC_PAIRS) {
    it(`changes when ${name} changes`, () => {
      const a = core.semanticTree(core.parseMarkdown(first));
      const b = core.semanticTree(core.parseMarkdown(second));
      expect(a).not.toEqual(b);
    });
  }
});
