// Unit tests of the parser pipeline, the input text, the post-pass and the list functions
// (docs/M2-DESIGN.md Sections 6.2, 6.4, 6.5, 7.1, 7.2 and 7.11).
//
// Each post-pass case has the short tree text of the parser result (helpers/tree-text.ts) and the
// Pandoc JSON blocks of the input. The pinned Pandoc 3.14 gave the JSON, with the reader format of
// the oracle (docs/M2B-DESIGN.md Section 12.2): "--sandbox -f
// markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references". The test does not run Pandoc. A case with "difference: true" must not agree with
// Pandoc: Section 7.2 gives the reason.

import { describe, expect, it } from 'vitest';
import {
  isCanonicalMarkdown,
  listCitations,
  listRawNodes,
  normalizeMarkdownText,
  normalizeMarkdownTree,
  parseMarkdown,
  readMarkdownFile,
} from '../src/markdown/index.js';
import type { MdRoot } from '../src/markdown/types.js';
import { affixParser } from './helpers/markdown-fixtures.js';
import {
  matchBlocks,
  normalizePandoc,
  normalizeTreeForOracle,
  type PandocDocument,
} from './helpers/markdown-oracle.js';
import { treeText } from './helpers/tree-text.js';

interface ParseCase {
  /** The rule ID of Section 7. */
  rule: string;
  title: string;
  input: string;
  /** The short tree text of the parser result. */
  tree: string;
  /** The Pandoc JSON blocks of the input. */
  pandoc: string | null;
  /** True for a difference: the tree must not agree with Pandoc. */
  difference?: boolean;
}

const parseAffix = affixParser(parseMarkdown);

function agreesWithPandoc(tree: MdRoot, pandoc: string): boolean {
  const blocks = JSON.parse(pandoc) as PandocDocument['blocks'];
  const expected = normalizePandoc({ meta: {}, blocks }).blocks;
  return matchBlocks(normalizeTreeForOracle(normalizeMarkdownTree(tree), parseAffix), expected);
}

/** Remove the positions of a value (a copy). */
function withoutPositions(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (key, field: unknown) => (key === 'position' ? undefined : field)),
  );
}

const CASES: ParseCase[] = [
  {
    rule: 'P1',
    title: 'an HTML block becomes a raw block',
    input: '<div>\na\n</div>\n',
    tree: 'raw:html-block"<div>\\na\\n</div>"',
    pandoc:
      '[{"t":"RawBlock","c":["html","<div>"]},{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"RawBlock","c":["html","</div>"]}]',
  },
  {
    rule: 'P1',
    title: 'inline HTML becomes a raw inline',
    input: 'a <span>b</span> c\n',
    tree: 'p("a " raw:html-inline"<span>" "b" raw:html-inline"</span>" " c")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"RawInline","c":["html","<span>"]},{"t":"Str","c":"b"},{"t":"RawInline","c":["html","</span>"]},{"t":"Space"},{"t":"Str","c":"c"}]}]',
  },
  {
    rule: 'P1',
    title: 'an autolink with a scheme that Pandoc does not know becomes a raw inline',
    input: 'See <foo:bar> here.\n',
    tree: 'p("See " raw:html-inline"<foo:bar>" " here.")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"See"},{"t":"Space"},{"t":"RawInline","c":["html","<foo:bar>"]},{"t":"Space"},{"t":"Str","c":"here."}]}]',
  },
  {
    rule: 'P1',
    title: 'an autolink with a Pandoc scheme stays a link',
    input: 'See <https://example.org> and <doi:10.1/x>.\n',
    tree: 'p("See " link<"https://example.org">("https://example.org") " and " link<"doi:10.1/x">("doi:10.1/x") ".")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"See"},{"t":"Space"},{"t":"Link","c":[["",["uri"],[]],[{"t":"Str","c":"https://example.org"}],["https://example.org",""]]},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Link","c":[["",["uri"],[]],[{"t":"Str","c":"doi:10.1/x"}],["doi:10.1/x",""]]},{"t":"Str","c":"."}]}]',
  },
  {
    rule: 'P2',
    title: 'a reference definition becomes a raw block',
    input: '[a]: /url\n',
    tree: 'raw:reference-definition"[a]: /url"',
    pandoc: '[]',
  },
  {
    rule: 'P2',
    title: 'a reference link becomes a raw inline',
    input: '[a][b] and [b]\n\n[b]: /url\n',
    tree: 'p(raw:reference-link"[a][b]" " and " raw:reference-link"[b]") raw:reference-definition"[b]: /url"',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"a"}],["/url",""]]},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"b"}],["/url",""]]}]}]',
  },
  {
    rule: 'P2',
    title: 'an image becomes a raw inline',
    input: 'a ![x](y.png) b\n',
    tree: 'p("a " raw:image"![x](y.png)" " b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Image","c":[["",[],[]],[{"t":"Str","c":"x"}],["y.png",""]]},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'P3',
    title: 'a footnote reference with a definition is a reference',
    input: 'a[^1]\n\n[^1]: b\n',
    tree: 'p("a" fnref[1]) fn[1](p("b"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"b"}]}]}]}]',
  },
  {
    rule: 'P3',
    title: 'a footnote reference with no definition is text',
    input: 'a[^1] b\n',
    tree: 'p("a[^1] b")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a[^1]"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'P4',
    title: 'two bullet lists with different markers join',
    input: '- a\n+ b\n',
    tree: 'ul(li(p("a")) li(p("b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}],[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'P4',
    title: 'two bullet lists with a blank line join into a loose list',
    input: '- a\n\n* b\n',
    tree: 'ul*(li(p("a")) li(p("b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]}],[{"t":"Para","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'P4',
    title: 'two ordered lists with the same delimiter join',
    input: '1. a\n\n1. b\n',
    tree: 'ol1.*(li(p("a")) li(p("b")))',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Para","c":[{"t":"Str","c":"a"}]}],[{"t":"Para","c":[{"t":"Str","c":"b"}]}]]]}]',
  },
  {
    rule: 'P4',
    title: 'two ordered lists with different delimiters stay',
    input: '1. a\n2) b\n',
    tree: 'ol1.(li(p("a"))) ol2)(li(p("b")))',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]},{"t":"OrderedList","c":[[2,{"t":"Decimal"},{"t":"OneParen"}],[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]}]',
  },
  {
    rule: 'P5',
    title: 'a nested ordered list that does not start at 1 becomes text',
    input: '1. a\n\n   2. b\n',
    tree: 'ol1.*(li(p("a") p("2. b")))',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"2."},{"t":"Space"},{"t":"Str","c":"b"}]}]]]}]',
  },
  {
    rule: 'P5',
    title: 'a nested ordered list that starts at 1 stays',
    input: '- a\n  1. b\n',
    tree: 'ul(li(p("a") ol1.(li(p("b")))))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]}]]}]',
  },
  {
    rule: 'P6',
    title: 'a setext heading with a line end becomes a paragraph',
    input: 'a\nb\n---\n',
    tree: 'p("a\\nb\\n---")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"b"},{"t":"SoftBreak"},{"t":"Str","c":"---"}]}]',
  },
  {
    rule: 'P6',
    title: 'a setext heading with one line stays',
    input: 'a\n===\n',
    tree: 'h1("a")',
    pandoc: '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: 'P7',
    title: 'a task marker becomes a raw inline',
    input: '- [ ] a\n- [x] b\n',
    tree: 'ul(li(p(raw:task-marker"[ ]" " a")) li(p(raw:task-marker"[x]" " b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"☐"},{"t":"Space"},{"t":"Str","c":"a"}]}],[{"t":"Plain","c":[{"t":"Str","c":"☒"},{"t":"Space"},{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'P8',
    title: 'a blank line between two items makes the list loose',
    input: '- a\n\n- b\n',
    tree: 'ul*(li(p("a")) li(p("b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]}],[{"t":"Para","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'P8',
    title: 'a blank line at the end of a list in a block quote does not make it loose',
    input: '> - a\n> - b\n>\n',
    tree: 'quote(ul(li(p("a")) li(p("b"))))',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}],[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]}]}]',
  },
  {
    rule: 'P8',
    title: 'a blank line between two blocks of an item makes the list loose',
    input: '- a\n\n  b\n- c\n',
    tree: 'ul*(li(p("a") p("b")) li(p("c")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"b"}]}],[{"t":"Para","c":[{"t":"Str","c":"c"}]}]]}]',
  },
  {
    rule: 'P9',
    title: 'adjacent text nodes join',
    input: 'a&amp;b\\*c\n',
    tree: 'p("a&b*c")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a&b*c"}]}]',
  },
  {
    rule: 'P11',
    title: 'a textual citation directly after emphasis is text',
    input: '*a*@b and **c**@d\n',
    tree: 'p(em("a") "@b and " strong("c") "@d")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Emph","c":[{"t":"Str","c":"a"}]},{"t":"Str","c":"@b"},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Strong","c":[{"t":"Str","c":"c"}]},{"t":"Str","c":"@d"}]}]',
  },
  {
    rule: 'P12',
    title: 'a paragraph with a Pandoc block tag becomes a raw block',
    input: 'a <div>x</div> b\n',
    tree: 'raw:html-block"a <div>x</div> b"',
    pandoc:
      '[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"RawBlock","c":["html","<div>"]},{"t":"Plain","c":[{"t":"Str","c":"x"}]},{"t":"RawBlock","c":["html","</div>"]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'P12',
    title: 'a paragraph with a TeX environment becomes a raw block',
    input: 'a \\begin{figure}x\\end{figure} b\n',
    tree: 'raw:tex-block"a \\\\begin{figure}x\\\\end{figure} b"',
    pandoc:
      '[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"RawBlock","c":["tex","\\\\begin{figure}x\\\\end{figure}"]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]',
  },
  {
    rule: '7.2',
    title: 'a byte order mark at the start goes',
    input: '\ufeffa\n',
    tree: 'p("a")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"}]}]',
  },
  {
    rule: '7.2',
    title: 'CRLF becomes LF',
    input: 'a\r\nb\r\n',
    tree: 'p("a\\nb")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: '7.2',
    title: 'a CR that is not before LF becomes LF (Pandoc removes it)',
    input: 'a\rb\n',
    tree: 'p("a\\nb")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"ab"}]}]',
    difference: true,
  },
  {
    rule: '7.2',
    title: 'U+0000 becomes U+FFFD (Pandoc keeps it)',
    input: 'a\u0000b\n',
    tree: 'p("a\ufffdb")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a\\u0000b"}]}]',
    difference: true,
  },
  {
    rule: '7.2',
    title: 'a tab stays in the text',
    input: 'a\tb\n',
    tree: 'p("a\\tb")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
];

describe('post-pass and input text (Sections 7.2 and 7.11)', () => {
  for (const item of CASES) {
    it(`${item.rule}: ${item.title}`, () => {
      const tree = parseMarkdown(item.input);
      expect(treeText(tree)).toBe(item.tree);
      if (item.pandoc !== null)
        expect(agreesWithPandoc(tree, item.pandoc)).toBe(item.difference !== true);
    });
  }
});

describe('pipeline and input text (Sections 6.2, 7.1 and 7.2)', () => {
  it('7.2: normalizeMarkdownText reports the byte order mark and the CR characters', () => {
    expect(normalizeMarkdownText('\ufeffa\r\nb\rc')).toEqual({
      text: 'a\nb\nc',
      hadByteOrderMark: true,
      hadCarriageReturns: true,
    });
    expect(normalizeMarkdownText('a\nb')).toEqual({
      text: 'a\nb',
      hadByteOrderMark: false,
      hadCarriageReturns: false,
    });
  });

  it('7.2: normalizeMarkdownText removes a byte order mark at offset 0 only', () => {
    expect(normalizeMarkdownText('a\ufeffb').text).toBe('a\ufeffb');
    expect(normalizeMarkdownText('\ufeff\ufeffa').text).toBe('\ufeffa');
  });

  it('7.2: positions count UTF-16 code units of the normalized text', () => {
    const tree = parseMarkdown('\ufeff\u{1F600} *a*\r\n');
    const paragraph = tree.children[0];
    if (paragraph?.type !== 'paragraph') throw new Error('The first block is not a paragraph.');
    const emphasis = paragraph.children[1];
    expect(emphasis?.type).toBe('emphasis');
    expect(emphasis?.position?.start).toEqual({ line: 1, column: 4, offset: 3 });
    expect(emphasis?.position?.end).toEqual({ line: 1, column: 7, offset: 6 });
  });

  it('M2: each parse has its own state (Section 7.1)', () => {
    const text = '(@) a\n\n[^1] b\n\n[^1]: c\n\n[x $a$](y)\n';
    const first = parseMarkdown(text);
    parseMarkdown('[^1]: other\n\n(@) d\n\n(@) e\n');
    expect(parseMarkdown(text)).toEqual(first);
  });

  it('P10: the tree has no fields that types.ts does not have', () => {
    const tree = parseMarkdown(
      '- [x] a\n\n```r extra\nb\n```\n\n[c]: /u\n\n[d][c] [^1]\n\n[^1]: e\n',
    );
    const fields = new Set<string>();
    JSON.stringify(tree, (key, value: unknown) => {
      fields.add(key);
      return value;
    });
    for (const field of ['checked', 'meta', 'identifier', 'referenceType', 'data']) {
      expect(fields.has(field)).toBe(false);
    }
    const list = tree.children[0];
    if (list?.type !== 'list') throw new Error('The first block is not a list.');
    expect(Object.keys(list.children[0] ?? {})).not.toContain('spread');
  });

  it('M6: unclosed brackets, braced keys and math groups of 20,000 characters parse in less than 1 s', () => {
    const inputs = [
      '['.repeat(20000),
      '@{'.repeat(10000),
      '$'.repeat(20000),
      '[@a '.repeat(5000),
      '${'.repeat(10000),
    ];
    for (const input of inputs) {
      const start = performance.now();
      const tree = parseMarkdown(input);
      expect(performance.now() - start).toBeLessThan(1000);
      expect(tree.children).toHaveLength(1);
    }
  });

  it('6.2: parseMarkdown does not throw for unusual strings', () => {
    const inputs = [
      '',
      '\n',
      '\r',
      '\ufeff',
      '\u0000',
      '\ud800',
      '[',
      '$$',
      '```',
      '<',
      '@{',
      '- ',
      '> ',
      '|',
      '\\',
    ];
    for (const input of inputs) expect(() => parseMarkdown(input)).not.toThrow();
    expect(parseMarkdown('').children).toEqual([]);
  });

  it('6.2: isCanonicalMarkdown is true only for the canonical form', () => {
    expect(isCanonicalMarkdown('# A\n\nSome *text*.\n')).toBe(true);
    expect(isCanonicalMarkdown('# A\nSome _text_.\n')).toBe(false);
    expect(isCanonicalMarkdown('')).toBe(true);
    expect(isCanonicalMarkdown('a\n\n\nb\n')).toBe(false);
  });
});

describe('readMarkdownFile (Section 6.5)', () => {
  it('6.5: the front matter is the text up to the body, and positions refer to the body', () => {
    const file = readMarkdownFile('\ufeff---\r\na: 1\r\n---\r\n\r\nx *y*\r\n');
    expect(file.frontMatter).toBe('---\na: 1\n---\n');
    expect(file.body).toBe('\nx *y*\n');
    expect(file.hadByteOrderMark).toBe(true);
    expect(file.hadCarriageReturns).toBe(true);
    expect(file.frontMatterUnclosed).toBe(false);
    expect(treeText(file.tree)).toBe('p("x " em("y"))');
    expect(file.tree.children[0]?.position?.start).toEqual({ line: 2, column: 1, offset: 1 });
  });

  it('6.5: a file with no front matter is all body', () => {
    const file = readMarkdownFile('# A\n');
    expect(file.frontMatter).toBeNull();
    expect(file.body).toBe('# A\n');
    expect(file.frontMatterUnclosed).toBe(false);
  });

  it('6.5: unclosed front matter gives a null front matter and the full text as body', () => {
    const file = readMarkdownFile('---\na: 1\nb\n');
    expect(file.frontMatter).toBeNull();
    expect(file.frontMatterUnclosed).toBe(true);
    expect(file.body).toBe('---\na: 1\nb\n');
    expect(treeText(file.tree)).toBe('hr p("a: 1\\nb")');
  });
});

describe('listCitations and listRawNodes (Section 6.4)', () => {
  const text = 'See [@a; -@fig:b] and @c [p. 3].[^1] <b>x</b>\n\n[^2]: @e\n\n[^1]: @d and ~~s~~\n';

  it('6.4: the items come in source order, and a note comes at its first reference', () => {
    const items = listCitations(parseMarkdown(text)).map((entry) => withoutPositions(entry));
    expect(items).toEqual([
      {
        key: 'a',
        kind: 'citation',
        mode: 'bracketed',
        suppressAuthor: false,
        authorInText: false,
        groupIndex: 0,
        itemIndex: 0,
        groupSize: 2,
        prefix: '',
        suffix: '',
        inFootnote: false,
        inUnusedFootnote: false,
        inAffix: false,
        inComment: false,
      },
      {
        key: 'fig:b',
        kind: 'reference',
        mode: 'bracketed',
        suppressAuthor: true,
        authorInText: false,
        groupIndex: 0,
        itemIndex: 1,
        groupSize: 2,
        prefix: '',
        suffix: '',
        inFootnote: false,
        inUnusedFootnote: false,
        inAffix: false,
        inComment: false,
      },
      {
        key: 'c',
        kind: 'citation',
        mode: 'textual',
        suppressAuthor: false,
        authorInText: true,
        groupIndex: 1,
        itemIndex: 0,
        groupSize: 1,
        prefix: '',
        suffix: 'p. 3',
        inFootnote: false,
        inUnusedFootnote: false,
        inAffix: false,
        inComment: false,
      },
      {
        key: 'd',
        kind: 'citation',
        mode: 'textual',
        suppressAuthor: false,
        authorInText: true,
        groupIndex: 2,
        itemIndex: 0,
        groupSize: 1,
        prefix: '',
        suffix: '',
        inFootnote: true,
        inUnusedFootnote: false,
        inAffix: false,
        inComment: false,
      },
      {
        key: 'e',
        kind: 'citation',
        mode: 'textual',
        suppressAuthor: false,
        authorInText: true,
        groupIndex: 3,
        itemIndex: 0,
        groupSize: 1,
        prefix: '',
        suffix: '',
        inFootnote: true,
        inUnusedFootnote: true,
        inAffix: false,
        inComment: false,
      },
    ]);
  });

  it('6.4: a citation in the suffix of an item comes after its group, with inAffix', () => {
    const items = listCitations(parseMarkdown('[see @a; @b, also @c p. 2] and @d\n'));
    expect(items.map(({ key, groupIndex, inAffix }) => ({ key, groupIndex, inAffix }))).toEqual([
      { key: 'a', groupIndex: 0, inAffix: false },
      { key: 'b', groupIndex: 0, inAffix: false },
      { key: 'c', groupIndex: 1, inAffix: true },
      { key: 'd', groupIndex: 2, inAffix: false },
    ]);
  });

  it('6.4: the position of an item is the position of its group', () => {
    const [first] = listCitations(parseMarkdown(text));
    expect(first?.position?.start.offset).toBe(4);
    expect(first?.position?.end.offset).toBe(17);
  });

  it('6.4: citations in raw nodes are not in the list', () => {
    // M2b: a valid div or span is not a raw node. An attribute block with two IDs keeps the raw
    // node (docs/M2B-DESIGN.md rule AT10).
    const tree = parseMarkdown('::: {#x #y}\n@a\n:::\n\n[@b]{#x #y} and ^[@d]\n');
    expect(listCitations(tree)).toEqual([]);
  });

  it('6.2: listRawNodes gives each raw node in source order', () => {
    const nodes = listRawNodes(parseMarkdown(text)).map((entry) => withoutPositions(entry));
    expect(nodes).toEqual([
      { kind: 'inline', reason: 'html-inline', value: '<b>' },
      { kind: 'inline', reason: 'html-inline', value: '</b>' },
      { kind: 'inline', reason: 'strikeout', value: '~~s~~' },
    ]);
    const blocks = listRawNodes(parseMarkdown('Term\n: def\n\n> | a\n> | b\n'));
    expect(blocks.map((entry) => [entry.kind, entry.reason, entry.position?.start.line])).toEqual([
      ['block', 'definition-list', 1],
      ['block', 'line-block', 4],
    ]);
  });
});
