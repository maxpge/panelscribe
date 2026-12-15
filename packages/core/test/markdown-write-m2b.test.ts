// Unit tests of the M2b normal form, the M2b canonical writer and the M2b problems of
// checkMarkdownTree (docs/M2B-DESIGN.md Sections 9 and 10).
//
// Each case has a tree (helpers/tree-build.ts) and the short text of its normal form
// (helpers/tree-text.ts). A write case also has the canonical output and the Pandoc JSON blocks of
// the output. The pinned Pandoc 3.14 gave the JSON, with the reader format of the oracle
// (docs/M2B-DESIGN.md Section 12.2): "--sandbox -f
// markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references". The test
// does not run Pandoc. For each write case, the test makes these checks:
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
  semanticTree,
  writeMarkdown,
} from '../src/markdown/index.js';
import type { MdAttributes, MdRoot } from '../src/markdown/types.js';
import { affixParser } from './helpers/markdown-fixtures.js';
import {
  matchBlocks,
  normalizePandoc,
  normalizeTreeForOracle,
  type PandocDocument,
} from './helpers/markdown-oracle.js';
import {
  attrs,
  br,
  cend,
  codeBlock,
  cstart,
  div,
  dmath,
  dmathLabel,
  doc,
  em,
  fn,
  fnref,
  h,
  ha,
  li,
  link,
  ol,
  p,
  quote,
  rawBlock,
  row,
  span,
  t,
  table,
  ul,
} from './helpers/tree-build.js';
import { treeText } from './helpers/tree-text.js';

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
  /** The problem code or the rule ID of Section 10. */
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
    rule: 'N14',
    title: 'the ID "" becomes null and empty classes go',
    tree: doc(p(span({ id: '', classes: ['', 'c'], keyValues: [] }, 'a'))),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}("a"))',
    output: '[a]{.c}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'N14',
    title: 'a line end in a value becomes a space',
    tree: doc(p(span(attrs('k=a\nb'), 'x'))),
    normal: 'p(span{"id":null,"classes":[],"keyValues":[["k","a b"]]}("x"))',
    output: '[x]{k="a b"}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","a b"]]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'N17',
    title: 'two nested spans with attributes that are equal after N14 give one span',
    tree: doc(p(span(attrs('k=x y'), span(attrs('k=x\ny'), 'a')))),
    normal: 'p(span{"id":null,"classes":[],"keyValues":[["k","x y"]]}("a"))',
    output: '[a]{k="x y"}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","x y"]]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'N14',
    title: 'two equal classes stay',
    tree: doc(p(span(attrs('.c', '.c'), 'x'))),
    normal: 'p(span{"id":null,"classes":["c","c"],"keyValues":[]}("x"))',
    output: '[x]{.c .c}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["c","c"],[]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'N15',
    title: 'a heading with empty attributes loses the attributes',
    tree: doc(ha(2, attrs(), 'a')),
    normal: 'h2("a")',
    output: '## a\n',
    pandoc: '[{"t":"Header","c":[2,["",[],[]],[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: 'N15',
    title: 'display math with empty attributes loses the attributes',
    tree: doc(p({ type: 'displayMath', value: 'x', attributes: attrs() })),
    normal: 'p($$"x")',
    output: '$$ x $$\n',
    pandoc: '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]}]}]',
  },
  {
    rule: 'N15',
    title: 'a div and a span keep empty attributes',
    tree: doc(div(attrs(), p(span(attrs(), 'a')))),
    normal:
      'div{"id":null,"classes":[],"keyValues":[]}(p(span{"id":null,"classes":[],"keyValues":[]}("a")))',
    output: '::: {}\n[a]{}\n:::\n',
    pandoc:
      '[{"t":"Div","c":[["",[],[]],[{"t":"Para","c":[{"t":"Span","c":[["",[],[]],[{"t":"Str","c":"a"}]]}]}]]}]',
  },
  {
    rule: 'N16',
    title: 'a span with no content is an atom',
    tree: doc(p('a', span(attrs('#x')), 'b')),
    normal: 'p("a" span{"id":"x","classes":[],"keyValues":[]}() "b")',
    output: 'a[]{#x}b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Span","c":[["x",[],[]],[]]},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'N16',
    title: 'the text of a comment start is normalized as inline content',
    tree: doc(p(cstart(attrs('.comment-start', 'comment-id=1'), ' a\nb ', em('c')), 'd')),
    normal:
      'p(cstart{"id":null,"classes":["comment-start"],"keyValues":[["comment-id","1"]]}(" a b " em("c")) "d")',
    output: '[ a b *c*]{.comment-start comment-id="1"}d\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["comment-start"],[["comment-id","1"]]],[{"t":"Space"},{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"b"},{"t":"Space"},{"t":"Emph","c":[{"t":"Str","c":"c"}]}]]},{"t":"Str","c":"d"}]}]',
  },
  {
    rule: 'N17',
    title: 'two equal span marks on one text are one mark',
    tree: doc(p(span(attrs('.c'), span(attrs('.c'), 'a')))),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}("a"))',
    output: '[a]{.c}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'N17',
    title: 'adjacent spans with equal attributes join',
    tree: doc(p(span(attrs('.c'), 'a'), span(attrs('.c'), 'b'))),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}("ab"))',
    output: '[ab]{.c}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"ab"}]]}]}]',
  },
  {
    rule: 'N18',
    title: 'spaces at the ends of a span stay in the span',
    tree: doc(p('a', span(attrs('.c'), ' b '), 'c')),
    normal: 'p("a" span{"id":null,"classes":["c"],"keyValues":[]}(" b ") "c")',
    output: 'a[ b ]{.c}c\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Span","c":[["",["c"],[]],[{"t":"Space"},{"t":"Str","c":"b"},{"t":"Space"}]]},{"t":"Str","c":"c"}]}]',
  },
  {
    rule: 'N19',
    title: 'a span mark is outside the other marks with the same length',
    tree: doc(p(em(span(attrs('.c'), 'a')))),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}(em("a")))',
    output: '[*a*]{.c}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Emph","c":[{"t":"Str","c":"a"}]}]]}]}]',
  },
  {
    rule: 'N19',
    title: 'two span marks with the same length keep their order',
    tree: doc(p(span(attrs('.a'), span(attrs('.b'), 'x')))),
    normal:
      'p(span{"id":null,"classes":["a"],"keyValues":[]}(span{"id":null,"classes":["b"],"keyValues":[]}("x")))',
    output: '[[x]{.b}]{.a}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["a"],[]],[{"t":"Span","c":[["",["b"],[]],[{"t":"Str","c":"x"}]]}]]}]}]',
  },
  {
    rule: 'N20',
    title: 'a span at the start of a paragraph keeps its space',
    tree: doc(p(span(attrs('.c'), ' a'), ' b')),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}(" a") " b")',
    output: '[ a]{.c} b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Space"},{"t":"Str","c":"a"}]]},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'N20',
    title: 'a hard break at the end of a span stays',
    tree: doc(p(span(attrs('.c'), 'a', br()), 'b')),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}("a" br) "b")',
    output: '[a\\\n]{.c}b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"a"},{"t":"LineBreak"}]]},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'W19',
    title: 'the order is the ID, the classes, then the pairs',
    tree: doc(p(span({ id: 'x', classes: ['a', 'b'], keyValues: [['k', 'v']] }, 'a'))),
    normal: 'p(span{"id":"x","classes":["a","b"],"keyValues":[["k","v"]]}("a"))',
    output: '[a]{#x .a .b k="v"}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["x",["a","b"],[["k","v"]]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'W19',
    title: 'empty attributes give {}',
    tree: doc(p(span(attrs(), 'a'))),
    normal: 'p(span{"id":null,"classes":[],"keyValues":[]}("a"))',
    output: '[a]{}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",[],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'W20',
    title: 'an ID with "/" is written as id="..."',
    tree: doc(p(span(attrs('#a/b'), 'x'))),
    normal: 'p(span{"id":"a/b","classes":[],"keyValues":[]}("x"))',
    output: '[x]{id="a/b"}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["a/b",[],[]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'W21',
    title: 'a class that is not an identifier is written as class="..."',
    tree: doc(p(span(attrs('.1a', '.b'), 'x'))),
    normal: 'p(span{"id":null,"classes":["1a","b"],"keyValues":[]}("x"))',
    output: '[x]{class="1a" .b}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["1a","b"],[]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'W21',
    title: 'the class unnumbered is .unnumbered',
    tree: doc(ha(1, attrs('.unnumbered'), 'A')),
    normal: 'h1{"id":null,"classes":["unnumbered"],"keyValues":[]}("A")',
    output: '# A {.unnumbered}\n',
    pandoc: '[{"t":"Header","c":[1,["",["unnumbered"],[]],[{"t":"Str","c":"A"}]]}]',
  },
  {
    rule: 'W22',
    title: 'a backslash and a quote in a value get a backslash',
    tree: doc(p(span(attrs('k=a\\b"c'), 'x'))),
    normal: 'p(span{"id":null,"classes":[],"keyValues":[["k","a\\\\b\\"c"]]}("x"))',
    output: '[x]{k="a\\\\b\\"c"}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","a\\\\b\\"c"]]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'W22',
    title: 'white space at the start of a value gets a backslash',
    tree: doc(p(span(attrs('k= a', 'j=\u00a0b'), 'x'))),
    normal: 'p(span{"id":null,"classes":[],"keyValues":[["k"," a"],["j","\u00a0b"]]}("x"))',
    output: '[x]{k="\\ a" j="\\\u00a0b"}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k"," a"],["j","\u00a0b"]]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'W22',
    title: 'an ampersand before a reference form gets a backslash',
    tree: doc(p(span(attrs('k=&amp; & x'), 'x'))),
    normal: 'p(span{"id":null,"classes":[],"keyValues":[["k","&amp; & x"]]}("x"))',
    output: '[x]{k="\\&amp; & x"}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","&amp; & x"]]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'W22',
    title: 'a bar in a value in a table cell gets a backslash',
    tree: doc(table([null], null, row(['a']), row([span(attrs('k=a|b'), 'x')]))),
    normal:
      'table[-](row(cell("a")) row(cell(span{"id":null,"classes":[],"keyValues":[["k","a|b"]]}("x"))))',
    output: '| a |\n| --- |\n| [x]{k="a\\|b"} |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Span","c":[["",[],[["k","a|b"]]],[{"t":"Str","c":"x"}]]}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'W23',
    title: 'the attribute block is on one line',
    tree: doc(p(span(attrs('#x', '.a', '.b', 'k=v', 'j=w'), 'x'))),
    normal: 'p(span{"id":"x","classes":["a","b"],"keyValues":[["k","v"],["j","w"]]}("x"))',
    output: '[x]{#x .a .b k="v" j="w"}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["x",["a","b"],[["k","v"],["j","w"]]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'W24',
    title: 'a div with two paragraphs',
    tree: doc(div(attrs('.note'), p('a'), p('b'))),
    normal: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a") p("b"))',
    output: '::: note\na\n\nb\n:::\n',
    pandoc:
      '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'W25',
    title: 'the outer fence of nested divs has more colons',
    tree: doc(div(attrs('.a'), div(attrs('.b'), p('x')), p('y'))),
    normal:
      'div{"id":null,"classes":["a"],"keyValues":[]}(div{"id":null,"classes":["b"],"keyValues":[]}(p("x")) p("y"))',
    output: ':::: a\n::: b\nx\n:::\n\ny\n::::\n',
    pandoc:
      '[{"t":"Div","c":[["",["a"],[]],[{"t":"Div","c":[["",["b"],[]],[{"t":"Para","c":[{"t":"Str","c":"x"}]}]]},{"t":"Para","c":[{"t":"Str","c":"y"}]}]]}]',
  },
  {
    rule: 'W25',
    title: 'a div in a block quote does not count for the height',
    tree: doc(div(attrs('.a'), quote(div(attrs('.b'), p('x'))))),
    normal:
      'div{"id":null,"classes":["a"],"keyValues":[]}(quote(div{"id":null,"classes":["b"],"keyValues":[]}(p("x"))))',
    output: '::: a\n> ::: b\n> x\n> :::\n:::\n',
    pandoc:
      '[{"t":"Div","c":[["",["a"],[]],[{"t":"BlockQuote","c":[{"t":"Div","c":[["",["b"],[]],[{"t":"Para","c":[{"t":"Str","c":"x"}]}]]}]}]]}]',
  },
  {
    rule: 'W26',
    title: 'one identifier class gives the name form',
    tree: doc(div(attrs('.box'), p('a'))),
    normal: 'div{"id":null,"classes":["box"],"keyValues":[]}(p("a"))',
    output: '::: box\na\n:::\n',
    pandoc: '[{"t":"Div","c":[["",["box"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'W26',
    title: 'an ID gives the attribute block',
    tree: doc(div(attrs('#box:terms', '.box'), p('a'))),
    normal: 'div{"id":"box:terms","classes":["box"],"keyValues":[]}(p("a"))',
    output: '::: {#box:terms .box}\na\n:::\n',
    pandoc: '[{"t":"Div","c":[["box:terms",["box"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'W26',
    title: 'a pair gives the attribute block',
    tree: doc(div(attrs('.panel', 'ref=volume'), p('a'))),
    normal: 'div{"id":null,"classes":["panel"],"keyValues":[["ref","volume"]]}(p("a"))',
    output: '::: {.panel ref="volume"}\na\n:::\n',
    pandoc:
      '[{"t":"Div","c":[["",["panel"],[["ref","volume"]]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'W26',
    title: 'empty attributes give {}',
    tree: doc(div(attrs(), p('a'))),
    normal: 'div{"id":null,"classes":[],"keyValues":[]}(p("a"))',
    output: '::: {}\na\n:::\n',
    pandoc: '[{"t":"Div","c":[["",[],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'W27',
    title: 'a blank line before the closing fence after a raw block',
    tree: doc(div(attrs('.a'), rawBlock('html-block', '<div>\nx'))),
    normal: 'div{"id":null,"classes":["a"],"keyValues":[]}(raw:html-block"<div>\\nx")',
    output: '::: a\n<div>\nx\n\n:::\n',
    pandoc:
      '[{"t":"Div","c":[["",["a"],[]],[{"t":"RawBlock","c":["html","<div>"]},{"t":"Para","c":[{"t":"Str","c":"x"}]},{"t":"Para","c":[{"t":"Str","c":":::"}]}]]}]',
  },
  {
    rule: 'W28',
    title: 'a div with no blocks',
    tree: doc(div(attrs('.a'))),
    normal: 'div{"id":null,"classes":["a"],"keyValues":[]}()',
    output: '::: a\n:::\n',
    pandoc: '[{"t":"Div","c":[["",["a"],[]],[]]}]',
  },
  {
    rule: 'W24',
    title: 'a div in a list item',
    tree: doc(ul(false, li(div(attrs('.a'), p('x'))))),
    normal: 'ul(li(div{"id":null,"classes":["a"],"keyValues":[]}(p("x"))))',
    output: '- ::: a\n  x\n  :::\n',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Div","c":[["",["a"],[]],[{"t":"Para","c":[{"t":"Str","c":"x"}]}]]}]]}]',
  },
  {
    rule: 'W24',
    title: 'a div in a block quote',
    tree: doc(quote(div(attrs('.a'), p('x')))),
    normal: 'quote(div{"id":null,"classes":["a"],"keyValues":[]}(p("x")))',
    output: '> ::: a\n> x\n> :::\n',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"Div","c":[["",["a"],[]],[{"t":"Para","c":[{"t":"Str","c":"x"}]}]]}]}]',
  },
  {
    rule: 'W24',
    title: 'a div in a footnote definition',
    tree: doc(p('a', fnref('1')), fn('1', div(attrs('.a'), p('x')))),
    normal: 'p("a" fnref[1]) fn[1](div{"id":null,"classes":["a"],"keyValues":[]}(p("x")))',
    output: 'a[^1]\n\n[^1]:\n    ::: a\n    x\n    :::\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Div","c":[["",["a"],[]],[{"t":"Para","c":[{"t":"Str","c":"x"}]}]]}]}]}]',
  },
  {
    rule: 'W29',
    title: 'a span',
    tree: doc(p('a ', span(attrs('.c'), 'b'), ' d')),
    normal: 'p("a " span{"id":null,"classes":["c"],"keyValues":[]}("b") " d")',
    output: 'a [b]{.c} d\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"b"}]]},{"t":"Space"},{"t":"Str","c":"d"}]}]',
  },
  {
    rule: 'W29',
    title: 'an empty span',
    tree: doc(p('a', span(attrs('#fig:a')), 'b')),
    normal: 'p("a" span{"id":"fig:a","classes":[],"keyValues":[]}() "b")',
    output: 'a[]{#fig:a}b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Span","c":[["fig:a",[],[]],[]]},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'W29',
    title: 'a comment start and a comment end',
    tree: doc(
      p(
        'a',
        cstart(attrs('.comment-start', 'comment-id=1', 'author=A'), 'Check.'),
        'b',
        cend(attrs('.comment-end', 'comment-id=1')),
      ),
    ),
    normal:
      'p("a" cstart{"id":null,"classes":["comment-start"],"keyValues":[["comment-id","1"],["author","A"]]}("Check.") "b" cend{"id":null,"classes":["comment-end"],"keyValues":[["comment-id","1"]]})',
    output: 'a[Check.]{.comment-start comment-id="1" author="A"}b[]{.comment-end comment-id="1"}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Span","c":[["",["comment-start"],[["comment-id","1"],["author","A"]]],[{"t":"Str","c":"Check."}]]},{"t":"Str","c":"b"},{"t":"Span","c":[["",["comment-end"],[["comment-id","1"]]],[]]}]}]',
  },
  {
    rule: 'W29',
    title: 'a span in a table cell',
    tree: doc(table([null], null, row(['a']), row([span(attrs('.c'), 'x')]))),
    normal:
      'table[-](row(cell("a")) row(cell(span{"id":null,"classes":["c"],"keyValues":[]}("x"))))',
    output: '| a |\n| --- |\n| [x]{.c} |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"x"}]]}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'W33',
    title: 'a span in a link with the same length is outside the link',
    tree: doc(p(link('u', null, span(attrs('.c'), 'a\nb')))),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}(link<"u">("a b")))',
    output: '[[a b](u)]{.c}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"b"}],["u",""]]}]]}]}]',
  },
  {
    rule: 'W30',
    title: 'heading attributes after the content',
    tree: doc(ha(2, attrs('#sec:imaging'), 'Imaging')),
    normal: 'h2{"id":"sec:imaging","classes":[],"keyValues":[]}("Imaging")',
    output: '## Imaging {#sec:imaging}\n',
    pandoc: '[{"t":"Header","c":[2,["sec:imaging",[],[]],[{"t":"Str","c":"Imaging"}]]}]',
  },
  {
    rule: 'W30',
    title: 'an empty heading with attributes',
    tree: doc(ha(2, attrs('#a'))),
    normal: 'h2{"id":"a","classes":[],"keyValues":[]}()',
    output: '## {#a}\n',
    pandoc: '[{"t":"Header","c":[2,["a",[],[]],[]]}]',
  },
  {
    rule: 'W30',
    title: 'a number sign at the end of a heading with attributes gets a backslash',
    tree: doc(ha(2, attrs('#a'), 'C#')),
    normal: 'h2{"id":"a","classes":[],"keyValues":[]}("C#")',
    output: '## C\\# {#a}\n',
    pandoc: '[{"t":"Header","c":[2,["a",[],[]],[{"t":"Str","c":"C#"}]]}]',
  },
  {
    rule: 'W31',
    title: 'a heading that ends with a labeled equation gets {}',
    tree: doc(h(1, 'a ', dmathLabel('x', 'eq:a'))),
    normal: 'h1("a " $${"id":"eq:a","classes":[],"keyValues":[]}"x")',
    output: '# a $$ x $$ {#eq:a} {}\n',
    pandoc:
      '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}"}]]}]',
  },
  {
    rule: 'W31',
    title: 'a heading with attributes and a labeled equation',
    tree: doc(ha(1, attrs('#sec:a'), 'a ', dmathLabel('x', 'eq:a'))),
    normal:
      'h1{"id":"sec:a","classes":[],"keyValues":[]}("a " $${"id":"eq:a","classes":[],"keyValues":[]}"x")',
    output: '# a $$ x $$ {#eq:a} {#sec:a}\n',
    pandoc:
      '[{"t":"Header","c":[1,["sec:a",[],[]],[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}"}]]}]',
  },
  {
    rule: 'W32',
    title: 'a label after display math',
    tree: doc(p('a ', dmathLabel('x', 'eq:model'), ' b')),
    normal: 'p("a " $${"id":"eq:model","classes":[],"keyValues":[]}"x" " b")',
    output: 'a $$ x $$ {#eq:model} b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:model}"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'W32',
    title: 'a label at the end of a paragraph',
    tree: doc(p(dmathLabel('x', 'eq:a'))),
    normal: 'p($${"id":"eq:a","classes":[],"keyValues":[]}"x")',
    output: '$$ x $$ {#eq:a}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}"}]}]',
  },
  {
    rule: 'W32',
    title: 'a label before a hard break',
    tree: doc(p(dmathLabel('x', 'eq:a'), br(), 'b')),
    normal: 'p($${"id":"eq:a","classes":[],"keyValues":[]}"x" br "b")',
    output: '$$ x $$ {#eq:a}\\\nb\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}"},{"t":"LineBreak"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'W33',
    title: 'a span outside emphasis',
    tree: doc(p(span(attrs('.c'), em('a')))),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}(em("a")))',
    output: '[*a*]{.c}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Emph","c":[{"t":"Str","c":"a"}]}]]}]}]',
  },
  {
    rule: 'W33',
    title: 'a span outside a link',
    tree: doc(p(span(attrs('.c'), link('u', null, 'a')))),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}(link<"u">("a")))',
    output: '[[a](u)]{.c}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"a"}],["u",""]]}]]}]}]',
  },
  {
    rule: 'W35',
    title: 'a bracket in a link destination in a span gets a backslash',
    tree: doc(p(span(attrs('.c'), link('https://example.org/a]b', null, 'x')), ' y.')),
    normal:
      'p(span{"id":null,"classes":["c"],"keyValues":[]}(link<"https://example.org/a]b">("x")) " y.")',
    output: '[[x](https://example.org/a\\]b)]{.c} y.\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["https://example.org/a%5Db",""]]}]]},{"t":"Space"},{"t":"Str","c":"y."}]}]',
  },
  {
    rule: 'W35',
    title: 'a bracket in a link destination in the text of a comment start gets a backslash',
    tree: doc(
      p(
        'Growth ',
        cstart(
          attrs('.comment-start', 'comment-id=0', 'author=Ada'),
          'See ',
          link('https://example.org/t?col=a]', null, 'table'),
          '.',
        ),
        'slowed',
        cend(attrs('.comment-end', 'comment-id=0')),
        '.',
      ),
    ),
    normal:
      'p("Growth " cstart{"id":null,"classes":["comment-start"],"keyValues":[["comment-id","0"],["author","Ada"]]}("See " link<"https://example.org/t?col=a]">("table") ".") "slowed" cend{"id":null,"classes":["comment-end"],"keyValues":[["comment-id","0"]]} ".")',
    output:
      'Growth [See [table](https://example.org/t?col=a\\]).]{.comment-start comment-id="0" author="Ada"}slowed[]{.comment-end comment-id="0"}.\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"Growth"},{"t":"Space"},{"t":"Span","c":[["",["comment-start"],[["comment-id","0"],["author","Ada"]]],[{"t":"Str","c":"See"},{"t":"Space"},{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"table"}],["https://example.org/t?col=a%5D",""]]},{"t":"Str","c":"."}]]},{"t":"Str","c":"slowed"},{"t":"Span","c":[["",["comment-end"],[["comment-id","0"]]],[]]},{"t":"Str","c":"."}]}]',
  },
  {
    rule: 'W35',
    title: 'a bracket in a link title in a span gets a backslash',
    tree: doc(p(span(attrs('.c'), link('https://example.org', 'a]b', 'x')))),
    normal:
      'p(span{"id":null,"classes":["c"],"keyValues":[]}(link<"https://example.org" "a]b">("x")))',
    output: '[[x](https://example.org "a\\]b")]{.c}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["https://example.org","a]b"]]}]]}]}]',
  },
  {
    rule: 'W34',
    title: 'the first item of an ordered list with a code block of a dash line',
    tree: doc(ol(1, 'period', false, li(codeBlock(null, '---\ntitle: a\n---')))),
    normal: 'ol1.(li(code()"---\\ntitle: a\\n---"))',
    output: '1.  ```\n    ---\n    title: a\n    ---\n    ```\n',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"CodeBlock","c":[["",[],[]],"---\\ntitle: a\\n---"]}]]]}]',
  },
  {
    rule: 'W34',
    title: 'an ordered list with a parenthesis and a raw block of a dash line',
    tree: doc(ol(1, 'paren', false, li(rawBlock('html-block', '<div>\n---\n</div>')), li(p('b')))),
    normal: 'ol1)(li(raw:html-block"<div>\\n---\\n</div>") li(p("b")))',
    output: '1)  <div>\n    ---\n    </div>\n2) b\n',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"OneParen"}],[[{"t":"RawBlock","c":["html","<div>"]},{"t":"HorizontalRule"},{"t":"RawBlock","c":["html","</div>"]}],[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]}]',
  },
  {
    rule: 'W34',
    title: 'the first item in a block quote',
    tree: doc(quote(ol(1, 'period', false, li(codeBlock(null, '- -'))))),
    normal: 'quote(ol1.(li(code()"- -")))',
    output: '> 1.  ```\n>     - -\n>     ```\n',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"CodeBlock","c":[["",[],[]],"- -"]}]]]}]}]',
  },
  {
    rule: 'W34',
    title: 'a nested ordered list moves only the inner item',
    tree: doc(ol(1, 'period', false, li(ol(1, 'period', false, li(codeBlock(null, '-')))))),
    normal: 'ol1.(li(ol1.(li(code()"-"))))',
    output: '1. 1.  ```\n       -\n       ```\n',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"CodeBlock","c":[["",[],[]],"-"]}]]]}]]]}]',
  },
  {
    rule: 'W34',
    title: 'a marker of 3 characters needs no change',
    tree: doc(ol(10, 'period', false, li(codeBlock(null, '-')))),
    normal: 'ol10.(li(code()"-"))',
    output: '10. ```\n    -\n    ```\n',
    pandoc:
      '[{"t":"OrderedList","c":[[10,{"t":"Decimal"},{"t":"Period"}],[[{"t":"CodeBlock","c":[["",[],[]],"-"]}]]]}]',
  },
  {
    rule: 'W34',
    title: 'the second item needs no change',
    tree: doc(ol(1, 'period', false, li(p('a')), li(codeBlock(null, '-')))),
    normal: 'ol1.(li(p("a")) li(code()"-"))',
    output: '1. a\n2. ```\n   -\n   ```\n',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}],[{"t":"CodeBlock","c":[["",[],[]],"-"]}]]]}]',
  },
  {
    rule: 'W34',
    title: 'a dash line after a space needs no change',
    tree: doc(ol(1, 'period', false, li(codeBlock(null, ' -')))),
    normal: 'ol1.(li(code()" -"))',
    output: '1. ```\n    -\n   ```\n',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"CodeBlock","c":[["",[],[]]," -"]}]]]}]',
  },
  {
    rule: 'E1',
    title: 'three colons at the start of a paragraph get a backslash',
    tree: doc(p('::: a')),
    normal: 'p("::: a")',
    output: '\\::: a\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":":::"},{"t":"Space"},{"t":"Str","c":"a"}]}]',
  },
  {
    rule: 'E1',
    title: 'three colons at the start of a line in a div get a backslash',
    tree: doc(div(attrs('.a'), p(':::'))),
    normal: 'div{"id":null,"classes":["a"],"keyValues":[]}(p(":::"))',
    output: '::: a\n\\:::\n:::\n',
    pandoc: '[{"t":"Div","c":[["",["a"],[]],[{"t":"Para","c":[{"t":"Str","c":":::"}]}]]}]',
  },
  {
    rule: 'E2',
    title: 'a brace after a span gets a backslash',
    tree: doc(p(span(attrs('.c'), 'a'), '{.d}')),
    normal: 'p(span{"id":null,"classes":["c"],"keyValues":[]}("a") "{.d}")',
    output: '[a]{.c}\\{.d}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"a"}]]},{"t":"Str","c":"{.d}"}]}]',
  },
  {
    rule: 'E2',
    title: 'a brace after a heading text gets a backslash',
    tree: doc(h(2, 'a {#b}')),
    normal: 'h2("a {#b}")',
    output: '## a \\{#b}\n',
    pandoc:
      '[{"t":"Header","c":[2,["",[],[]],[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"{#b}"}]]}]',
  },
  {
    rule: 'E2',
    title: 'a brace after display math gets a backslash',
    tree: doc(p(dmath('x'), ' {#a}')),
    normal: 'p($$"x" " {#a}")',
    output: '$$ x $$ \\{#a}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#a}"}]}]',
  },
  {
    rule: 'E3',
    title: 'brackets in text get a backslash',
    tree: doc(p('[a]{.c}')),
    normal: 'p("[a]{.c}")',
    output: '\\[a\\]\\{.c}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"[a]{.c}"}]}]',
  },
  {
    rule: 'E4',
    title: 'an exclamation mark before a span gets a backslash',
    tree: doc(p('a!', span(attrs('.c'), 'b'))),
    normal: 'p("a!" span{"id":null,"classes":["c"],"keyValues":[]}("b"))',
    output: 'a\\![b]{.c}\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a!"},{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"b"}]]}]}]',
  },
];

const CHECK_CASES: CheckCase[] = [
  {
    rule: 'attributes-invalid',
    title: 'a class with a space',
    tree: doc(p(span({ id: null, classes: ['a b'], keyValues: [] }, 'x'))),
    normal: 'p(span{"id":null,"classes":["a b"],"keyValues":[]}("x"))',
    problems: [{ code: 'attributes-invalid', path: [0, 0] }],
  },
  {
    rule: 'attributes-invalid',
    title: 'a class with U+00A0',
    tree: doc(p(span({ id: null, classes: ['a\u00a0b'], keyValues: [] }, 'x'))),
    normal: 'p(span{"id":null,"classes":["a\u00a0b"],"keyValues":[]}("x"))',
    problems: [{ code: 'attributes-invalid', path: [0, 0] }],
  },
  {
    rule: 'attributes-invalid',
    title: 'a key that is not an identifier',
    tree: doc(p(span({ id: null, classes: [], keyValues: [['1k', 'v']] }, 'x'))),
    normal: 'p(span{"id":null,"classes":[],"keyValues":[["1k","v"]]}("x"))',
    problems: [{ code: 'attributes-invalid', path: [0, 0] }],
  },
  {
    rule: 'attributes-invalid',
    title: 'the key id in the pairs',
    tree: doc(p(span({ id: null, classes: [], keyValues: [['id', 'v']] }, 'x'))),
    normal: 'p(span{"id":null,"classes":[],"keyValues":[["id","v"]]}("x"))',
    problems: [{ code: 'attributes-invalid', path: [0, 0] }],
  },
  {
    rule: 'attributes-invalid',
    title: 'the key class in the pairs',
    tree: doc(div({ id: null, classes: [], keyValues: [['class', 'v']] }, p('x'))),
    normal: 'div{"id":null,"classes":[],"keyValues":[["class","v"]]}(p("x"))',
    problems: [{ code: 'attributes-invalid', path: [0] }],
  },
  {
    rule: 'attributes-invalid',
    title: 'a value that is not a string',
    tree: doc(
      p(span({ id: null, classes: [], keyValues: [['k', 1]] } as unknown as MdAttributes, 'x')),
    ),
    normal: 'p(span{"id":null,"classes":[],"keyValues":[["k",1]]}("x"))',
    problems: [{ code: 'attributes-invalid', path: [0, 0] }],
  },
  {
    rule: 'attributes-invalid',
    title: 'an ID with a line end',
    tree: doc(div({ id: 'a\nb', classes: [], keyValues: [] }, p('x'))),
    normal: 'div{"id":"a\\nb","classes":[],"keyValues":[]}(p("x"))',
    problems: [{ code: 'attributes-invalid', path: [0] }],
  },
  {
    rule: 'attributes-invalid',
    title: 'heading attributes with a class with a tab',
    tree: doc(ha(2, { id: null, classes: ['a\tb'], keyValues: [] }, 'x')),
    normal: 'h2{"id":null,"classes":["a\\tb"],"keyValues":[]}("x")',
    problems: [{ code: 'attributes-invalid', path: [0] }],
  },
  {
    rule: 'attributes-invalid',
    title: 'a comment start with an other class',
    tree: doc(p(cstart(attrs('.comment-start', '.x'), 'a'))),
    normal: 'p(cstart{"id":null,"classes":["comment-start","x"],"keyValues":[]}("a"))',
    problems: [{ code: 'attributes-invalid', path: [0, 0] }],
  },
  {
    rule: 'attributes-invalid',
    title: 'a comment end with no class',
    tree: doc(p('a', cend(attrs('comment-id=1')))),
    normal: 'p("a" cend{"id":null,"classes":[],"keyValues":[["comment-id","1"]]})',
    problems: [{ code: 'attributes-invalid', path: [0, 1] }],
  },
  {
    rule: 'math-label-invalid',
    title: 'a label with no eq: prefix',
    tree: doc(p(dmathLabel('x', 'a'))),
    normal: 'p($${"id":"a","classes":[],"keyValues":[]}"x")',
    problems: [{ code: 'math-label-invalid', path: [0, 0] }],
  },
  {
    rule: 'math-label-invalid',
    title: 'a label with a class',
    tree: doc(p({ type: 'displayMath', value: 'x', attributes: attrs('#eq:a', '.c') })),
    normal: 'p($${"id":"eq:a","classes":["c"],"keyValues":[]}"x")',
    problems: [{ code: 'math-label-invalid', path: [0, 0] }],
  },
  {
    rule: 'math-label-invalid',
    title: 'a label with a space in the ID',
    tree: doc(p(dmathLabel('x', 'eq:a b'))),
    normal: 'p($${"id":"eq:a b","classes":[],"keyValues":[]}"x")',
    problems: [{ code: 'math-label-invalid', path: [0, 0] }],
  },
  {
    rule: 'W32',
    title: 'a label that a character follows',
    tree: doc(p(dmathLabel('x', 'eq:a'), 'b')),
    normal: 'p($${"id":"eq:a","classes":[],"keyValues":[]}"x" "b")',
    problems: [{ code: 'math-label-invalid', path: [0, 0] }],
  },
  {
    rule: 'SP6',
    title: 'a span with exactly the class of a comment start',
    tree: doc(p(span(attrs('.comment-start'), 'a'))),
    normal: 'p(span{"id":null,"classes":["comment-start"],"keyValues":[]}("a"))',
    problems: [{ code: 'attributes-invalid', path: [0, 0] }],
  },
  {
    rule: 'SP6',
    title: 'a span with no content and exactly the class of a comment end',
    tree: doc(p(span(attrs('.comment-end')))),
    normal: 'p(span{"id":null,"classes":["comment-end"],"keyValues":[]}())',
    problems: [{ code: 'attributes-invalid', path: [0, 0] }],
  },
  {
    rule: 'MA5',
    title: 'display math with no label that the text of a label follows',
    tree: doc(p(dmath('x'), ' {#eq:a} b')),
    normal: 'p($$"x" " {#eq:a} b")',
    problems: [{ code: 'math-label-invalid', path: [0, 0] }],
  },
  {
    rule: 'MA5',
    title: 'the text of a label in two text nodes at the end',
    tree: doc(p(dmath('x'), ' ', t('{#eq:a}'))),
    normal: 'p($$"x" " {#eq:a}")',
    problems: [{ code: 'math-label-invalid', path: [0, 0] }],
  },
];

describe('M2b canonical writer (Sections 9 and 10)', () => {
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

describe('M2b problems of checkMarkdownTree (Section 10.5)', () => {
  for (const item of CHECK_CASES) {
    it(`${item.rule}: ${item.title}`, () => {
      expect(treeText(normalizeMarkdownTree(item.tree))).toBe(item.normal);
      const problems = checkMarkdownTree(item.tree).map(({ code, path }) => ({ code, path }));
      expect(problems).toEqual(item.problems);
      expect(() => writeMarkdown(item.tree)).toThrow(MarkdownTreeError);
    });
  }

  it('10.5: a tree from parseMarkdown with the M2b syntax has no problem', () => {
    const tree = parseMarkdown(
      [
        '# A {#sec:a .c}',
        '',
        '::: {#fig:a .panel ref="fig:b"}',
        '[x]{.smallcaps} and $$ y $$ {#eq:y}',
        '',
        ':::: note',
        '[c]{.comment-start comment-id="1"}d[]{.comment-end comment-id="1"}',
        '::::',
        ':::',
        '',
      ].join('\n'),
    );
    expect(checkMarkdownTree(tree)).toEqual([]);
  });

  it('10.5: a value with a line end is not a problem (N14)', () => {
    const tree = doc(p(span(attrs('k=a\nb'), 'x')));
    expect(checkMarkdownTree(tree)).toEqual([]);
  });

  it('10.5: empty heading attributes and empty math attributes are not a problem (N15)', () => {
    const tree = doc(
      ha(2, attrs(), 'a'),
      p({ type: 'displayMath', value: 'x', attributes: attrs() }),
    );
    expect(checkMarkdownTree(tree)).toEqual([]);
  });

  it('MA5: the text of a label after display math with a label is not a problem', () => {
    const tree = doc(p(dmathLabel('x', 'eq:a'), ' {#eq:b} c'));
    expect(checkMarkdownTree(tree)).toEqual([]);
  });

  it('MA5: the text of a label that a character follows is not a problem', () => {
    const tree = doc(p(dmath('x'), ' {#eq:a}b'));
    expect(checkMarkdownTree(tree)).toEqual([]);
  });
});

describe('M2b semantic tree (Section 9.2)', () => {
  const pairs: [string, MdRoot, MdRoot][] = [
    ['an other div ID', doc(div(attrs('#a'), p('x'))), doc(div(attrs('#b'), p('x')))],
    ['an other div class', doc(div(attrs('.a'), p('x'))), doc(div(attrs('.b'), p('x')))],
    ['an other span value', doc(p(span(attrs('k=1'), 'x'))), doc(p(span(attrs('k=2'), 'x')))],
    ['an other heading ID', doc(ha(1, attrs('#a'), 'x')), doc(ha(1, attrs('#b'), 'x'))],
    ['a heading with and with no ID', doc(ha(1, attrs('#a'), 'x')), doc(h(1, 'x'))],
    ['an other math label', doc(p(dmathLabel('x', 'eq:a'))), doc(p(dmathLabel('x', 'eq:b')))],
    ['math with and with no label', doc(p(dmathLabel('x', 'eq:a'))), doc(p(dmath('x')))],
    [
      'an other comment ID',
      doc(p(cstart(attrs('.comment-start', 'comment-id=1'), 'a'))),
      doc(p(cstart(attrs('.comment-start', 'comment-id=2'), 'a'))),
    ],
    [
      'an other comment text',
      doc(p(cstart(attrs('.comment-start', 'comment-id=1'), 'a'))),
      doc(p(cstart(attrs('.comment-start', 'comment-id=1'), 'b'))),
    ],
    ['a div and its content', doc(div(attrs('.a'), p('x'))), doc(p('x'))],
    ['a span and its content', doc(p(span(attrs('.a'), 'x'))), doc(p('x'))],
  ];
  for (const [title, a, b] of pairs) {
    it(`9.2: the semantic tree is different for ${title}`, () => {
      expect(semanticTree(a)).not.toEqual(semanticTree(b));
    });
  }

  it('N17: a span in a span with equal attributes is one span in the semantic tree', () => {
    const nested = doc(p(span(attrs('.a'), span(attrs('.a'), 'x'))));
    expect(semanticTree(nested)).toEqual(semanticTree(doc(p(span(attrs('.a'), 'x')))));
  });
});
