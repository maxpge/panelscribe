// Unit tests of the M2b parser rules (docs/M2B-DESIGN.md Sections 6 and 7): attribute blocks,
// fenced divs, spans, heading attributes, equation labels, comment anchors and the post-pass steps.
//
// Each case has the short tree text of the parser result (helpers/tree-text.ts) and the Pandoc
// JSON blocks of the input. The pinned Pandoc 3.14 gave the JSON, with the reader format of the
// oracle (docs/M2B-DESIGN.md Section 12.2): "--sandbox -f
// markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references". The test
// does not run Pandoc. The oracle of Section 12.2 compares the tree with the JSON. A case with
// "difference: true" is a known difference of Section 7.8: the tree must not agree with Pandoc.

import { describe, expect, it } from 'vitest';
import { normalizeMarkdownTree, parseMarkdown, writeMarkdown } from '../src/markdown/index.js';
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
  /** The rule ID of docs/M2B-DESIGN.md Sections 6 and 7. */
  rule: string;
  title: string;
  input: string;
  /** The short tree text of the parser result. */
  tree: string;
  /** The Pandoc JSON blocks of the input. */
  pandoc: string;
  /** True for a known difference of Section 7.8. */
  difference?: boolean;
}

const parseAffix = affixParser(parseMarkdown);

function agreesWithPandoc(tree: MdRoot, pandoc: string): boolean {
  const blocks = JSON.parse(pandoc) as PandocDocument['blocks'];
  const expected = normalizePandoc({ meta: {}, blocks }).blocks;
  return matchBlocks(normalizeTreeForOracle(normalizeMarkdownTree(tree), parseAffix), expected);
}

const CASES: ParseCase[] = [
  {
    rule: 'AT1',
    title: 'an empty attribute block is valid',
    input: '[a]{}\n',
    tree: 'p(span{"id":null,"classes":[],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",[],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT1',
    title: 'items need no white space between them',
    input: '[a]{.c#x}\n',
    tree: 'p(span{"id":"x","classes":["c"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["x",["c"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT1',
    title: 'an attribute block can contain one line end',
    input: '[a]{#x\n.c}\n',
    tree: 'p(span{"id":"x","classes":["c"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["x",["c"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT1',
    title: 'a blank line in the attribute block makes it not valid',
    input: '[a]{#x\n\n.c}\n',
    tree: 'p("[a]{#x") p(".c}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"[a]{#x"}]},{"t":"Para","c":[{"t":"Str","c":".c}"}]}]',
  },
  {
    rule: 'AT1',
    title: 'white space after the brace and before the closing brace is valid',
    input: '[a]{ #x .c }\n',
    tree: 'p(span{"id":"x","classes":["c"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["x",["c"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT2',
    title: 'an ID has letters, digits, "-", "_", ":" and "."',
    input: '[a]{#fig:a-1_b.c}\n',
    tree: 'p(span{"id":"fig:a-1_b.c","classes":[],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["fig:a-1_b.c",[],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT2',
    title: 'an ID can start with a digit',
    input: '[a]{#1a}\n',
    tree: 'p(span{"id":"1a","classes":[],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["1a",[],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT2',
    title: 'an ID can contain letters of other scripts',
    input: '[a]{#größe}\n',
    tree: 'p(span{"id":"größe","classes":[],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["größe",[],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT2',
    title: 'an ID with "/" is not valid',
    input: '[a]{#a/b}\n',
    tree: 'p("[a]{#a/b}")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"[a]{#a/b}"}]}]',
  },
  {
    rule: 'AT3',
    title: 'a class starts with a letter',
    input: '[a]{.b1}\n',
    tree: 'p(span{"id":null,"classes":["b1"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["b1"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT3',
    title: 'a class that starts with a digit is not valid',
    input: '[a]{.1b}\n',
    tree: 'p("[a]{.1b}")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"[a]{.1b}"}]}]',
  },
  {
    rule: 'AT3',
    title: 'the item "-" gives the class unnumbered',
    input: '[a]{-}\n',
    tree: 'p(span{"id":null,"classes":["unnumbered"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["unnumbered"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT4',
    title: 'a key can occur two times, and the pairs keep their order',
    input: '[a]{k=1 j=2 k=3}\n',
    tree: 'p(span{"id":null,"classes":[],"keyValues":[["k","1"],["j","2"],["k","3"]]}("a"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","1"],["j","2"],["k","3"]]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT4',
    title: 'a key that starts with a digit is not valid',
    input: '[a]{1k=v}\n',
    tree: 'p("[a]{1k=v}")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"[a]{1k=v}"}]}]',
  },
  {
    rule: 'AT5',
    title: 'a double-quoted value with an escaped quote',
    input: '[a]{k="x \\" y"}\n',
    tree: 'p(span{"id":null,"classes":[],"keyValues":[["k","x \\" y"]]}("a"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","x \\" y"]]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT5',
    title: 'a single-quoted value',
    input: "[a]{k='x y'}\n",
    tree: 'p(span{"id":null,"classes":[],"keyValues":[["k","x y"]]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","x y"]]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT5',
    title: 'an empty quoted value',
    input: '[a]{k=""}\n',
    tree: 'p(span{"id":null,"classes":[],"keyValues":[["k",""]]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k",""]]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT5',
    title: 'a bare value ends at a space',
    input: '[a]{k=x y=z}\n',
    tree: 'p(span{"id":null,"classes":[],"keyValues":[["k","x"],["y","z"]]}("a"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","x"],["y","z"]]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT5',
    title: 'a quoted value decodes character references',
    input: '[a]{k="&amp;&#65;"}\n',
    tree: 'p(span{"id":null,"classes":[],"keyValues":[["k","&A"]]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","&A"]]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT5',
    title: 'a quoted value with a line end gives a space',
    input: '[a]{k="x\ny"}\n',
    tree: 'p(span{"id":null,"classes":[],"keyValues":[["k","x y"]]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",[],[["k","x y"]]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT5',
    title: 'a quoted value cannot start with white space',
    input: '[a]{k=" x"}\n',
    tree: 'p("[a]{k=\\" x\\"}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"[a]{k=\\""},{"t":"Space"},{"t":"Str","c":"x\\"}"}]}]',
  },
  {
    rule: 'AT6',
    title: 'the key id sets the ID',
    input: '[a]{id=x}\n',
    tree: 'p(span{"id":"x","classes":[],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["x",[],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT6',
    title: 'the key class adds its words as classes in order',
    input: '[a]{.a class="b c" .d}\n',
    tree: 'p(span{"id":null,"classes":["a","b","c","d"],"keyValues":[]}("a"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["a","b","c","d"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT6',
    title: 'the key class splits at U+00A0',
    input: '[a]{class="b\u00a0c"}\n',
    tree: 'p(span{"id":null,"classes":["b","c"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["b","c"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT6',
    title: 'the key class does not split at U+200B',
    input: '[a]{class="b\u200bc"}\n',
    tree: 'p(span{"id":null,"classes":["b\u200bc"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["b\u200bc"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT7',
    title: 'a raw attribute is not a span',
    input: '[a]{=html}\n',
    tree: 'p(raw:bracketed-span"[a]{=html}")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"[a]{=html}"}]}]',
  },
  {
    rule: 'AT8',
    title: 'no ID gives null',
    input: '[a]{.c}\n',
    tree: 'p(span{"id":null,"classes":["c"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT9',
    title: 'many unclosed attribute blocks are text',
    input: '{#a {#a {#a {#a\n',
    tree: 'p("{#a {#a {#a {#a")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"{#a"},{"t":"Space"},{"t":"Str","c":"{#a"},{"t":"Space"},{"t":"Str","c":"{#a"},{"t":"Space"},{"t":"Str","c":"{#a"}]}]',
  },
  {
    rule: 'AT10',
    title: 'two IDs keep the raw node of the span',
    input: '[a]{#x #y}\n',
    tree: 'p(raw:bracketed-span"[a]{#x #y}")',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["y",[],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'AT10',
    title: 'an ID item and the key id keep the raw node of the div',
    input: '::: {#x id=y}\na\n:::\n',
    tree: 'raw:fenced-div"::: {#x id=y}\\na\\n:::"',
    pandoc: '[{"t":"Div","c":[["y",[],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D1',
    title: 'a fence with a name',
    input: '::: note\na\n:::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))',
    pandoc: '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D1',
    title: 'a fence with an attribute block',
    input: '::: {#box:a .box k="v"}\na\n:::\n',
    tree: 'div{"id":"box:a","classes":["box"],"keyValues":[["k","v"]]}(p("a"))',
    pandoc:
      '[{"t":"Div","c":[["box:a",["box"],[["k","v"]]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D1',
    title: 'colons after the name are valid',
    input: '::: note :::\na\n:::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))',
    pandoc: '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D1',
    title: 'a fence with no name is text',
    input: ':::\na\n',
    tree: 'p(":::\\na")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":":::"},{"t":"SoftBreak"},{"t":"Str","c":"a"}]}]',
  },
  {
    rule: 'D1',
    title: 'an indented fence is text',
    input: '  ::: note\na\n',
    tree: 'p("::: note\\na")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":":::"},{"t":"Space"},{"t":"Str","c":"note"},{"t":"SoftBreak"},{"t":"Str","c":"a"}]}]',
  },
  {
    rule: 'D1',
    title: 'a name with "{" is valid',
    input: '::: a{b\nx\n:::\n',
    tree: 'div{"id":null,"classes":["a{b"],"keyValues":[]}(p("x"))',
    pandoc: '[{"t":"Div","c":[["",["a{b"],[]],[{"t":"Para","c":[{"t":"Str","c":"x"}]}]]}]',
  },
  {
    rule: 'D2',
    title: 'the opening fence does not interrupt a paragraph',
    input: 'a\n::: note\nb\n',
    tree: 'p("a\\n::: note\\nb")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":":::"},{"t":"Space"},{"t":"Str","c":"note"},{"t":"SoftBreak"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'D3',
    title: 'the attribute block of a fence can have one line end',
    input: '::: {#a\n.b}\nx\n:::\n',
    tree: 'div{"id":"a","classes":["b"],"keyValues":[]}(p("x"))',
    pandoc: '[{"t":"Div","c":[["a",["b"],[]],[{"t":"Para","c":[{"t":"Str","c":"x"}]}]]}]',
  },
  {
    rule: 'D4',
    title: 'a fence on the first line of a footnote definition is text',
    input: 'a[^1]\n\n[^1]: ::: note\n',
    tree: 'p("a" fnref[1]) fn[1](p("::: note"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":":::"},{"t":"Space"},{"t":"Str","c":"note"}]}]}]}]',
  },
  {
    rule: 'D5',
    title: 'a closing fence can have more colons',
    input: '::: note\na\n::::::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))',
    pandoc: '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D5',
    title: 'a closing fence can have spaces after it',
    input: '::: note\na\n:::   \n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))',
    pandoc: '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D5',
    title: 'an indented closing fence is text',
    input: '::: note\na\n  :::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a\\n:::"))',
    pandoc:
      '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":":::"}]}]]}]',
  },
  {
    rule: 'D5',
    title: 'a closing fence with text after it is text',
    input: '::: note\na\n:::x\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a\\n:::x"))',
    pandoc:
      '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":":::x"}]}]]}]',
  },
  {
    rule: 'D5',
    title: 'a closing fence closes the innermost div',
    input: '::: a\n::: b\nx\n:::\ny\n:::\n',
    tree: 'div{"id":null,"classes":["a"],"keyValues":[]}(div{"id":null,"classes":["b"],"keyValues":[]}(p("x")) p("y"))',
    pandoc:
      '[{"t":"Div","c":[["",["a"],[]],[{"t":"Div","c":[["",["b"],[]],[{"t":"Para","c":[{"t":"Str","c":"x"}]}]]},{"t":"Para","c":[{"t":"Str","c":"y"}]}]]}]',
  },
  {
    rule: 'D6',
    title: 'a div in a block quote closes with the block quote',
    input: '> ::: note\n> a\n\nb\n',
    tree: 'quote(div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))) p("b")',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'D6',
    title: 'a closing fence in a block quote closes the div of the block quote',
    input: '> ::: note\n> a\n> :::\n',
    tree: 'quote(div{"id":null,"classes":["note"],"keyValues":[]}(p("a")))',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]}]',
  },
  {
    rule: 'D7',
    title: 'a closing fence with no open div is text',
    input: 'a\n\n:::\n',
    tree: 'p("a") p(":::")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":":::"}]}]',
  },
  {
    rule: 'D7',
    title: 'a closing fence in a list item closes the div of the list item',
    input: '- ::: note\n  a\n  :::\n',
    tree: 'ul(li(div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]]}]',
  },
  {
    rule: 'D8',
    title: 'a closing fence interrupts a paragraph',
    input: '::: note\na\n:::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))',
    pandoc: '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D8',
    title: 'a closing fence does not interrupt open inline code',
    input: '::: note\n`a\n:::\nb`\n:::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p(code"a ::: b"))',
    pandoc:
      '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Code","c":[["",[],[]],"a ::: b"]}]}]]}]',
  },
  {
    rule: 'D8',
    title: 'a closing fence ends an HTML block of type 6',
    input: '::: note\n<div>\na\n:::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(raw:html-block"<div>\\na")',
    pandoc:
      '[{"t":"Div","c":[["",["note"],[]],[{"t":"RawBlock","c":["html","<div>"]},{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":":::"}]}]]}]',
  },
  {
    rule: 'D9',
    title: 'an unclosed div ends at the end of the document',
    input: '::: note\na\n\nb\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a") p("b"))',
    pandoc:
      '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'D9',
    title: 'an unclosed div in a list item ends with the item',
    input: '- ::: note\n  a\n- b\n',
    tree: 'ul(li(div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))) li(p("b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Div","c":[["",["note"],[]],[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]}],[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'D10',
    title: 'blank lines in a div are not content',
    input: '::: note\n\na\n\n:::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))',
    pandoc: '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D10',
    title: 'a div can have no blocks',
    input: '::: note\n:::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}()',
    pandoc: '[{"t":"Div","c":[["",["note"],[]],[]]}]',
  },
  {
    rule: 'D11',
    title: 'a div on the marker line of a list item',
    input: '- ::: note\n  a\n  :::\n',
    tree: 'ul(li(div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]]}]',
  },
  {
    rule: 'D11',
    title: 'a div in a footnote definition',
    input: 'a[^1]\n\n[^1]: b\n\n    ::: note\n    c\n    :::\n',
    tree: 'p("a" fnref[1]) fn[1](p("b") div{"id":null,"classes":["note"],"keyValues":[]}(p("c")))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"b"}]},{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"c"}]}]]}]}]}]',
  },
  {
    rule: 'D11',
    title: 'a div can contain a heading, a list and a table',
    input: '::: note\n# H\n\n- a\n\n| x |\n|---|\n| 1 |\n:::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(h1("H") ul(li(p("a"))) table[-](row(cell("x")) row(cell("1"))))',
    pandoc:
      '[{"t":"Div","c":[["",["note"],[]],[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"H"}]]},{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]},{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"1"}]}]]]]]]],[["",[],[]],[]]]}]]}]',
  },
  {
    rule: 'D12',
    title: 'a name gives one class',
    input: '::: Note-1\na\n:::\n',
    tree: 'div{"id":null,"classes":["Note-1"],"keyValues":[]}(p("a"))',
    pandoc: '[{"t":"Div","c":[["",["Note-1"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D13',
    title: 'a fence with an attribute block that is not valid uses the name rule',
    input: '::: {#a\n\nx\n',
    tree: 'div{"id":null,"classes":["{#a"],"keyValues":[]}(p("x"))',
    pandoc: '[{"t":"Div","c":[["",["{#a"],[]],[{"t":"Para","c":[{"t":"Str","c":"x"}]}]]}]',
  },
  {
    rule: 'D14',
    title: 'many closing fences with no div are text',
    input: ':::\n:::\n:::\n',
    tree: 'p(":::\\n:::\\n:::")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":":::"},{"t":"SoftBreak"},{"t":"Str","c":":::"},{"t":"SoftBreak"},{"t":"Str","c":":::"}]}]',
  },
  {
    rule: 'SP1',
    title: 'a span with a class',
    input: 'a [b c]{.d} e\n',
    tree: 'p("a " span{"id":null,"classes":["d"],"keyValues":[]}("b c") " e")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Span","c":[["",["d"],[]],[{"t":"Str","c":"b"},{"t":"Space"},{"t":"Str","c":"c"}]]},{"t":"Space"},{"t":"Str","c":"e"}]}]',
  },
  {
    rule: 'SP1',
    title: 'white space before the attribute block gives no span',
    input: '[a] {.c}\n',
    tree: 'p("[a] {.c}")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"[a]"},{"t":"Space"},{"t":"Str","c":"{.c}"}]}]',
  },
  {
    rule: 'SP1',
    title: 'an unbalanced bracket before a span is text',
    input: '[[a]{.c}\n',
    tree: 'p("[" span{"id":null,"classes":["c"],"keyValues":[]}("a"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"["},{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"a"}]]}]}]',
  },
  {
    rule: 'SP1',
    title: 'a span with no content',
    input: '[]{#a}\n',
    tree: 'p(span{"id":"a","classes":[],"keyValues":[]}())',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["a",[],[]],[]]}]}]',
  },
  {
    rule: 'SP2',
    title: 'a bracketed citation group with an attribute block is a span',
    input: '[@a]{.c}\n',
    tree: 'p(span{"id":null,"classes":["c"],"keyValues":[]}(cite.t(@a)))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]}]]}]}]',
  },
  {
    rule: 'SP2',
    title: 'a footnote reference comes first',
    input: 'a[^1]{.c}\n\n[^1]: b\n',
    tree: 'p("a" fnref[1] "{.c}") fn[1](p("b"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"b"}]}]},{"t":"Str","c":"{.c}"}]}]',
  },
  {
    rule: 'SP3',
    title: 'a span contains emphasis, code, math and a citation',
    input: '[*a* `b` $c$ @d]{.e}\n',
    tree: 'p(span{"id":null,"classes":["e"],"keyValues":[]}(em("a") " " code"b" " " $"c" " " cite.t(@d)))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["e"],[]],[{"t":"Emph","c":[{"t":"Str","c":"a"}]},{"t":"Space"},{"t":"Code","c":[["",[],[]],"b"]},{"t":"Space"},{"t":"Math","c":[{"t":"InlineMath"},"c"]},{"t":"Space"},{"t":"Cite","c":[[{"citationId":"d","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@d"}]]}]]}]}]',
  },
  {
    rule: 'SP3',
    title: 'a span contains a line end',
    input: '[a\nb]{.c}\n',
    tree: 'p(span{"id":null,"classes":["c"],"keyValues":[]}("a\\nb"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"b"}]]}]}]',
  },
  {
    rule: 'SP3',
    title: 'a span in a link',
    input: '[[a]{.b}](u)\n',
    tree: 'p(link<"u">(span{"id":null,"classes":["b"],"keyValues":[]}("a")))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Span","c":[["",["b"],[]],[{"t":"Str","c":"a"}]]}],["u",""]]}]}]',
  },
  {
    rule: 'SP3',
    title: 'a span in a span',
    input: '[[a]{.b} c]{.d}\n',
    tree: 'p(span{"id":null,"classes":["d"],"keyValues":[]}(span{"id":null,"classes":["b"],"keyValues":[]}("a") " c"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["d"],[]],[{"t":"Span","c":[["",["b"],[]],[{"t":"Str","c":"a"}]]},{"t":"Space"},{"t":"Str","c":"c"}]]}]}]',
  },
  {
    rule: 'SP4',
    title: 'an exclamation mark before a span gives a raw inline image',
    input: '![a]{.c}\n',
    tree: 'p(raw:image"![a]{.c}")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"![a]"}]}]',
  },
  {
    rule: 'SP5',
    title: 'the class smallcaps stays a class in the tree',
    input: '[a]{.smallcaps}\n',
    tree: 'p(span{"id":null,"classes":["smallcaps"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"SmallCaps","c":[{"t":"Str","c":"a"}]}]}]',
  },
  {
    rule: 'SP5',
    title: 'the class underline stays a class in the tree',
    input: '[a]{.underline}\n',
    tree: 'p(span{"id":null,"classes":["underline"],"keyValues":[]}("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Underline","c":[{"t":"Str","c":"a"}]}]}]',
  },
  {
    rule: 'SP6',
    title: 'a span with the class comment-start is a comment start',
    input: '[x]{.comment-start comment-id="1"}a[]{.comment-end comment-id="1"}\n',
    tree: 'p(cstart{"id":null,"classes":["comment-start"],"keyValues":[["comment-id","1"]]}("x") "a" cend{"id":null,"classes":["comment-end"],"keyValues":[["comment-id","1"]]})',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["comment-start"],[["comment-id","1"]]],[{"t":"Str","c":"x"}]]},{"t":"Str","c":"a"},{"t":"Span","c":[["",["comment-end"],[["comment-id","1"]]],[]]}]}]',
  },
  {
    rule: 'H1',
    title: 'an attribute block at the end of an ATX heading',
    input: '## A {#sec:a .c}\n',
    tree: 'h2{"id":"sec:a","classes":["c"],"keyValues":[]}("A")',
    pandoc: '[{"t":"Header","c":[2,["sec:a",["c"],[]],[{"t":"Str","c":"A"}]]}]',
  },
  {
    rule: 'H1',
    title: 'an attribute block with no space before it',
    input: '## A{#sec:a}\n',
    tree: 'h2{"id":"sec:a","classes":[],"keyValues":[]}("A")',
    pandoc: '[{"t":"Header","c":[2,["sec:a",[],[]],[{"t":"Str","c":"A"}]]}]',
  },
  {
    rule: 'H1',
    title: 'a heading with only attributes',
    input: '## {#a}\n',
    tree: 'h2{"id":"a","classes":[],"keyValues":[]}()',
    pandoc: '[{"t":"Header","c":[2,["a",[],[]],[]]}]',
  },
  {
    rule: 'H1',
    title: 'an escaped brace is text',
    input: '## A \\{#a}\n',
    tree: 'h2("A {#a}")',
    pandoc:
      '[{"t":"Header","c":[2,["",[],[]],[{"t":"Str","c":"A"},{"t":"Space"},{"t":"Str","c":"{#a}"}]]}]',
  },
  {
    rule: 'H1',
    title: 'an attribute block at the end of a setext heading',
    input: 'A {#a}\n===\n',
    tree: 'h1{"id":"a","classes":[],"keyValues":[]}("A")',
    pandoc: '[{"t":"Header","c":[1,["a",[],[]],[{"t":"Str","c":"A"}]]}]',
  },
  {
    rule: 'H2',
    title: 'only the last attribute block is the heading attributes',
    input: '## a {#b} {#c}\n',
    tree: 'h2{"id":"c","classes":[],"keyValues":[]}("a {#b}")',
    pandoc:
      '[{"t":"Header","c":[2,["c",[],[]],[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"{#b}"}]]}]',
  },
  {
    rule: 'H3',
    title: 'a closing run of number signs can come before the attribute block',
    input: '## a ## {#b}\n',
    tree: 'h2{"id":"b","classes":[],"keyValues":[]}("a")',
    pandoc: '[{"t":"Header","c":[2,["b",[],[]],[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: 'H3',
    title: 'a closing run after the attribute block makes it text',
    input: '## a {#b} ##\n',
    tree: 'h2("a {#b}")',
    pandoc:
      '[{"t":"Header","c":[2,["",[],[]],[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"{#b}"}]]}]',
  },
  {
    rule: 'H4',
    title: 'heading attributes win over a math label',
    input: '# $$x$$ {#eq:a}\n',
    tree: 'h1{"id":"eq:a","classes":[],"keyValues":[]}($$"x")',
    pandoc: '[{"t":"Header","c":[1,["eq:a",[],[]],[{"t":"Math","c":[{"t":"DisplayMath"},"x"]}]]}]',
  },
  {
    rule: 'H4',
    title: 'heading attributes win over the raw node attributes',
    input: '# `x` {.c}\n',
    tree: 'h1{"id":null,"classes":["c"],"keyValues":[]}(code"x")',
    pandoc: '[{"t":"Header","c":[1,["",["c"],[]],[{"t":"Code","c":[["",[],[]],"x"]}]]}]',
  },
  {
    rule: 'H4',
    title: 'a span at the end of a heading',
    input: '# [x]{.c}\n',
    tree: 'h1(span{"id":null,"classes":["c"],"keyValues":[]}("x"))',
    pandoc:
      '[{"t":"Header","c":[1,["",[],[]],[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"x"}]]}]]}]',
  },
  {
    rule: 'H5',
    title: 'an empty attribute block gives no attributes',
    input: '## a {}\n',
    tree: 'h2("a")',
    pandoc: '[{"t":"Header","c":[2,["",[],[]],[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: 'H6',
    title: 'the white space before the attribute block goes',
    input: '## a   {#b}\n',
    tree: 'h2{"id":"b","classes":[],"keyValues":[]}("a")',
    pandoc: '[{"t":"Header","c":[2,["b",[],[]],[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: 'MA1',
    title: 'a label after display math',
    input: '$$x$$ {#eq:a}\n',
    tree: 'p($${"id":"eq:a","classes":[],"keyValues":[]}"x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}"}]}]',
  },
  {
    rule: 'MA1',
    title: 'a label after a soft line end',
    input: '$$x$$\n{#eq:a}\n',
    tree: 'p($${"id":"eq:a","classes":[],"keyValues":[]}"x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"SoftBreak"},{"t":"Str","c":"{#eq:a}"}]}]',
  },
  {
    rule: 'MA1',
    title: 'a label after a hard break is text',
    input: '$$x$$\\\n{#eq:a}\n',
    tree: 'p($$"x" br "{#eq:a}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"LineBreak"},{"t":"Str","c":"{#eq:a}"}]}]',
  },
  {
    rule: 'MA1',
    title: 'a label with no space before it',
    input: '$$x$${#eq:a} b\n',
    tree: 'p($${"id":"eq:a","classes":[],"keyValues":[]}"x" " b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Str","c":"{#eq:a}"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'MA2',
    title: 'a label with a class keeps the raw node',
    input: '$$x$$ {#eq:a .c}\n',
    tree: 'p($$"x" " " raw:math-attributes"{#eq:a .c}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a"},{"t":"Space"},{"t":"Str","c":".c}"}]}]',
  },
  {
    rule: 'MA2',
    title: 'a label with no eq: prefix keeps the raw node',
    input: '$$x$$ {#a}\n',
    tree: 'p($$"x" " " raw:math-attributes"{#a}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#a}"}]}]',
  },
  {
    rule: 'MA2',
    title: 'a label that a character follows keeps the raw node',
    input: '$$x$$ {#eq:a}.\n',
    tree: 'p($$"x" " " raw:math-attributes"{#eq:a}" ".")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}."}]}]',
  },
  {
    rule: 'MA3',
    title: 'a label in a list item',
    input: '- $$x$$\n  {#eq:a} b\n',
    tree: 'ul(li(p($${"id":"eq:a","classes":[],"keyValues":[]}"x" " b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"SoftBreak"},{"t":"Str","c":"{#eq:a}"},{"t":"Space"},{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'MA3',
    title: 'a label in a block quote',
    input: '> $$x$$\n> {#eq:a}\n',
    tree: 'quote(p($${"id":"eq:a","classes":[],"keyValues":[]}"x"))',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"SoftBreak"},{"t":"Str","c":"{#eq:a}"}]}]}]',
  },
  {
    rule: 'MA3',
    title: 'a label in emphasis',
    input: '*$$x$$ {#eq:a}*\n',
    tree: 'p(em($${"id":"eq:a","classes":[],"keyValues":[]}"x"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Emph","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}"}]}]}]',
  },
  {
    rule: 'MA3',
    title: 'a label in a table cell',
    input: '| a |\n|---|\n| $$x$$ {#eq:a} |\n',
    tree: 'table[-](row(cell("a")) row(cell($${"id":"eq:a","classes":[],"keyValues":[]}"x")))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}"}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'MA4',
    title: 'a label at the end of a heading is the heading ID',
    input: '## $$x$$ {#eq:a}\n',
    tree: 'h2{"id":"eq:a","classes":[],"keyValues":[]}($$"x")',
    pandoc: '[{"t":"Header","c":[2,["eq:a",[],[]],[{"t":"Math","c":[{"t":"DisplayMath"},"x"]}]]}]',
  },
  {
    rule: 'MA5',
    title: 'an escaped label after display math is a label',
    input: '$$x$$ \\{#eq:a} b\n',
    tree: 'p($${"id":"eq:a","classes":[],"keyValues":[]}"x" " b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'MA5',
    title: 'a label with character references is a label',
    input: '$$x$$ &#123;#eq:a&#125;\n',
    tree: 'p($${"id":"eq:a","classes":[],"keyValues":[]}"x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}"}]}]',
  },
  {
    rule: 'MA5',
    title: 'a character reference before the label gives a raw inline',
    input: '$$x$$&#32;\\{#eq:a} b\n',
    tree: 'p($$"x" raw:math-attributes"&#32;\\\\{#eq:a}" " b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Str","c":" {#eq:a}"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'MA5',
    title: 'a character reference after the label gives a raw inline',
    input: '$$x$$ \\{#eq:a}&#32;b\n',
    tree: 'p($$"x" raw:math-attributes" \\\\{#eq:a}&#32;" "b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a} b"}]}]',
  },
  {
    rule: 'MA5',
    title: 'an escaped label that a character follows is text',
    input: '$$x$$ \\{#eq:a}b\n',
    tree: 'p($$"x" " {#eq:a}b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:a}b"}]}]',
  },
  {
    rule: 'CA1',
    title: 'a comment start with its text',
    input: 'a[Check this.]{.comment-start comment-id="1" author="A"}b\n',
    tree: 'p("a" cstart{"id":null,"classes":["comment-start"],"keyValues":[["comment-id","1"],["author","A"]]}("Check this.") "b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Span","c":[["",["comment-start"],[["comment-id","1"],["author","A"]]],[{"t":"Str","c":"Check"},{"t":"Space"},{"t":"Str","c":"this."}]]},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'CA1',
    title: 'a comment start with an other class is a span',
    input: '[x]{.comment-start .y}\n',
    tree: 'p(span{"id":null,"classes":["comment-start","y"],"keyValues":[]}("x"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["comment-start","y"],[]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'CA2',
    title: 'a comment end',
    input: 'a[]{.comment-end comment-id="1"}\n',
    tree: 'p("a" cend{"id":null,"classes":["comment-end"],"keyValues":[["comment-id","1"]]})',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Span","c":[["",["comment-end"],[["comment-id","1"]]],[]]}]}]',
  },
  {
    rule: 'CA3',
    title: 'the content of a comment end moves after it',
    input: '[[]{.comment-end comment-id="8"}]{.comment-end comment-id="7"}\n',
    tree: 'p(cend{"id":null,"classes":["comment-end"],"keyValues":[["comment-id","7"]]} cend{"id":null,"classes":["comment-end"],"keyValues":[["comment-id","8"]]})',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["comment-end"],[["comment-id","7"]]],[{"t":"Span","c":[["",["comment-end"],[["comment-id","8"]]],[]]}]]}]}]',
  },
  {
    rule: 'CA4',
    title: 'a comment end with no start is valid',
    input: 'a[]{#c1 .comment-end}\n',
    tree: 'p("a" cend{"id":"c1","classes":["comment-end"],"keyValues":[]})',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Span","c":[["c1",["comment-end"],[]],[]]}]}]',
  },
  {
    rule: 'CA5',
    title: 'a comment keeps all pairs in order',
    input: '[x]{.comment-start comment-id="1" author="A" date="2026-01-01T00:00:00Z" k="v"}\n',
    tree: 'p(cstart{"id":null,"classes":["comment-start"],"keyValues":[["comment-id","1"],["author","A"],["date","2026-01-01T00:00:00Z"],["k","v"]]}("x"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["comment-start"],[["comment-id","1"],["author","A"],["date","2026-01-01T00:00:00Z"],["k","v"]]],[{"t":"Str","c":"x"}]]}]}]',
  },
  {
    rule: 'CA6',
    title: 'a comment anchor in a heading and in a link',
    input: '# a []{.comment-end comment-id="1"}\n\n[b[]{.comment-end comment-id="2"}](u)\n',
    tree: 'h1("a " cend{"id":null,"classes":["comment-end"],"keyValues":[["comment-id","1"]]}) p(link<"u">("b" cend{"id":null,"classes":["comment-end"],"keyValues":[["comment-id","2"]]}))',
    pandoc:
      '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Span","c":[["",["comment-end"],[["comment-id","1"]]],[]]}]]},{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"b"},{"t":"Span","c":[["",["comment-end"],[["comment-id","2"]]],[]]}],["u",""]]}]}]',
  },
  {
    rule: 'CA6',
    title: 'a comment start in a span',
    input: '[a [x]{.comment-start comment-id="1"}]{.c}\n',
    tree: 'p(span{"id":null,"classes":["c"],"keyValues":[]}("a " cstart{"id":null,"classes":["comment-start"],"keyValues":[["comment-id","1"]]}("x")))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Span","c":[["",["c"],[]],[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Span","c":[["",["comment-start"],[["comment-id","1"]]],[{"t":"Str","c":"x"}]]}]]}]}]',
  },
  {
    rule: 'P15',
    title: 'a closing fence takes the innermost div of its block list',
    input: '::: a\n::: b\n:::\n:::\n',
    tree: 'div{"id":null,"classes":["a"],"keyValues":[]}(div{"id":null,"classes":["b"],"keyValues":[]}())',
    pandoc: '[{"t":"Div","c":[["",["a"],[]],[{"t":"Div","c":[["",["b"],[]],[]]}]]}]',
  },
  {
    rule: 'P16',
    title: 'the attribute block of a heading goes to the heading',
    input: '# a {.b}\n',
    tree: 'h1{"id":null,"classes":["b"],"keyValues":[]}("a")',
    pandoc: '[{"t":"Header","c":[1,["",["b"],[]],[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: 'P17',
    title: 'comment anchors become their nodes',
    input: '[]{.comment-end comment-id="1"}\n',
    tree: 'p(cend{"id":null,"classes":["comment-end"],"keyValues":[["comment-id","1"]]})',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["comment-end"],[["comment-id","1"]]],[]]}]}]',
  },
  {
    rule: 'P18',
    title: 'a span with two IDs keeps the raw node bracketed-span',
    input: 'a [b]{#x #y}\n',
    tree: 'p("a " raw:bracketed-span"[b]{#x #y}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Span","c":[["y",[],[]],[{"t":"Str","c":"b"}]]}]}]',
  },
  {
    rule: 'P18',
    title: 'a heading with two IDs keeps the raw node heading-attributes',
    input: '# a {#x #y}\n',
    tree: 'h1("a " raw:heading-attributes"{#x #y}")',
    pandoc: '[{"t":"Header","c":[1,["y",[],[]],[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: 'K1',
    title: 'a div in a block quote, then a lazy line',
    input: '> ::: note\nText.\n> :::\n',
    tree: 'quote(div{"id":null,"classes":["note"],"keyValues":[]}()) p("Text.\\n> :::")',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"Text."}]}]]}]}]',
    difference: true,
  },
  {
    rule: 'K2',
    title: 'a closing fence after a block quote with a div',
    input: '> ::: note\n> a\n:::\nb\n',
    tree: 'quote(div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))) p(":::") p("b")',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]}]',
    difference: true,
  },
  {
    rule: 'K3',
    title: 'a lazy line in the attribute block of a fence in a block quote',
    input: '> ::: {#a\n.b}\n',
    tree: 'quote(p("::: {#a\\n.b}"))',
    pandoc: '[{"t":"BlockQuote","c":[{"t":"Div","c":[["a",["b"],[]],[]]}]}]',
    difference: true,
  },
  {
    rule: 'K4',
    title: 'an attribute block over two lines in a heading',
    input: '## a {#b\n.c}\n',
    tree: 'h2("a {#b") p(".c}")',
    pandoc: '[{"t":"Header","c":[2,["b",["c"],[]],[{"t":"Str","c":"a"}]]}]',
    difference: true,
  },
  {
    rule: 'K5',
    title: 'a lazy closing line in a list item',
    input: '- ::: note\n  a\n:::\n',
    tree: 'ul(li(div{"id":null,"classes":["note"],"keyValues":[]}(p("a")))) p(":::")',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]]}]',
    difference: true,
  },
  {
    rule: 'K6',
    title: 'a closing fence in an open HTML element in a div',
    input: '::: note\n<section>\na\n:::\nb\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(raw:html-block"<section>\\na") p("b")',
    pandoc:
      '[{"t":"Div","c":[["",["note"],[]],[{"t":"RawBlock","c":["html","<section>"]},{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":":::"},{"t":"SoftBreak"},{"t":"Str","c":"b"}]}]]}]',
    difference: true,
  },
];

describe('M2b parser rules (Sections 6 and 7)', () => {
  for (const item of CASES) {
    it(`${item.rule}: ${item.title}`, () => {
      const tree = parseMarkdown(item.input);
      expect(treeText(tree)).toBe(item.tree);
      expect(agreesWithPandoc(tree, item.pandoc)).toBe(item.difference !== true);
      // The canonical text of the tree gives the same tree again (no known difference).
      if (item.difference !== true) {
        const output = writeMarkdown(tree);
        expect(writeMarkdown(parseMarkdown(output))).toBe(output);
      }
    });
  }
});
