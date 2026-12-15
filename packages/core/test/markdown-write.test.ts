// Unit tests of the normal form and the canonical writer (docs/M2-DESIGN.md Sections 9 and 10).
//
// Each case has a tree (helpers/tree-build.ts) and the short text of its normal form
// (helpers/tree-text.ts). It also has the canonical output and the Pandoc JSON blocks of the output.
// The pinned Pandoc 3.14 gave the JSON, with the reader format of the oracle (docs/M2B-DESIGN.md
// Section 12.2): "--sandbox -f
// markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references". The test
// does not run Pandoc. For each case, the test makes these checks:
//
// - The writer gives the output.
// - A new parse of the output gives the same semantic tree.
// - A second write gives the same output.
// - The oracle of Section 12.2 finds that Pandoc reads the output as the normal form of the tree
//   (writer safety).

import { describe, expect, it } from 'vitest';
import {
  checkMarkdownTree,
  MarkdownTreeError,
  normalizeMarkdownTree,
  parseMarkdown,
  readMarkdownFile,
  semanticTree,
  writeMarkdown,
  writeMarkdownFile,
} from '../src/markdown/index.js';
import { inlineToRuns, runsToInline } from '../src/markdown/runs.js';
import type { MdRoot, MdRun } from '../src/markdown/types.js';
import { affixParser } from './helpers/markdown-fixtures.js';
import {
  matchBlocks,
  normalizePandoc,
  normalizeTreeForOracle,
  type PandocDocument,
} from './helpers/markdown-oracle.js';
import {
  br,
  cite,
  code,
  codeBlock,
  dmath,
  doc,
  em,
  fn,
  fnref,
  h,
  hr,
  item,
  li,
  link,
  math,
  ol,
  p,
  quote,
  rawBlock,
  rawInline,
  row,
  strong,
  t,
  table,
  ul,
} from './helpers/tree-build.js';
import { inlinesText, treeText } from './helpers/tree-text.js';

interface WriteCase {
  /** The rule ID of Section 9 or 10. */
  rule: string;
  title: string;
  tree: MdRoot;
  /** The short tree text of the normal form. */
  normal: string;
  /** The canonical output. */
  output: string;
  /** The Pandoc JSON blocks of the output. */
  pandoc: string;
}

interface CheckCase {
  /** The rule ID of Section 10.11. */
  rule: string;
  title: string;
  tree: MdRoot;
  normal: string;
  /** The problems of checkMarkdownTree, with no message. */
  problems: { code: string; path: number[] }[];
}

const parseAffix = affixParser(parseMarkdown);

/** True if the oracle finds that the Pandoc JSON blocks agree with the normal form of the tree. */
function agreesWithPandoc(tree: MdRoot, pandoc: string): boolean {
  const blocks = JSON.parse(pandoc) as PandocDocument['blocks'];
  const expected = normalizePandoc({ meta: {}, blocks }).blocks;
  return matchBlocks(normalizeTreeForOracle(normalizeMarkdownTree(tree), parseAffix), expected);
}

const WRITE_CASES: WriteCase[] = [
  {
    rule: 'N1',
    title: 'a line end in a text node becomes a space',
    tree: doc(p('a\nb')),
    normal: 'p("a b")',
    output: 'a b\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'N1',
    title: 'adjacent text nodes join',
    tree: doc(p('a', 'b', t(''))),
    normal: 'p("ab")',
    output: 'ab\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"ab"}]}]',
  },
  {
    rule: 'N2',
    title: 'the spaces at the start and the end of a paragraph go',
    tree: doc(p(' \ta b \t')),
    normal: 'p("a b")',
    output: 'a b\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'N2',
    title: 'the spaces around a hard break go',
    tree: doc(p('a  ', br(), '  b')),
    normal: 'p("a" br "b")',
    output: 'a\\\nb\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"LineBreak"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'N2',
    title: 'a hard break at the start or the end of a paragraph goes',
    tree: doc(p(br(), 'a', br())),
    normal: 'p("a")',
    output: 'a\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"}]}]',
  },
  {
    rule: 'N2',
    title: 'a hard break in a heading becomes a space',
    tree: doc(h(2, 'a', br(), 'b')),
    normal: 'h2("a b")',
    output: '## a b\n',
    pandoc:
      '[{"t":"Header","c":[2,["",[],[]],[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"b"}]]}]',
  },
  {
    rule: 'N2',
    title: 'the spaces at the start and the end of a table cell go',
    tree: doc(table([null], null, row([' a ']), row(['  b']))),
    normal: 'table[-](row(cell("a")) row(cell("b")))',
    output: '| a |\n| --- |\n| b |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'N4',
    title: 'the spaces at the ends of an emphasis span lose the mark',
    tree: doc(p('a', em(' b '), 'c')),
    normal: 'p("a " em("b") " c")',
    output: 'a *b* c\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Emph","c":[{"t":"Str","c":"b"}]},{"t":"Space"},{"t":"Str","c":"c"}]}]',
  },
  {
    rule: 'N4',
    title: 'the spaces at the ends of a strong span lose the mark',
    tree: doc(p('a', strong(' b '), 'c')),
    normal: 'p("a " strong("b") " c")',
    output: 'a **b** c\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Strong","c":[{"t":"Str","c":"b"}]},{"t":"Space"},{"t":"Str","c":"c"}]}]',
  },
  {
    rule: 'N5',
    title: 'adjacent emphasis nodes join',
    tree: doc(p(em('a'), em('b'))),
    normal: 'p(em("ab"))',
    output: '*ab*\n',
    pandoc: '[{"t":"Para","c":[{"t":"Emph","c":[{"t":"Str","c":"ab"}]}]}]',
  },
  {
    rule: 'N5',
    title: 'adjacent inline code nodes join',
    tree: doc(p(code('a'), code('b'))),
    normal: 'p(code"ab")',
    output: '`ab`\n',
    pandoc: '[{"t":"Para","c":[{"t":"Code","c":[["",[],[]],"ab"]}]}]',
  },
  {
    rule: 'N6',
    title: 'strong in emphasis and emphasis in strong have one form',
    tree: doc(p(em(strong('a')), ' ', strong(em('b')))),
    normal: 'p(strong(em("a")) " " strong(em("b")))',
    output: '***a*** ***b***\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Strong","c":[{"t":"Emph","c":[{"t":"Str","c":"a"}]}]},{"t":"Space"},{"t":"Strong","c":[{"t":"Emph","c":[{"t":"Str","c":"b"}]}]}]}]',
  },
  {
    rule: 'N6',
    title: 'a mark over more runs is outside',
    tree: doc(p(strong(em('a')), strong('b'))),
    normal: 'p(strong(em("a") "b"))',
    output: '***a*b**\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Strong","c":[{"t":"Emph","c":[{"t":"Str","c":"a"}]},{"t":"Str","c":"b"}]}]}]',
  },
  {
    rule: 'N7',
    title: 'a footnote reference in a footnote definition becomes text',
    tree: doc(p('a', fnref('1')), fn('1', p('b', fnref('2'))), fn('2', p('c'))),
    normal: 'p("a" fnref[1]) fn[1](p("b[^2]")) fn[2](p("c"))',
    output: 'a[^1]\n\n[^1]: b\\[\\^2\\]\n\n[^2]: c\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"b[^2]"}]}]}]}]',
  },
  {
    rule: 'N8',
    title: 'footnotes get numbers in the order of the first reference',
    tree: doc(p('a', fnref('z'), ' b', fnref('a')), fn('a', p('x')), fn('z', p('y'))),
    normal: 'p("a" fnref[1] " b" fnref[2]) fn[1](p("y")) fn[2](p("x"))',
    output: 'a[^1] b[^2]\n\n[^1]: y\n\n[^2]: x\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"y"}]}]},{"t":"Space"},{"t":"Str","c":"b"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"x"}]}]}]}]',
  },
  {
    rule: 'N8',
    title: 'a definition with no reference gets the next free number',
    tree: doc(fn('q', p('x')), p('a', fnref('r')), fn('r', p('y'))),
    normal: 'p("a" fnref[1]) fn[1](p("y")) fn[2](p("x"))',
    output: 'a[^1]\n\n[^1]: y\n\n[^2]: x\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"y"}]}]}]}]',
  },
  {
    rule: 'N8',
    title: 'a label with two definitions keeps the last definition',
    tree: doc(p('a', fnref('n')), fn('n', p('first')), fn('n', p('last'))),
    normal: 'p("a" fnref[1]) fn[1](p("last")) fn[2](p("first"))',
    output: 'a[^1]\n\n[^1]: last\n\n[^2]: first\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"last"}]}]}]}]',
  },
  {
    rule: 'N8',
    title: 'a definition in a list item moves to the end',
    tree: doc(ul(false, li(p('a', fnref('n')), fn('n', p('x')))), p('b')),
    normal: 'ul(li(p("a" fnref[1]))) p("b") fn[1](p("x"))',
    output: '- a[^1]\n\nb\n\n[^1]: x\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"x"}]}]}]}]]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'N9',
    title: 'two adjacent bullet lists join',
    tree: doc(ul(false, li(p('a'))), ul(false, li(p('b')))),
    normal: 'ul*(li(p("a")) li(p("b")))',
    output: '- a\n\n- b\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]}],[{"t":"Para","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'N9',
    title: 'a list with no items goes',
    tree: doc(p('a'), ul(false), p('b')),
    normal: 'p("a") p("b")',
    output: 'a\n\nb\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'N9',
    title: 'a list item with two paragraphs makes the list loose',
    tree: doc(ul(false, li(p('a'), p('b')), li(p('c')))),
    normal: 'ul*(li(p("a") p("b")) li(p("c")))',
    output: '- a\n\n  b\n\n- c\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"b"}]}],[{"t":"Para","c":[{"t":"Str","c":"c"}]}]]}]',
  },
  {
    rule: 'N9',
    title: 'a list with one item and one child becomes tight',
    tree: doc(ul(true, li(p('a')))),
    normal: 'ul(li(p("a")))',
    output: '- a\n',
    pandoc: '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'N10',
    title: 'empty paragraphs go and empty headings stay',
    tree: doc(p(), p(''), h(1)),
    normal: 'h1()',
    output: '#\n',
    pandoc: '[{"t":"Header","c":[1,["",[],[]],[]]}]',
  },
  {
    rule: 'N11',
    title: 'math values lose the white space at the ends',
    tree: doc(p(math(' x '), ' ', dmath(' y '))),
    normal: 'p($"x" " " $$"y")',
    output: '$x$ $$ y $$\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"InlineMath"},"x"]},{"t":"Space"},{"t":"Math","c":[{"t":"DisplayMath"},"y"]}]}]',
  },
  {
    rule: 'N11',
    title: 'empty inline math and empty inline code go',
    tree: doc(p('a', math(' '), code(''), 'b')),
    normal: 'p("ab")',
    output: 'ab\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"ab"}]}]',
  },
  {
    rule: 'N11',
    title: 'empty display math stays',
    tree: doc(p('a ', dmath(''))),
    normal: 'p("a " $$"")',
    output: 'a $$ $$\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"DisplayMath"},""]}]}]',
  },
  {
    rule: 'N12',
    title: 'a row with fewer cells gets empty cells',
    tree: doc(table([null, null], null, row(['a'], ['b']), row(['c']))),
    normal: 'table[--](row(cell("a") cell("b")) row(cell("c") cell()))',
    output: '| a | b |\n| --- | --- |\n| c |  |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"c"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'N12',
    title: 'a hard break in a table cell becomes a space',
    tree: doc(table([null], null, row(['a', br(), 'b']))),
    normal: 'table[-](row(cell("a b")))',
    output: '| a b |\n| --- |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'N12',
    title: 'a wide written table with no widths gets equal widths',
    tree: doc(
      table(
        [null, null],
        null,
        row(['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'], ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb']),
      ),
    ),
    normal:
      'table[--;1.000,1.000](row(cell("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") cell("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")))',
    output:
      '| aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa | bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb |\n| - | - |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidth","c":0.5}],[{"t":"AlignDefault"},{"t":"ColWidth","c":0.5}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'N13',
    title: 'the kind of a citation item comes from the key',
    tree: doc(p(cite('bracketed', { ...item('fig:a'), kind: 'citation' }))),
    normal: 'p(cite.b(@#fig:a))',
    output: '[@fig:a]\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"fig:a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@fig:a]"}]]}]}]',
  },
  {
    rule: 'N13',
    title: 'the end of a suffix loses the white space',
    tree: doc(p(cite('bracketed', item('a', '', ', p. 3  ')))),
    normal: 'p(cite.b(@a ", p. 3"))',
    output: '[@a, p. 3]\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[{"t":"Str","c":","},{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3"}],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a,"},{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3]"}]]}]}]',
  },
  {
    rule: '9.3',
    title: 'a link mark matches only a link with the same destination and title',
    tree: doc(p(link('/a', null, 'x'), link('/a', 't', 'y'))),
    normal: 'p(link<"/a">("x") link<"/a" "t">("y"))',
    output: '[x](/a)[y](/a "t")\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["/a",""]]},{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"y"}],["/a","t"]]}]}]',
  },
  {
    rule: '9.3',
    title: 'adjacent links with the same destination and title join',
    tree: doc(p(link('/a', null, 'x'), link('/a', null, 'y'))),
    normal: 'p(link<"/a">("xy"))',
    output: '[xy](/a)\n',
    pandoc: '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"xy"}],["/a",""]]}]}]',
  },
  {
    rule: '9.3',
    title: 'inline code in a link is in the link mark',
    tree: doc(p(link('/a', null, code('x'), 'y'))),
    normal: 'p(link<"/a">(code"x" "y"))',
    output: '[`x`y](/a)\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Code","c":[["",[],[]],"x"]},{"t":"Str","c":"y"}],["/a",""]]}]}]',
  },
  {
    rule: '9.3',
    title: 'an atom keeps its marks',
    tree: doc(p(strong('a', math('x'), 'b'))),
    normal: 'p(strong("a" $"x" "b"))',
    output: '**a$x$b**\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Strong","c":[{"t":"Str","c":"a"},{"t":"Math","c":[{"t":"InlineMath"},"x"]},{"t":"Str","c":"b"}]}]}]',
  },
  {
    rule: 'W1',
    title: 'a tree with no blocks gives an empty text',
    tree: doc(),
    normal: '',
    output: '',
    pandoc: '[]',
  },
  {
    rule: 'W1',
    title: 'one blank line separates two blocks',
    tree: doc(p('a'), h(1, 'b'), hr(), p('c')),
    normal: 'p("a") h1("b") hr p("c")',
    output: 'a\n\n# b\n\n***\n\nc\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"b"}]]},{"t":"HorizontalRule"},{"t":"Para","c":[{"t":"Str","c":"c"}]}]',
  },
  {
    rule: 'W2',
    title: 'no line ends with a space',
    tree: doc(p('a ', br(), 'b'), quote(p('c'), p('d'))),
    normal: 'p("a" br "b") quote(p("c") p("d"))',
    output: 'a\\\nb\n\n> c\n>\n> d\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"LineBreak"},{"t":"Str","c":"b"}]},{"t":"BlockQuote","c":[{"t":"Para","c":[{"t":"Str","c":"c"}]},{"t":"Para","c":[{"t":"Str","c":"d"}]}]}]',
  },
  {
    rule: 'W2',
    title: 'the writer keeps the spaces and tabs at the end of a code line',
    tree: doc(codeBlock(null, 'a \t\nb')),
    normal: 'code()"a \\t\\nb"',
    output: '```\na \t\nb\n```\n',
    pandoc: '[{"t":"CodeBlock","c":[["",[],[]],"a   \\nb"]}]',
  },
  {
    rule: 'W3',
    title: 'a block quote adds a prefix to each line',
    tree: doc(quote(p('a', br(), 'b'), p('c'))),
    normal: 'quote(p("a" br "b") p("c"))',
    output: '> a\\\n> b\n>\n> c\n',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"LineBreak"},{"t":"Str","c":"b"}]},{"t":"Para","c":[{"t":"Str","c":"c"}]}]}]',
  },
  {
    rule: 'W3',
    title: 'a list item adds its content indentation to each line after the first',
    tree: doc(ul(true, li(p('a'), p('b', br(), 'c')))),
    normal: 'ul*(li(p("a") p("b" br "c")))',
    output: '- a\n\n  b\\\n  c\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"b"},{"t":"LineBreak"},{"t":"Str","c":"c"}]}]]}]',
  },
  {
    rule: 'W4',
    title: 'a paragraph is one line',
    tree: doc(p('a\nb\nc')),
    normal: 'p("a b c")',
    output: 'a b c\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"b"},{"t":"Space"},{"t":"Str","c":"c"}]}]',
  },
  {
    rule: 'W4',
    title: 'a hard break is a backslash and a line end',
    tree: doc(p('a', br(), 'b')),
    normal: 'p("a" br "b")',
    output: 'a\\\nb\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"LineBreak"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'W4',
    title: 'inline math keeps its line ends',
    tree: doc(p('a ', math('x\ny'), ' b')),
    normal: 'p("a " $"x\\ny" " b")',
    output: 'a $x\ny$ b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"InlineMath"},"x\\ny"]},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'W4',
    title: 'a raw inline keeps its line ends',
    tree: doc(
      p(
        'a ',
        rawInline('html-inline', '<span\nclass="x">'),
        'b',
        rawInline('html-inline', '</span>'),
      ),
    ),
    normal: 'p("a " raw:html-inline"<span\\nclass=\\"x\\">" "b" raw:html-inline"</span>")',
    output: 'a <span\nclass="x">b</span>\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"RawInline","c":["html","<span\\nclass=\\"x\\">"]},{"t":"Str","c":"b"},{"t":"RawInline","c":["html","</span>"]}]}]',
  },
  {
    rule: 'W5',
    title: 'a heading is the number signs, a space and the content',
    tree: doc(h(1, 'a'), h(6, 'b')),
    normal: 'h1("a") h6("b")',
    output: '# a\n\n###### b\n',
    pandoc:
      '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"a"}]]},{"t":"Header","c":[6,["",[],[]],[{"t":"Str","c":"b"}]]}]',
  },
  {
    rule: 'W5',
    title: 'an empty heading is the number signs only',
    tree: doc(h(3)),
    normal: 'h3()',
    output: '###\n',
    pandoc: '[{"t":"Header","c":[3,["",[],[]],[]]}]',
  },
  {
    rule: 'W6',
    title: 'a thematic break is three asterisks',
    tree: doc(hr(), p('a'), hr()),
    normal: 'hr p("a") hr',
    output: '***\n\na\n\n***\n',
    pandoc:
      '[{"t":"HorizontalRule"},{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"HorizontalRule"}]',
  },
  {
    rule: 'W7',
    title: 'a code block uses backtick fences',
    tree: doc(codeBlock('r', 'x <- 1')),
    normal: 'code(r)"x <- 1"',
    output: '```r\nx <- 1\n```\n',
    pandoc: '[{"t":"CodeBlock","c":[["",["r"],[]],"x <- 1"]}]',
  },
  {
    rule: 'W8',
    title: 'a raw block is its value',
    tree: doc(rawBlock('line-block', '| a\n| b')),
    normal: 'raw:line-block"| a\\n| b"',
    output: '| a\n| b\n',
    pandoc: '[{"t":"LineBlock","c":[[{"t":"Str","c":"a"}],[{"t":"Str","c":"b"}]]}]',
  },
  {
    rule: 'W9',
    title: 'footnote definitions are at the end',
    tree: doc(fn('1', p('x')), p('a', fnref('1')), p('b')),
    normal: 'p("a" fnref[1]) p("b") fn[1](p("x"))',
    output: 'a[^1]\n\nb\n\n[^1]: x\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"x"}]}]}]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'W10',
    title: 'a raw block that starts with a definition line gets two blank lines before it',
    tree: doc(
      h(1, 'Title'),
      rawBlock('table-caption', ': Caption\n\n| a | b |\n|---|---|\n| 1 | 2 |'),
    ),
    normal: 'h1("Title") raw:table-caption": Caption\\n\\n| a | b |\\n|---|---|\\n| 1 | 2 |"',
    output: '# Title\n\n\n: Caption\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
    pandoc:
      '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"Title"}]]},{"t":"Table","c":[["",[],[]],[null,[{"t":"Plain","c":[{"t":"Str","c":"Caption"}]}]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"1"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"2"}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'W11',
    title: 'an emphasis that ends with a TeX command name has underscore delimiters',
    tree: doc(p(em('the ', rawInline('tex-inline', '\\alpha')), ' value')),
    normal: 'p(em("the " raw:tex-inline"\\\\alpha") " value")',
    output: '_the \\alpha_ value\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Emph","c":[{"t":"Str","c":"the"},{"t":"Space"},{"t":"RawInline","c":["tex","\\\\alpha"]}]},{"t":"Space"},{"t":"Str","c":"value"}]}]',
  },
  {
    rule: 'W13',
    title: 'a code block after an unclosed fence line in a raw block uses tilde fences',
    tree: doc(rawBlock('html-block', '<div>\n```\n</div>'), codeBlock(null, 'code')),
    normal: 'raw:html-block"<div>\\n```\\n</div>" code()"code"',
    output: '<div>\n```\n</div>\n\n~~~\ncode\n~~~\n',
    pandoc:
      '[{"t":"RawBlock","c":["html","<div>"]},{"t":"Plain","c":[{"t":"Str","c":"```"}]},{"t":"RawBlock","c":["html","</div>"]},{"t":"CodeBlock","c":[["",[],[]],"code"]}]',
  },
  {
    rule: 'W14',
    title: 'a hard break between an empty subscript and a strikeout is two spaces',
    tree: doc(p(rawInline('subscript', '~~'), br(), rawInline('strikeout', '~~x~~'))),
    normal: 'p(raw:subscript"~~" br raw:strikeout"~~x~~")',
    output: '~~  \n~~x~~\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Subscript","c":[]},{"t":"LineBreak"},{"t":"Strikeout","c":[{"t":"Str","c":"x"}]}]}]',
  },
  {
    rule: 'W15',
    title:
      'the first line of display math stays after the delimiter if it could be a setext underline',
    tree: doc(p('a', dmath('===\nx'))),
    normal: 'p("a" $$"===\\nx")',
    output: 'a$$ ===\nx\n$$\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Math","c":[{"t":"DisplayMath"},"===\\nx"]}]}]',
  },
  {
    rule: 'W16',
    title: 'an atom that could make a definition list starts on the second line',
    tree: doc(p('a b ', math('y\n: z'))),
    normal: 'p("a b " $"y\\n: z")',
    output: 'a b\n$y\n: z$\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"b"},{"t":"SoftBreak"},{"t":"Math","c":[{"t":"InlineMath"},"y\\n: z"]}]}]',
  },
  {
    rule: 'W17',
    title: 'in a block quote, the lines of a TeX environment are lazy lines if more lines follow',
    tree: doc(quote(rawBlock('tex-block', '\\begin{x}\nb\n\\end{x} c\nd'))),
    normal: 'quote(raw:tex-block"\\\\begin{x}\\nb\\n\\\\end{x} c\\nd")',
    output: '> \\begin{x}\nb\n\\end{x} c\n> d\n',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"RawBlock","c":["tex","\\\\begin{x}\\nb\\n\\\\end{x}"]},{"t":"Para","c":[{"t":"Str","c":"c"},{"t":"SoftBreak"},{"t":"Str","c":"d"}]}]}]',
  },
  {
    rule: 'W18',
    title:
      'a raw block that starts with a percent sign at the start of the text comes after an empty line',
    tree: doc(rawBlock('html-block', '% <div>x</div>')),
    normal: 'raw:html-block"% <div>x</div>"',
    output: '\n% <div>x</div>\n',
    pandoc:
      '[{"t":"Plain","c":[{"t":"Str","c":"%"}]},{"t":"RawBlock","c":["html","<div>"]},{"t":"Plain","c":[{"t":"Str","c":"x"}]},{"t":"RawBlock","c":["html","</div>"]}]',
  },
  {
    rule: '10.2',
    title: 'a no-break space is a backslash and a space',
    tree: doc(p('a\u00a0b')),
    normal: 'p("a\u00a0b")',
    output: 'a\\ b\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a\u00a0b"}]}]',
  },
  {
    rule: '10.2',
    title: 'a no-break space at the end of a line is a character reference',
    tree: doc(p('a\u00a0', br(), 'b\u00a0')),
    normal: 'p("a\u00a0" br "b\u00a0")',
    output: 'a\\ \\\nb&nbsp;\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a\u00a0"},{"t":"LineBreak"},{"t":"Str","c":"b\u00a0"}]}]',
  },
  {
    rule: '10.2',
    title: 'emphasis uses one asterisk and strong uses two',
    tree: doc(p(em('a'), ' ', strong('b'))),
    normal: 'p(em("a") " " strong("b"))',
    output: '*a* **b**\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Emph","c":[{"t":"Str","c":"a"}]},{"t":"Space"},{"t":"Strong","c":[{"t":"Str","c":"b"}]}]}]',
  },
  {
    rule: '10.2',
    title: 'a link has the destination and the title',
    tree: doc(p(link('/a', 'T', 'x'))),
    normal: 'p(link<"/a" "T">("x"))',
    output: '[x](/a "T")\n',
    pandoc: '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["/a","T"]]}]}]',
  },
  {
    rule: '10.2',
    title: 'a link with a URL as content is an autolink',
    tree: doc(p(link('https://example.org/a', null, 'https://example.org/a'))),
    normal: 'p(link<"https://example.org/a">("https://example.org/a"))',
    output: '<https://example.org/a>\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",["uri"],[]],[{"t":"Str","c":"https://example.org/a"}],["https://example.org/a",""]]}]}]',
  },
  {
    rule: '10.2',
    title: 'a mailto link with the address as content is an autolink',
    tree: doc(p(link('mailto:a@example.org', null, 'a@example.org'))),
    normal: 'p(link<"mailto:a@example.org">("a@example.org"))',
    output: '<a@example.org>\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",["email"],[]],[{"t":"Str","c":"a@example.org"}],["mailto:a@example.org",""]]}]}]',
  },
  {
    rule: '10.2',
    title: 'a link with a scheme that Pandoc does not know is not an autolink',
    tree: doc(p(link('foo:bar', null, 'foo:bar'))),
    normal: 'p(link<"foo:bar">("foo:bar"))',
    output: '[foo:bar](foo:bar)\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"foo:bar"}],["foo:bar",""]]}]}]',
  },
  {
    rule: '10.2',
    title: 'inline code uses the shortest backtick run that is not in the value',
    tree: doc(p(code('a`b'), ' ', code('``'))),
    normal: 'p(code"a`b" " " code"``")',
    output: '``a`b`` ` `` `\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Code","c":[["",[],[]],"a`b"]},{"t":"Space"},{"t":"Code","c":[["",[],[]],"``"]}]}]',
  },
  {
    rule: '10.2',
    title: 'inline code gets spaces if the value has a backtick at an end',
    tree: doc(p(code('`a'))),
    normal: 'p(code"`a")',
    output: '`` `a ``\n',
    pandoc: '[{"t":"Para","c":[{"t":"Code","c":[["",[],[]],"`a"]}]}]',
  },
  {
    rule: '10.2',
    title: 'inline code gets spaces if the value has a space at both ends',
    tree: doc(p(code(' a '), ' ', code('  '))),
    normal: 'p(code" a " " " code"  ")',
    output: '`  a  ` `  `\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Code","c":[["",[],[]],"a"]},{"t":"Space"},{"t":"Code","c":[["",[],[]],""]}]}]',
  },
  {
    rule: '10.2',
    title: 'inline math is the value between dollar signs',
    tree: doc(p('a ', math('x^2'), ' b')),
    normal: 'p("a " $"x^2" " b")',
    output: 'a $x^2$ b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"InlineMath"},"x^2"]},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: '10.2',
    title: 'display math with no line end is on one line',
    tree: doc(p('a ', dmath('x'))),
    normal: 'p("a " $$"x")',
    output: 'a $$ x $$\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"DisplayMath"},"x"]}]}]',
  },
  {
    rule: '10.2',
    title: 'display math with a line end has the delimiters on their own lines',
    tree: doc(p('a ', dmath('x\ny'))),
    normal: 'p("a " $$"x\\ny")',
    output: 'a $$\nx\ny\n$$\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"DisplayMath"},"x\\ny"]}]}]',
  },
  {
    rule: '10.2',
    title: 'a footnote reference is the label in brackets',
    tree: doc(p('a', fnref('1')), fn('1', p('b'))),
    normal: 'p("a" fnref[1]) fn[1](p("b"))',
    output: 'a[^1]\n\n[^1]: b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"b"}]}]}]}]',
  },
  {
    rule: '10.2',
    title: 'a raw inline is its value',
    tree: doc(p('a ', rawInline('html-inline', '<br>'), ' b')),
    normal: 'p("a " raw:html-inline"<br>" " b")',
    output: 'a <br> b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"RawInline","c":["html","<br>"]},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: '10.2',
    title: 'a destination with no special characters has no change',
    tree: doc(p(link('/a(b)c', null, 'x'))),
    normal: 'p(link<"/a(b)c">("x"))',
    output: '[x](/a(b)c)\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["/a(b)c",""]]}]}]',
  },
  {
    rule: '10.2',
    title: 'a destination with a space is in angle brackets',
    tree: doc(p(link('/a b', null, 'x'))),
    normal: 'p(link<"/a b">("x"))',
    output: '[x](</a b>)\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["/a%20b",""]]}]}]',
  },
  {
    rule: '10.2',
    title: 'angle brackets and backslashes in a destination get a backslash',
    tree: doc(p(link('/a<b>\\c d', null, 'x'))),
    normal: 'p(link<"/a<b>\\\\c d">("x"))',
    output: '[x](</a\\<b\\>\\\\c d>)\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["/a%3Cb%3E\\\\c%20d",""]]}]}]',
  },
  {
    rule: '10.2',
    title: 'a destination with unbalanced parentheses is in angle brackets',
    tree: doc(p(link('/a(b', null, 'x'))),
    normal: 'p(link<"/a(b">("x"))',
    output: '[x](</a(b>)\n',
    pandoc: '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["/a(b",""]]}]}]',
  },
  {
    rule: '10.2',
    title: 'an empty destination is two angle brackets',
    tree: doc(p(link('', null, 'x'))),
    normal: 'p(link<"">("x"))',
    output: '[x](<>)\n',
    pandoc: '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["",""]]}]}]',
  },
  {
    rule: '10.2',
    title: 'quotation marks and backslashes in a title get a backslash',
    tree: doc(p(link('/a', 'say "hi" \\o/', 'x'))),
    normal: 'p(link<"/a" "say \\"hi\\" \\\\o/">("x"))',
    output: '[x](/a "say \\"hi\\" \\\\o/")\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["/a","say \\"hi\\" \\\\o/"]]}]}]',
  },
  {
    rule: '10.2',
    title: 'emphasis directly before strong is correct in both parsers',
    tree: doc(p(em('a'), strong('b')), p(strong('a'), em('b'))),
    normal: 'p(em("a") strong("b")) p(strong("a") em("b"))',
    output: '*a***b**\n\n**a***b*\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Emph","c":[{"t":"Str","c":"a"}]},{"t":"Strong","c":[{"t":"Str","c":"b"}]}]},{"t":"Para","c":[{"t":"Strong","c":[{"t":"Str","c":"a"}]},{"t":"Emph","c":[{"t":"Str","c":"b"}]}]}]',
  },
  {
    rule: '10.2',
    title: 'a closing run after punctuation and before a letter uses a character reference',
    tree: doc(p(strong('Terms.'), 'Tumour')),
    normal: 'p(strong("Terms.") "Tumour")',
    output: '**Terms.**&#84;umour\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Strong","c":[{"t":"Str","c":"Terms."}]},{"t":"Str","c":"Tumour"}]}]',
  },
  {
    rule: '10.2',
    title: 'an opening run after a letter and before punctuation uses a character reference',
    tree: doc(p('a', strong('.b'))),
    normal: 'p("a" strong(".b"))',
    output: '&#97;**.b**\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Strong","c":[{"t":"Str","c":".b"}]}]}]',
  },
  {
    rule: '10.2',
    title: 'the writer never uses an underscore for emphasis',
    tree: doc(p(strong('a'), em('b'), ' ', em('c'), em(strong('d')))),
    normal: 'p(strong("a") em("b") " " em("c" strong("d")))',
    output: '**a***b* *c**d***\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Strong","c":[{"t":"Str","c":"a"}]},{"t":"Emph","c":[{"t":"Str","c":"b"}]},{"t":"Space"},{"t":"Emph","c":[{"t":"Str","c":"c"},{"t":"Strong","c":[{"t":"Str","c":"d"}]}]}]}]',
  },
  {
    rule: 'L1',
    title: 'a bullet item starts with a hyphen and a space',
    tree: doc(ul(false, li(p('a')), li(p('b')))),
    normal: 'ul(li(p("a")) li(p("b")))',
    output: '- a\n- b\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}],[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'L2',
    title: 'ordered items count from the start number',
    tree: doc(ol(3, 'paren', false, li(p('a')), li(p('b')))),
    normal: 'ol3)(li(p("a")) li(p("b")))',
    output: '3) a\n4) b\n',
    pandoc:
      '[{"t":"OrderedList","c":[[3,{"t":"Decimal"},{"t":"OneParen"}],[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}],[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]}]',
  },
  {
    rule: 'L3',
    title: 'each item has the indentation of its marker',
    tree: doc(ol(9, 'period', true, li(p('a'), p('b')), li(p('c'), p('d')))),
    normal: 'ol9.*(li(p("a") p("b")) li(p("c") p("d")))',
    output: '9. a\n\n   b\n\n10. c\n\n    d\n',
    pandoc:
      '[{"t":"OrderedList","c":[[9,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"b"}]}],[{"t":"Para","c":[{"t":"Str","c":"c"}]},{"t":"Para","c":[{"t":"Str","c":"d"}]}]]]}]',
  },
  {
    rule: 'L4',
    title: 'an empty item is the marker with no space',
    tree: doc(ul(false, li(), li(p('a'))), p('x'), ol(1, 'period', false, li())),
    normal: 'ul(li() li(p("a"))) p("x") ol1.(li())',
    output: '-\n- a\n\nx\n\n1.\n',
    pandoc:
      '[{"t":"BulletList","c":[[],[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]},{"t":"Para","c":[{"t":"Str","c":"x"}]},{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[]]]}]',
  },
  {
    rule: 'L5',
    title: 'a blank line separates the items of a loose list',
    tree: doc(ul(true, li(p('a')), li(p('b')))),
    normal: 'ul*(li(p("a")) li(p("b")))',
    output: '- a\n\n- b\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]}],[{"t":"Para","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'L6',
    title: 'a paragraph and a nested list have no blank line in a tight item',
    tree: doc(ul(false, li(p('a'), ul(false, li(p('b')))))),
    normal: 'ul(li(p("a") ul(li(p("b")))))',
    output: '- a\n  - b\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]}]]}]',
  },
  {
    rule: 'L6',
    title: 'a heading and a code block have no blank line in a tight item',
    tree: doc(ul(false, li(h(2, 'a'), codeBlock(null, 'x')))),
    normal: 'ul(li(h2("a") code()"x"))',
    output: '- ## a\n  ```\n  x\n  ```\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Header","c":[2,["",[],[]],[{"t":"Str","c":"a"}]]},{"t":"CodeBlock","c":[["",[],[]],"x"]}]]}]',
  },
  {
    rule: 'L6',
    title: 'a code block and a paragraph have no blank line in a tight item',
    tree: doc(ul(false, li(codeBlock(null, 'x'), p('a')))),
    normal: 'ul(li(code()"x" p("a")))',
    output: '- ```\n  x\n  ```\n  a\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"CodeBlock","c":[["",[],[]],"x"]},{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'L6',
    title: 'a block quote in a tight item makes the list loose',
    tree: doc(ul(false, li(p('a'), quote(p('b'))))),
    normal: 'ul*(li(p("a") quote(p("b"))))',
    output: '- a\n\n  > b\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"BlockQuote","c":[{"t":"Para","c":[{"t":"Str","c":"b"}]}]}]]}]',
  },
  {
    rule: 'L7',
    title: 'adjacent ordered lists with the same delimiter join',
    tree: doc(ol(1, 'period', false, li(p('a'))), ol(5, 'period', false, li(p('b')))),
    normal: 'ol1.*(li(p("a")) li(p("b")))',
    output: '1. a\n\n2. b\n',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Para","c":[{"t":"Str","c":"a"}]}],[{"t":"Para","c":[{"t":"Str","c":"b"}]}]]]}]',
  },
  {
    rule: 'L7',
    title: 'adjacent ordered lists with different delimiters stay',
    tree: doc(ol(1, 'period', false, li(p('a'))), ol(1, 'paren', false, li(p('b')))),
    normal: 'ol1.(li(p("a"))) ol1)(li(p("b")))',
    output: '1. a\n\n1) b\n',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]},{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"OneParen"}],[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]}]',
  },
  {
    rule: 'L8',
    title: 'a first block that is not a paragraph is on the marker line',
    tree: doc(ul(false, li(codeBlock('r', 'x')), li(quote(p('a'))))),
    normal: 'ul(li(code(r)"x") li(quote(p("a"))))',
    output: '- ```r\n  x\n  ```\n- > a\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"CodeBlock","c":[["",["r"],[]],"x"]}],[{"t":"BlockQuote","c":[{"t":"Para","c":[{"t":"Str","c":"a"}]}]}]]}]',
  },
  {
    rule: '10.5',
    title: 'the fence is longer than a backtick run at a line start in the value',
    tree: doc(codeBlock(null, 'a\n   ````b\n```')),
    normal: 'code()"a\\n   ````b\\n```"',
    output: '`````\na\n   ````b\n```\n`````\n',
    pandoc: '[{"t":"CodeBlock","c":[["",[],[]],"a\\n   ````b\\n```"]}]',
  },
  {
    rule: '10.5',
    title: 'a backtick run that is not at a line start does not change the fence',
    tree: doc(codeBlock(null, 'a `````')),
    normal: 'code()"a `````"',
    output: '```\na `````\n```\n',
    pandoc: '[{"t":"CodeBlock","c":[["",[],[]],"a `````"]}]',
  },
  {
    rule: '10.5',
    title: 'an empty value gives two fences',
    tree: doc(codeBlock('py', '')),
    normal: 'code(py)""',
    output: '```py\n```\n',
    pandoc: '[{"t":"CodeBlock","c":[["",["py"],[]],""]}]',
  },
  {
    rule: '10.5',
    title: 'the value lines get the container prefix',
    tree: doc(quote(codeBlock(null, 'a\n\nb')), ul(false, li(p('x'), codeBlock(null, 'c\n\nd')))),
    normal: 'quote(code()"a\\n\\nb") ul(li(p("x") code()"c\\n\\nd"))',
    output: '> ```\n> a\n>\n> b\n> ```\n\n- x\n  ```\n  c\n\n  d\n  ```\n',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"CodeBlock","c":[["",[],[]],"a\\n\\nb"]}]},{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"x"}]},{"t":"CodeBlock","c":[["",[],[]],"c\\n\\nd"]}]]}]',
  },
  {
    rule: '10.6',
    title: 'a definition that starts with a paragraph has it on the label line',
    tree: doc(p('a', fnref('1')), fn('1', p('b'), p('c', br(), 'd'))),
    normal: 'p("a" fnref[1]) fn[1](p("b") p("c" br "d"))',
    output: 'a[^1]\n\n[^1]: b\n\n    c\\\n    d\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"b"}]},{"t":"Para","c":[{"t":"Str","c":"c"},{"t":"LineBreak"},{"t":"Str","c":"d"}]}]}]}]',
  },
  {
    rule: '10.6',
    title: 'a definition that starts with another block has the label alone on a line',
    tree: doc(p('a', fnref('1')), fn('1', codeBlock(null, 'x'), p('b'))),
    normal: 'p("a" fnref[1]) fn[1](code()"x" p("b"))',
    output: 'a[^1]\n\n[^1]:\n    ```\n    x\n    ```\n\n    b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"CodeBlock","c":[["",[],[]],"x"]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]}]}]',
  },
  {
    rule: '10.6',
    title: 'an empty definition is the label only',
    tree: doc(p('a', fnref('1')), fn('1')),
    normal: 'p("a" fnref[1]) fn[1]()',
    output: 'a[^1]\n\n[^1]:\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[]}]}]',
  },
  {
    rule: '10.7',
    title: 'each row has pipes and the delimiter row follows the header',
    tree: doc(
      table(
        ['left', 'center', 'right', null],
        null,
        row(['a'], ['b'], ['c'], ['d']),
        row([], ['e'], [], []),
      ),
    ),
    normal:
      'table[lcr-](row(cell("a") cell("b") cell("c") cell("d")) row(cell() cell("e") cell() cell()))',
    output: '| a | b | c | d |\n| :-- | :-: | --: | --- |\n|  | e |  |  |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignLeft"},{"t":"ColWidthDefault"}],[{"t":"AlignCenter"},{"t":"ColWidthDefault"}],[{"t":"AlignRight"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"c"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"d"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"e"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[]],[["",[],[]],{"t":"AlignDefault"},1,1,[]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: '10.7',
    title: 'a table with widths gets delimiter cells with the same ratios',
    tree: doc(table([null, 'center'], [1, 3], row(['a'], ['b']), row(['c'], ['d']))),
    normal: 'table[-c;1.000,3.000](row(cell("a") cell("b")) row(cell("c") cell("d")))',
    output:
      '| a | b |\n| ------------------ | :----------------------------------------------------: |\n| c | d |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidth","c":0.25}],[{"t":"AlignCenter"},{"t":"ColWidth","c":0.75}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"c"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"d"}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: '10.7',
    title: 'a pipe in a cell gets a backslash, but not in code',
    tree: doc(table([null], null, row(['a|b ', code('c|d'), ' ', link('/x|y', 'p|q', 'z')]))),
    normal: 'table[-](row(cell("a|b " code"c|d" " " link<"/x|y" "p|q">("z"))))',
    output: '| a\\|b `c|d` [z](/x\\|y "p\\|q") |\n| --- |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a|b"},{"t":"Space"},{"t":"Code","c":[["",[],[]],"c|d"]},{"t":"Space"},{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"z"}],["/x%7Cy","p|q"]]}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: '10.8',
    title: 'a bracketed group has the items with semicolons',
    tree: doc(p(cite('bracketed', item('a', 'see', ', p. 3'), item('-b')))),
    normal: 'p(cite.b("see" @a ", p. 3"; -@b))',
    output: '[see @a, p. 3; -@b]\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[{"t":"Str","c":"see"}],"citationSuffix":[{"t":"Str","c":","},{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3"}],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0},{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"SuppressAuthor"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[see"},{"t":"Space"},{"t":"Str","c":"@a,"},{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3;"},{"t":"Space"},{"t":"Str","c":"-@b]"}]]}]}]',
  },
  {
    rule: '10.8',
    title: 'a textual group with one item and no suffix has no brackets',
    tree: doc(p(cite('textual', item('-a')), ' says')),
    normal: 'p(cite.t(-@a) " says")',
    output: '-@a says\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"SuppressAuthor"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Space"},{"t":"Str","c":"says"}]}]',
  },
  {
    rule: '10.8',
    title: 'a textual group with a suffix has the suffix in brackets',
    tree: doc(p(cite('textual', item('a', '', 'p. 3')), ' says')),
    normal: 'p(cite.t(@a "p. 3") " says")',
    output: '@a [p. 3] says\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3"}],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"},{"t":"Space"},{"t":"Str","c":"[p."},{"t":"Space"},{"t":"Str","c":"3]"}]]},{"t":"Space"},{"t":"Str","c":"says"}]}]',
  },
  {
    rule: '10.8',
    title: 'a textual group with more items has them in brackets',
    tree: doc(p(cite('textual', item('a'), item('b', 'and')))),
    normal: 'p(cite.t(@a; "and" @b))',
    output: '@a [and @b]\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0},{"citationId":"b","citationPrefix":[{"t":"Str","c":"and"}],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"},{"t":"Space"},{"t":"Str","c":"[and"},{"t":"Space"},{"t":"Str","c":"@b]"}]]}]}]',
  },
  {
    rule: '10.8',
    title: 'a key that the bare grammar does not read gets braces',
    tree: doc(p(cite('textual', item('a')), '.5 and ', cite('textual', item('b.')), ' x')),
    normal: 'p(cite.t(@a) ".5 and " cite.t(@b.) " x")',
    output: '@{a}.5 and @{b.} x\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Str","c":".5"},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Cite","c":[[{"citationId":"b.","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":2,"citationHash":0}],[{"t":"Str","c":"@b."}]]},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: '10.8',
    title: 'a key that looks like an example list label gets braces',
    tree: doc(p(cite('textual', item('smith2020')), '. We found')),
    normal: 'p(cite.t(@smith2020) ". We found")',
    output: '@{smith2020}. We found\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"smith2020","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@smith2020"}]]},{"t":"Str","c":"."},{"t":"Space"},{"t":"Str","c":"We"},{"t":"Space"},{"t":"Str","c":"found"}]}]',
  },
  {
    rule: '10.8',
    title: 'a textual group and a bracketed group have a character reference between them',
    tree: doc(p(cite('textual', item('a')), ' ', cite('bracketed', item('b')))),
    normal: 'p(cite.t(@a) " " cite.b(@b))',
    output: '@a&#32;[@b]\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Str","c":" "},{"t":"Cite","c":[[{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":2,"citationHash":0}],[{"t":"Str","c":"[@b]"}]]}]}]',
  },
  {
    rule: '10.9',
    title: 'each line of a raw block gets the container prefix',
    tree: doc(quote(rawBlock('tex-block', '\\begin{x}\n\na\n\\end{x}'))),
    normal: 'quote(raw:tex-block"\\\\begin{x}\\n\\na\\n\\\\end{x}")',
    output: '> \\begin{x}\n>\n> a\n> \\end{x}\n',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"RawBlock","c":["tex","\\\\begin{x}\\n\\na\\n\\\\end{x}"]}]}]',
  },
  {
    rule: '10.9',
    title: 'a line end in a raw inline gets the item indentation',
    tree: doc(
      ul(
        false,
        li(
          p(
            'a ',
            rawInline('html-inline', '<span\nclass="x">'),
            'b',
            rawInline('html-inline', '</span>'),
          ),
        ),
      ),
    ),
    normal: 'ul(li(p("a " raw:html-inline"<span\\nclass=\\"x\\">" "b" raw:html-inline"</span>")))',
    output: '- a <span\n  class="x">b</span>\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"RawInline","c":["html","<span\\nclass=\\"x\\">"]},{"t":"Str","c":"b"},{"t":"RawInline","c":["html","</span>"]}]}]]}]',
  },
  {
    rule: '10.9',
    title: 'the writer does not escape a raw value',
    tree: doc(p(rawInline('tex-inline', '\\cite{a_b}'), ' ', rawInline('strikeout', '~~*a*~~'))),
    normal: 'p(raw:tex-inline"\\\\cite{a_b}" " " raw:strikeout"~~*a*~~")',
    output: '\\cite{a_b} ~~*a*~~\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"RawInline","c":["tex","\\\\cite{a_b}"]},{"t":"Space"},{"t":"Strikeout","c":[{"t":"Emph","c":[{"t":"Str","c":"a"}]}]}]}]',
  },
  {
    rule: '10.1',
    title: 'the writer writes the canonical form of parsed text',
    tree: parseMarkdown('# A\n\nSome *b* and __c__ text\nwith _d_.\n\n* x\n* y\n\n---\n'),
    normal:
      'h1("A") p("Some " em("b") " and " strong("c") " text with " em("d") ".") ul(li(p("x")) li(p("y"))) hr',
    output: '# A\n\nSome *b* and **c** text with *d*.\n\n- x\n- y\n\n***\n',
    pandoc:
      '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"A"}]]},{"t":"Para","c":[{"t":"Str","c":"Some"},{"t":"Space"},{"t":"Emph","c":[{"t":"Str","c":"b"}]},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Strong","c":[{"t":"Str","c":"c"}]},{"t":"Space"},{"t":"Str","c":"text"},{"t":"Space"},{"t":"Str","c":"with"},{"t":"Space"},{"t":"Emph","c":[{"t":"Str","c":"d"}]},{"t":"Str","c":"."}]},{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"x"}]}],[{"t":"Plain","c":[{"t":"Str","c":"y"}]}]]},{"t":"HorizontalRule"}]',
  },
];

const CHECK_CASES: CheckCase[] = [
  {
    rule: '10.11',
    title: 'a prefix with a semicolon breaks the group',
    tree: doc(p(cite('bracketed', item('a', 'x;')))),
    normal: 'p(cite.b("x;" @a))',
    problems: [{ code: 'affix-breaks-group', path: [0] }],
  },
  {
    rule: '10.11',
    title: 'a nested ordered list that does not start at 1 is not writable',
    tree: doc(ul(false, li(p('a'), ol(2, 'period', false, li(p('b')))))),
    normal: 'ul*(li(p("a") ol2.(li(p("b")))))',
    problems: [{ code: 'block-not-writable', path: [0, 0, 1] }],
  },
  {
    rule: '10.11',
    title: 'a key with a space is not valid',
    tree: doc(p(cite('bracketed', item('a b')))),
    normal: 'p(cite.b(@a b))',
    problems: [{ code: 'citation-key-invalid', path: [0, 0] }],
  },
  {
    rule: '10.11',
    title: 'a code language with a space is not valid',
    tree: doc(codeBlock('a b', 'x')),
    normal: 'code(a b)"x"',
    problems: [{ code: 'code-language-invalid', path: [0] }],
  },
  {
    rule: '10.11',
    title: 'a citation group with no items is empty',
    tree: doc(p(cite('bracketed'))),
    normal: 'p(cite.b())',
    problems: [{ code: 'empty-group', path: [0, 0] }],
  },
  {
    rule: '10.11',
    title: 'inline content that parses back to other runs is not writable',
    tree: doc(p('a\u0000b')),
    normal: 'p("a\\u0000b")',
    problems: [{ code: 'inline-not-writable', path: [0] }],
  },
  {
    rule: '10.11',
    title: 'math with a dollar sign at the end is not valid',
    tree: doc(p(math('a$'))),
    normal: 'p($"a$")',
    problems: [{ code: 'math-tex-invalid', path: [0] }],
  },
  {
    rule: '10.11',
    title: 'a raw block that parses back to other blocks is not valid',
    tree: doc(rawBlock('html-block', 'a\n\nb')),
    normal: 'raw:html-block"a\\n\\nb"',
    problems: [{ code: 'raw-value-invalid', path: [0] }],
  },
  {
    rule: '10.11',
    title: 'a row with more cells than the alignment list is not a correct table',
    tree: doc(table([null], null, row(['a'], ['b']))),
    normal: 'table[-](row(cell("a") cell("b")))',
    problems: [{ code: 'table-shape', path: [0] }],
  },
  {
    rule: '10.11',
    title: 'the first item of a textual group cannot have a prefix',
    tree: doc(p(cite('textual', item('a', 'see')))),
    normal: 'p(cite.t("see" @a))',
    problems: [{ code: 'textual-prefix', path: [0, 0] }],
  },
];

describe('canonical writer (Sections 9 and 10)', () => {
  for (const item of WRITE_CASES) {
    it(`${item.rule}: ${item.title}`, () => {
      expect(treeText(normalizeMarkdownTree(item.tree))).toBe(item.normal);
      const output = writeMarkdown(item.tree);
      expect(output).toBe(item.output);
      const again = parseMarkdown(output);
      expect(semanticTree(again)).toEqual(semanticTree(item.tree));
      expect(writeMarkdown(again)).toBe(output);
      expect(agreesWithPandoc(item.tree, item.pandoc)).toBe(true);
    });
  }
});

describe('checkMarkdownTree (Section 10.11)', () => {
  for (const item of CHECK_CASES) {
    it(`${item.rule}: ${item.title}`, () => {
      expect(treeText(normalizeMarkdownTree(item.tree))).toBe(item.normal);
      const problems = checkMarkdownTree(item.tree).map(({ code, path }) => ({ code, path }));
      expect(problems).toEqual(item.problems);
      expect(() => writeMarkdown(item.tree)).toThrow(MarkdownTreeError);
    });
  }

  it('10.11: a tree from parseMarkdown has no problem', () => {
    const tree = parseMarkdown(
      '# A\n\n- [@a, p. 3] and $x$\n\n| a |\n|---|\n| `b` |\n\n<div>\n\nc\n\n</div>\n',
    );
    expect(checkMarkdownTree(tree)).toEqual([]);
  });

  it('10.11: the error of writeMarkdown contains the problems', () => {
    const tree = doc(p(cite('bracketed')));
    let error: unknown = null;
    try {
      writeMarkdown(tree);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(MarkdownTreeError);
    expect((error as MarkdownTreeError).problems.map((problem) => problem.code)).toEqual([
      'empty-group',
    ]);
  });
});

describe('normalizeMarkdownTree and semanticTree (Sections 6.2 and 9.2)', () => {
  it('6.2: normalizeMarkdownTree does not change the input', () => {
    const tree = doc(p(' a\nb ', em(' c ')), ul(false), fn('x', p('d')), p('e', fnref('x')));
    const copy = structuredClone(tree);
    normalizeMarkdownTree(tree);
    expect(tree).toEqual(copy);
  });

  it('9.2: the marks of a run are in schema order', () => {
    const one = semanticTree(parseMarkdown('***a***\n'));
    const two = semanticTree(parseMarkdown('**_a_**\n'));
    expect(one).toEqual(two);
    expect(one.blocks[0]).toEqual({
      kind: 'paragraph',
      content: [{ kind: 'text', text: 'a', marks: [{ type: 'bold' }, { type: 'italic' }] }],
    });
  });

  it('9.2: footnote references become numbers and the definitions go to the footnote list', () => {
    const tree = semanticTree(parseMarkdown('a[^z] b[^y]\n\n[^y]: second\n\n[^z]: first\n'));
    expect(tree.blocks).toHaveLength(1);
    expect(tree.blocks[0]).toEqual({
      kind: 'paragraph',
      content: [
        { kind: 'text', text: 'a', marks: [] },
        { kind: 'footnote', number: 1, marks: [] },
        { kind: 'text', text: ' b', marks: [] },
        { kind: 'footnote', number: 2, marks: [] },
      ],
    });
    expect(tree.footnotes).toEqual([
      [{ kind: 'paragraph', content: [{ kind: 'text', text: 'first', marks: [] }] }],
      [{ kind: 'paragraph', content: [{ kind: 'text', text: 'second', marks: [] }] }],
    ]);
  });

  it('9.2: the semantic tree divides the column widths by their greatest common divisor', () => {
    const tree = semanticTree(doc(table([null, null], [40, 60], row(['a'], ['b']))));
    expect(tree.blocks[0]).toMatchObject({ kind: 'table', columnWidths: [2, 3] });
  });

  it('9.2: the semantic tree has no positions', () => {
    const text = JSON.stringify(semanticTree(parseMarkdown('# a\n\n> b *c*\n')));
    expect(text).not.toContain('position');
  });
});

describe('runs (Section 9.3)', () => {
  const bold = { type: 'bold' } as const;
  const italic = { type: 'italic' } as const;
  const linkMark = { type: 'link', url: '/u', title: null } as const;

  it('N3: inline content becomes runs with the marks in schema order', () => {
    const children = parseMarkdown('**a *b*** [x `c`](/u)\n').children[0];
    if (children?.type !== 'paragraph') throw new Error('The first block is not a paragraph.');
    expect(inlineToRuns(children.children)).toEqual([
      { kind: 'text', text: 'a ', marks: [bold] },
      { kind: 'text', text: 'b', marks: [bold, italic] },
      { kind: 'text', text: ' ', marks: [] },
      { kind: 'text', text: 'x ', marks: [linkMark] },
      { kind: 'text', text: 'c', marks: [linkMark, { type: 'code' }] },
    ]);
  });

  it('9.3: a mark that continues over more runs is outside', () => {
    const runs: MdRun[] = [
      { kind: 'text', text: 'a', marks: [italic] },
      { kind: 'text', text: 'b', marks: [bold, italic] },
      { kind: 'text', text: 'c', marks: [bold, italic] },
      { kind: 'text', text: 'd', marks: [bold] },
    ];
    expect(inlinesText(runsToInline(runs))).toBe('em("a" strong("bc")) strong("d")');
  });

  it('9.3: with the same length, the order is link, bold, italic', () => {
    const runs: MdRun[] = [{ kind: 'text', text: 'a', marks: [linkMark, bold, italic] }];
    expect(inlinesText(runsToInline(runs))).toBe('link<"/u">(strong(em("a")))');
  });

  it('9.3: a code mark makes inline code in the open marks', () => {
    const runs: MdRun[] = [
      { kind: 'text', text: 'a', marks: [bold] },
      { kind: 'text', text: 'b', marks: [bold, { type: 'code' }] },
    ];
    expect(inlinesText(runsToInline(runs))).toBe('strong("a" code"b")');
  });

  it('9.3: an atom run becomes its node in the open marks', () => {
    const runs: MdRun[] = [
      { kind: 'atom', node: { type: 'inlineMath', value: 'x' }, marks: [italic] },
      { kind: 'text', text: 'a', marks: [italic] },
    ];
    expect(inlinesText(runsToInline(runs))).toBe('em($"x" "a")');
  });

  it('9.3: runs to nodes and nodes to runs give the same runs', () => {
    const paragraph = parseMarkdown('*a **b** [c](/u "t")* `d` $e$ [@f]\n').children[0];
    if (paragraph?.type !== 'paragraph') throw new Error('The first block is not a paragraph.');
    const runs = inlineToRuns(paragraph.children);
    expect(inlineToRuns(runsToInline(runs))).toEqual(runs);
  });
});

describe('files (Section 10.10)', () => {
  it('10.10: the front matter, a blank line and the body', () => {
    const output = writeMarkdownFile({ frontMatter: '---\na: 1\n---\n', tree: doc(p('b')) });
    expect(output).toBe('---\na: 1\n---\n\nb\n');
  });

  it('10.10: front matter and an empty body give the front matter only', () => {
    expect(writeMarkdownFile({ frontMatter: '---\na: 1\n---\n', tree: doc() })).toBe(
      '---\na: 1\n---\n',
    );
  });

  it('10.10: the writer adds a line end to front matter with no line end', () => {
    expect(writeMarkdownFile({ frontMatter: '---\na: 1\n---', tree: doc(p('b')) })).toBe(
      '---\na: 1\n---\n\nb\n',
    );
  });

  it('10.10: no front matter gives the body', () => {
    expect(writeMarkdownFile({ frontMatter: null, tree: doc(p('b')) })).toBe('b\n');
  });

  it('10.10: a read and a write keep the front matter bytes', () => {
    const text = '---\ntitle:   "x"   # note\n---\n\nSome *text*.\n';
    const file = readMarkdownFile(text);
    expect(writeMarkdownFile(file)).toBe(text);
  });

  it('10.1: the output of the writer has no tab that the tree does not have', () => {
    const output = writeMarkdown(
      doc(p(t('a'), em('b')), ul(false, li(p('c'), ul(false, li(p('d')))))),
    );
    expect(output).not.toContain('\t');
    expect(output.split('\n').every((line) => !/[ \t]$/.test(line))).toBe(true);
  });

  it('10.1: the output ends with one line end', () => {
    const output = writeMarkdown(doc(p('a'), codeBlock(null, 'b\n'), quote(p('c'), hr())));
    expect(output.endsWith('\n')).toBe(true);
    expect(output.endsWith('\n\n')).toBe(false);
  });
});

describe('the builder of the test trees', () => {
  it('makes the same tree as the parser for simple text', () => {
    const built = semanticTree(
      doc(
        h(1, 'A'),
        p('a ', em('b'), ' ', strong('c'), ' ', code('d'), ' ', math('e'), ' ', dmath('f')),
        ol(1, 'period', false, li(p('g')), li(p('h'))),
        p(
          link('/u', 'T', 'i'),
          ' ',
          cite('textual', item('-j')),
          ' ',
          rawInline('html-inline', '<br>'),
        ),
        rawBlock('html-block', '<div>\nk\n</div>'),
        table(['left'], null, row(['l'])),
        p('m', br(), 'n'),
      ),
    );
    const parsed = semanticTree(
      parseMarkdown(
        '# A\n\na *b* **c** `d` $e$ $$f$$\n\n1. g\n2. h\n\n[i](/u "T") -@j <br>\n\n<div>\nk\n</div>\n\n| l |\n|:--|\n\nm\\\nn\n',
      ),
    );
    expect(built).toEqual(parsed);
  });
});
