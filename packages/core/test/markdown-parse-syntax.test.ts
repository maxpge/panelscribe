// Unit tests of the parser rules of docs/M2-DESIGN.md Section 7 (parseMarkdown).
//
// Each case has the short tree text of the parser result (helpers/tree-text.ts). It also has the
// Pandoc JSON blocks of the input. The pinned Pandoc 3.14 gave the JSON, with the reader format of
// the oracle (docs/M2B-DESIGN.md Section 12.2): "--sandbox -f
// markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references". The test does not run Pandoc. The oracle of Section 12.2 compares the tree with the JSON.
// A case with "difference: true" is a difference of Section 8.2: the tree must not agree with Pandoc.
// A case with no JSON has no compare. Pandoc 3.14 used more than 12 GB of memory for the deep
// brackets, and the deep list is a difference of Section 8.2.

import { describe, expect, it } from 'vitest';
import { normalizeMarkdownTree, parseMarkdown } from '../src/markdown/index.js';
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
  /** The Pandoc JSON blocks of the input, or null for no compare. */
  pandoc: string | null;
  /** True for a difference of Section 8.2. */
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
    rule: 'B1',
    title: 'a block quote marker does not end a paragraph',
    input: 'a\n> b\n',
    tree: 'p("a\\n> b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":">"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'B1',
    title: 'a backtick fence with a closing fence ends a paragraph',
    input: 'a\n```\nx\n```\n',
    tree: 'p("a") code()"x"',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"CodeBlock","c":[["",[],[]],"x"]}]',
  },
  {
    rule: 'B1',
    title: 'a Pandoc block tag ends a paragraph',
    input: 'a\n<div>\nb\n</div>\n',
    tree: 'p("a") raw:html-block"<div>\\nb\\n</div>"',
    pandoc:
      '[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"RawBlock","c":["html","<div>"]},{"t":"Plain","c":[{"t":"Str","c":"b"}]},{"t":"RawBlock","c":["html","</div>"]}]',
  },
  {
    rule: 'B1',
    title: 'an inline tag does not end a paragraph',
    input: 'a\n<span>b</span>\n',
    tree: 'p("a\\n" raw:html-inline"<span>" "b" raw:html-inline"</span>")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"RawInline","c":["html","<span>"]},{"t":"Str","c":"b"},{"t":"RawInline","c":["html","</span>"]}]}]',
  },
  {
    rule: 'B1',
    title: 'a TeX environment that is not math ends a paragraph',
    input: 'a\n\\begin{figure}\nx\n\\end{figure}\n',
    tree: 'p("a") raw:tex-block"\\\\begin{figure}\\nx\\n\\\\end{figure}"',
    pandoc:
      '[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"RawBlock","c":["tex","\\\\begin{figure}\\nx\\n\\\\end{figure}"]}]',
  },
  {
    rule: 'B1',
    title: 'a list marker in a list item ends the paragraph',
    input: '- a\n  - b\n',
    tree: 'ul(li(p("a") ul(li(p("b")))))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]}]]}]',
  },
  {
    rule: 'B1',
    title: 'a list marker outside a list item does not end a paragraph',
    input: 'a\n- b\n',
    tree: 'p("a\\n- b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"-"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'B1a',
    title: 'a list marker in a code span of a list item ends the code span',
    input: '- x `a\n  - b`\n',
    tree: 'ul(li(p("x `a") ul(li(p("b`")))))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"x"},{"t":"Space"},{"t":"Str","c":"`a"}]},{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"b`"}]}]]}]]}]',
  },
  {
    rule: 'B1a',
    title: 'a list marker in math of a list item stays in the math',
    input: '- x $a\n  - b$\n',
    tree: 'ul(li(p("x " $"a\\n- b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"x"},{"t":"Space"},{"t":"Math","c":[{"t":"InlineMath"},"a\\n- b"]}]}]]}]',
  },
  {
    rule: 'B1a',
    title: 'a dollar sign in a citation key does not start math',
    input: '- @{a$a} x\n  - b$\n',
    tree: 'ul(li(p(cite.t(@a$a) " x") ul(li(p("b$")))))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Cite","c":[[{"citationId":"a$a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a$a"}]]},{"t":"Space"},{"t":"Str","c":"x"}]},{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"b$"}]}]]}]]}]',
  },
  {
    rule: 'B1a',
    title: 'a backtick fence in display math stays in the math',
    input: 'a $$\n```\nx\n```\n$$\n',
    tree: 'p("a " $$"```\\nx\\n```")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"DisplayMath"},"```\\nx\\n```"]}]}]',
  },
  {
    rule: 'B2',
    title: 'one to six number signs give a heading',
    input: '# a\n\n###### b\n',
    tree: 'h1("a") h6("b")',
    pandoc:
      '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"a"}]]},{"t":"Header","c":[6,["",[],[]],[{"t":"Str","c":"b"}]]}]',
  },
  {
    rule: 'B2',
    title: 'seven number signs give a raw block',
    input: '####### a\n',
    tree: 'raw:atx-heading-level"####### a"',
    pandoc: '[{"t":"Header","c":[7,["",[],[]],[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: 'B2',
    title: 'a closing number sign run is not content',
    input: '# C#\n',
    tree: 'h1("C")',
    pandoc: '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"C"}]]}]',
  },
  {
    rule: 'B2',
    title: 'an escaped number sign stays in the content',
    input: '# C\\#\n',
    tree: 'h1("C#")',
    pandoc: '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"C#"}]]}]',
  },
  {
    rule: 'B2',
    title: 'a number sign with no space after it is text',
    input: '#a\n',
    tree: 'p("#a")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"#a"}]}]',
  },
  {
    rule: 'B3',
    title: 'a setext heading follows a paragraph of one line',
    input: 'a\n===\n',
    tree: 'h1("a")',
    pandoc: '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: 'B3',
    title: 'a setext underline after two lines is text',
    input: 'a\nb\n---\n',
    tree: 'p("a\\nb\\n---")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"b"},{"t":"SoftBreak"},{"t":"Str","c":"---"}]}]',
  },
  {
    rule: 'B4',
    title: 'a thematic break does not end a paragraph',
    input: 'a\n***\n',
    tree: 'p("a\\n***")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"***"}]}]',
  },
  {
    rule: 'B4',
    title: 'a thematic break at a block start',
    input: '***\n',
    tree: 'hr',
    pandoc: '[{"t":"HorizontalRule"}]',
  },
  {
    rule: 'B5',
    title: 'a lazy line continues the paragraph of a block quote',
    input: '> a\nb\n',
    tree: 'quote(p("a\\nb"))',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"b"}]}]}]',
  },
  {
    rule: 'B6',
    title: 'the bullet markers give lists',
    input: '- a\n\n+ b\n\n* c\n',
    tree: 'ul*(li(p("a")) li(p("b")) li(p("c")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]}],[{"t":"Para","c":[{"t":"Str","c":"b"}]}],[{"t":"Para","c":[{"t":"Str","c":"c"}]}]]}]',
  },
  {
    rule: 'B6',
    title: 'an ordered marker with a parenthesis gives a list',
    input: '1) a\n2) b\n',
    tree: 'ol1)(li(p("a")) li(p("b")))',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"OneParen"}],[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}],[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]}]',
  },
  {
    rule: 'B6',
    title: 'an ordered marker with nine digits gives a list',
    input: '123456789. a\n',
    tree: 'ol123456789.(li(p("a")))',
    pandoc:
      '[{"t":"OrderedList","c":[[123456789,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]}]',
  },
  {
    rule: 'B6',
    title: 'a list item ends at a less indented marker',
    input: '- a\n- b\n',
    tree: 'ul(li(p("a")) li(p("b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}],[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'B7',
    title: 'a change of the bullet character does not start a new list',
    input: '- a\n+ b\n',
    tree: 'ul(li(p("a")) li(p("b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}],[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'B8',
    title: 'a letter marker gives a raw block',
    input: 'a. x\n',
    tree: 'raw:list-marker"a. x"',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"LowerAlpha"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]]]}]',
  },
  {
    rule: 'B8',
    title: 'a Roman numeral marker gives a raw block',
    input: 'IV. x\n',
    tree: 'raw:list-marker"IV. x"',
    pandoc:
      '[{"t":"OrderedList","c":[[4,{"t":"UpperRoman"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]]]}]',
  },
  {
    rule: 'B8',
    title: 'a marker in parentheses gives a raw block',
    input: '(1) x\n',
    tree: 'raw:list-marker"(1) x"',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"TwoParens"}],[[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]]]}]',
  },
  {
    rule: 'B8',
    title: 'an example marker gives a raw block',
    input: '@. x\n',
    tree: 'raw:list-marker"@. x"',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Example"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]]]}]',
  },
  {
    rule: 'B8',
    title: 'an example label marker gives a raw block',
    input: '@smith2020. We found\n',
    tree: 'raw:list-marker"@smith2020. We found"',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Example"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"We"},{"t":"Space"},{"t":"Str","c":"found"}]}]]]}]',
  },
  {
    rule: 'B8',
    title: 'one uppercase letter with one space is text',
    input: 'A. x\n',
    tree: 'p("A. x")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"A."},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'B8',
    title: 'one uppercase letter with two spaces gives a raw block',
    input: 'A.  x\n',
    tree: 'raw:list-marker"A.  x"',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"UpperAlpha"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]]]}]',
  },
  {
    rule: 'B8',
    title: 'p. before a digit is not a marker',
    input: 'p. 3\n',
    tree: 'p("p. 3")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3"}]}]',
  },
  {
    rule: 'B9',
    title: 'a nested ordered list must start at 1',
    input: '- a\n\n  2. b\n',
    tree: 'ul*(li(p("a") p("2. b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"2."},{"t":"Space"},{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'B9',
    title: 'a nested ordered list that starts at 1',
    input: '- a\n\n  1. b\n',
    tree: 'ul*(li(p("a") ol1.(li(p("b")))))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]}]]}]',
  },
  {
    rule: 'B10',
    title: 'a tilde fence does not end a paragraph',
    input: 'a\n~~~\nx\n~~~\n',
    tree: 'p("a\\n" raw:subscript"~~" "~\\nx\\n" raw:subscript"~~" "~")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Subscript","c":[]},{"t":"Str","c":"~"},{"t":"SoftBreak"},{"t":"Str","c":"x"},{"t":"SoftBreak"},{"t":"Subscript","c":[]},{"t":"Str","c":"~"}]}]',
  },
  {
    rule: 'B11',
    title: 'a fence with one word gives a language',
    input: '```python\nx\n```\n',
    tree: 'code(python)"x"',
    pandoc: '[{"t":"CodeBlock","c":[["",["python"],[]],"x"]}]',
  },
  {
    rule: 'B11',
    title: 'a fence with an attribute block gives a raw block',
    input: '```{.r}\nx\n```\n',
    tree: 'raw:fenced-code-attributes"```{.r}\\nx\\n```"',
    pandoc: '[{"t":"CodeBlock","c":[["",["r"],[]],"x"]}]',
  },
  {
    rule: 'B11',
    title: 'a fence with two words is text',
    input: '```a b\nx\n```\n',
    tree: 'p(code"a b x ")',
    pandoc: '[{"t":"Para","c":[{"t":"Code","c":[["",[],[]],"a b x"]}]}]',
  },
  {
    rule: 'B12',
    title: 'a fence with no closing fence is text',
    input: '```\na\n\nb\n',
    tree: 'p("```\\na") p("b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"```"},{"t":"SoftBreak"},{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'B13',
    title: 'indented code',
    input: '    x\n',
    tree: 'code()"x"',
    pandoc: '[{"t":"CodeBlock","c":[["",[],[]],"x"]}]',
  },
  {
    rule: 'B14',
    title: 'an HTML block at a block start',
    input: '<div>\na\n</div>\n',
    tree: 'raw:html-block"<div>\\na\\n</div>"',
    pandoc:
      '[{"t":"RawBlock","c":["html","<div>"]},{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"RawBlock","c":["html","</div>"]}]',
  },
  {
    rule: 'B14',
    title: 'an HTML comment at a block start',
    input: '<!-- a -->\n',
    tree: 'raw:html-block"<!-- a -->"',
    pandoc: '[{"t":"RawBlock","c":["html","<!-- a -->"]}]',
  },
  {
    rule: 'B15',
    title: 'a pipe table',
    input: '| a | b |\n|---|---|\n| 1 | 2 |\n',
    tree: 'table[--](row(cell("a") cell("b")) row(cell("1") cell("2")))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"1"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"2"}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'B16',
    title: 'a simple table gives a raw block',
    input: '  a     b\n  ---  ---\n  1     2\n',
    // The raw block keeps the indentation of its first line: it gives the column alignment.
    tree: 'raw:pandoc-table"  a     b\\n  ---  ---\\n  1     2"',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignLeft"},{"t":"ColWidthDefault"}],[{"t":"AlignCenter"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"1"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"2"}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'B16',
    title: 'a grid table gives a raw block',
    input: '+---+---+\n| a | b |\n+---+---+\n',
    tree: 'raw:pandoc-table"+---+---+\\n| a | b |\\n+---+---+"',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidth","c":0.05555555555555555}],[{"t":"AlignDefault"},{"t":"ColWidth","c":0.05555555555555555}]],[["",[],[]],[]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'B17',
    title: 'a line block gives a raw block',
    input: '| a\n| b\n',
    tree: 'raw:line-block"| a\\n| b"',
    pandoc: '[{"t":"LineBlock","c":[[{"t":"Str","c":"a"}],[{"t":"Str","c":"b"}]]}]',
  },
  {
    rule: 'B18',
    title: 'a definition list gives a raw block',
    input: 'Term\n: Definition\n',
    tree: 'raw:definition-list"Term\\n: Definition"',
    pandoc:
      '[{"t":"DefinitionList","c":[[[{"t":"Str","c":"Term"}],[[{"t":"Plain","c":[{"t":"Str","c":"Definition"}]}]]]]}]',
  },
  {
    rule: 'B19',
    title: 'a YAML block gives a raw block',
    input: 'a\n\n---\nkey: value\n---\n',
    tree: 'p("a") raw:yaml-block"---\\nkey: value\\n---"',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"}]}]',
  },
  {
    rule: 'B20',
    title: 'a TeX environment gives a raw block',
    input: '\\begin{figure}\nx\n\\end{figure}\n',
    tree: 'raw:tex-block"\\\\begin{figure}\\nx\\n\\\\end{figure}"',
    pandoc: '[{"t":"RawBlock","c":["tex","\\\\begin{figure}\\nx\\n\\\\end{figure}"]}]',
  },
  {
    rule: 'B20',
    title: 'a math environment is a raw inline',
    input: '\\begin{aligned}\nx\n\\end{aligned}\n',
    tree: 'raw:tex-block"\\\\begin{aligned}\\nx\\n\\\\end{aligned}"',
    pandoc: '[{"t":"RawBlock","c":["tex","\\\\begin{aligned}\\nx\\n\\\\end{aligned}"]}]',
  },
  {
    rule: 'B21',
    title: 'a title block gives a raw block',
    input: '% Title\n',
    tree: 'raw:title-block"% Title"',
    pandoc: '[]',
  },
  {
    rule: 'B22',
    title: 'a reference definition gives a raw block',
    input: '[a]: /u\n\n[a]\n',
    tree: 'raw:reference-definition"[a]: /u" p(raw:reference-link"[a]")',
    pandoc: '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"a"}],["/u",""]]}]}]',
  },
  {
    rule: 'B22',
    title: 'a citation group label is not a definition',
    input: '[@a]: x\n',
    tree: 'p(cite.b(@a) ": x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a]"}]]},{"t":"Str","c":":"},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'B23',
    title: 'a footnote definition',
    input: 'a[^1]\n\n[^1]: b\n',
    tree: 'p("a" fnref[1]) fn[1](p("b"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"b"}]}]}]}]',
  },
  {
    rule: 'D1',
    title: 'a fenced div gives a div node (M2b rule D1 replaces rule B24)',
    input: '::: note\na\n:::\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))',
    pandoc: '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'D9',
    title:
      'a fenced div with no closing line ends at the end of the text (M2b rule D9 replaces rule B24)',
    input: '::: note\na\n',
    tree: 'div{"id":null,"classes":["note"],"keyValues":[]}(p("a"))',
    pandoc: '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'C1',
    title: 'a key with internal punctuation',
    input: '@smith:2020.a x\n',
    tree: 'p(cite.t(@smith:2020.a) " x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"smith:2020.a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@smith:2020.a"}]]},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'C1',
    title: 'punctuation at the end of a key is not part of the key',
    input: '@smith2020. x\n',
    tree: 'raw:list-marker"@smith2020. x"',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Example"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]]]}]',
  },
  {
    rule: 'C1',
    title: 'a key can start with an underscore',
    input: '@_a x\n',
    tree: 'p(cite.t(@_a) " x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"_a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@_a"}]]},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'C1',
    title: 'a colon and two slashes are part of a key',
    input: '@http://a x\n',
    tree: 'p(cite.t(@http://a) " x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"http://a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@http://a"}]]},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'C2',
    title: 'a braced key',
    input: '@{a b} x\n',
    tree: 'p("@{a b} x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"@{a"},{"t":"Space"},{"t":"Str","c":"b}"},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'C2',
    title: 'a braced key with punctuation at the end',
    input: '@{a.} x\n',
    tree: 'p(cite.t(@a.) " x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a.","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a."}]]},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'C2',
    title: 'a braced key with balanced braces',
    input: '@{a{b}c} x\n',
    tree: 'p(cite.t(@a{b}c) " x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a{b}c","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a{b}c"}]]},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'C3',
    title: 'a key after a letter is text',
    input: 'a@b\n',
    tree: 'p("a@b")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a@b"}]}]',
  },
  {
    rule: 'C3',
    title: 'a key after a full stop is text',
    input: 'a.@b\n',
    tree: 'p("a.@b")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a.@b"}]}]',
  },
  {
    rule: 'C3',
    title: 'a key after an escaped full stop',
    input: 'a\\.@b\n',
    tree: 'p("a." cite.t(@b))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a."},{"t":"Cite","c":[[{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@b"}]]}]}]',
  },
  {
    rule: 'C3',
    title: 'a hyphen before the at sign suppresses the author',
    input: '-@a says\n',
    tree: 'p(cite.t(-@a) " says")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"SuppressAuthor"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Space"},{"t":"Str","c":"says"}]}]',
  },
  {
    rule: 'C4',
    title: 'a bracketed group',
    input: '[@a; @b]\n',
    tree: 'p(cite.b(@a; @b))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0},{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a;"},{"t":"Space"},{"t":"Str","c":"@b]"}]]}]}]',
  },
  {
    rule: 'C4',
    title: 'a bracketed group with white space inside the brackets',
    input: '[ @a ]\n',
    tree: 'p(cite.b(@a))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"["},{"t":"Space"},{"t":"Str","c":"@a"},{"t":"Space"},{"t":"Str","c":"]"}]]}]}]',
  },
  {
    rule: 'C4',
    title: 'a parenthesis after the bracket stops the group',
    input: '[@a](u)\n',
    tree: 'p(link<"u">(cite.t(@a)))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]}],["u",""]]}]}]',
  },
  {
    rule: 'C5',
    title: 'an item with a prefix and a suffix',
    input: '[see @a, p. 3]\n',
    tree: 'p(cite.b("see" @a ", p. 3"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[{"t":"Str","c":"see"}],"citationSuffix":[{"t":"Str","c":","},{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3"}],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[see"},{"t":"Space"},{"t":"Str","c":"@a,"},{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3]"}]]}]}]',
  },
  {
    rule: 'C5',
    title: 'a prefix with a semicolon is not valid',
    input: '[a; b @c]\n',
    tree: 'p("[a; b " cite.t(@c) "]")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"[a;"},{"t":"Space"},{"t":"Str","c":"b"},{"t":"Space"},{"t":"Cite","c":[[{"citationId":"c","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@c"}]]},{"t":"Str","c":"]"}]}]',
  },
  {
    rule: 'C6',
    title: 'a semicolon in a code span has no effect',
    input: '[@a `;` x]\n',
    tree: 'p(cite.b(@a " `;` x"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[{"t":"Space"},{"t":"Code","c":[["",[],[]],";"]},{"t":"Space"},{"t":"Str","c":"x"}],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a"},{"t":"Space"},{"t":"Str","c":"`;`"},{"t":"Space"},{"t":"Str","c":"x]"}]]}]}]',
  },
  {
    rule: 'C6',
    title: 'a closing bracket in math has no effect',
    input: '[@a $]$ x]\n',
    tree: 'p(cite.b(@a " $]$ x"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[{"t":"Space"},{"t":"Math","c":[{"t":"InlineMath"},"]"]},{"t":"Space"},{"t":"Str","c":"x"}],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a"},{"t":"Space"},{"t":"Str","c":"$]$"},{"t":"Space"},{"t":"Str","c":"x]"}]]}]}]',
  },
  {
    rule: 'C6',
    title: 'a key in a citation list is one unit',
    input: '[@{a$}; @b]\n',
    tree: 'p(cite.b(@a$; @b))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a$","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0},{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@{a$};"},{"t":"Space"},{"t":"Str","c":"@b]"}]]}]}]',
  },
  {
    rule: 'C7',
    title: 'a suffix after white space starts with a space',
    input: '[@a p. 3]\n',
    tree: 'p(cite.b(@a " p. 3"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3"}],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a"},{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3]"}]]}]}]',
  },
  {
    rule: 'C7',
    title: 'a suffix with no white space before it',
    input: '[@a, p. 3]\n',
    tree: 'p(cite.b(@a ", p. 3"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[{"t":"Str","c":","},{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3"}],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a,"},{"t":"Space"},{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3]"}]]}]}]',
  },
  {
    rule: 'C7',
    title: 'a line end in an affix becomes a space',
    input: '[see\nalso @a]\n',
    tree: 'p(cite.b("see also" @a))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[{"t":"Str","c":"see"},{"t":"SoftBreak"},{"t":"Str","c":"also"}],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[see"},{"t":"SoftBreak"},{"t":"Str","c":"also"},{"t":"Space"},{"t":"Str","c":"@a]"}]]}]}]',
  },
  {
    rule: 'C8',
    title: 'an empty item stops the group',
    input: '[@a;]\n',
    tree: 'p("[" cite.t(@a) ";]")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"["},{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Str","c":";]"}]}]',
  },
  {
    rule: 'C8',
    title: 'an item with no key stops the group',
    input: '[@a; and so on]\n',
    tree: 'p("[" cite.t(@a) "; and so on]")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"["},{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Str","c":";"},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Str","c":"so"},{"t":"Space"},{"t":"Str","c":"on]"}]}]',
  },
  {
    rule: 'C9',
    title: 'a textual group with a suffix in brackets',
    input: '@a [p. 3]\n',
    tree: 'p(cite.t(@a "p. 3"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3"}],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"},{"t":"Space"},{"t":"Str","c":"[p."},{"t":"Space"},{"t":"Str","c":"3]"}]]}]}]',
  },
  {
    rule: 'C9',
    title: 'a textual group with more items in brackets',
    input: '@a [@b; @c]\n',
    tree: 'p(cite.t(@a; @b; @c))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0},{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0},{"citationId":"c","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"},{"t":"Space"},{"t":"Str","c":"[@b;"},{"t":"Space"},{"t":"Str","c":"@c]"}]]}]}]',
  },
  {
    rule: 'C9',
    title: 'a textual group with a suffix and more items',
    input: '@a [p. 3; @b]\n',
    tree: 'p(cite.t(@a "p. 3"; @b))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"3"}],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0},{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"},{"t":"Space"},{"t":"Str","c":"[p."},{"t":"Space"},{"t":"Str","c":"3;"},{"t":"Space"},{"t":"Str","c":"@b]"}]]}]}]',
  },
  {
    rule: 'C10',
    title: 'a line with a citation group and a colon is a paragraph',
    input: '[@a]: x\n',
    tree: 'p(cite.b(@a) ": x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a]"}]]},{"t":"Str","c":":"},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'C11',
    title: 'a footnote call after a key is not part of the group',
    input: '@a [^1]\n\n[^1]: b\n',
    tree: 'p(cite.t(@a) " " fnref[1]) fn[1](p("b"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Space"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"b"}]}]}]}]',
  },
  {
    rule: 'C11',
    title: 'a bracket with a parenthesis after it is not part of the group',
    input: '@a [b](u)\n',
    tree: 'p(cite.t(@a) " " link<"u">("b"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Space"},{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"b"}],["u",""]]}]}]',
  },
  {
    rule: 'C11',
    title: 'a reference label after a key is not part of the group',
    input: '@a [ref]\n\n[ref]: /u\n',
    tree: 'p(cite.t(@a) " " raw:reference-link"[ref]") raw:reference-definition"[ref]: /u"',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Space"},{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"ref"}],["/u",""]]}]}]',
  },
  {
    rule: 'C12',
    title: 'an example label at a block start is a marker',
    input: '@a. x\n',
    tree: 'raw:list-marker"@a. x"',
    pandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Example"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]]]}]',
  },
  {
    rule: 'C13',
    title: 'an emphasis opener with no closer stops the group',
    input: '[*@a]\n',
    tree: 'p("[*" cite.t(@a) "]")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"[*"},{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Str","c":"]"}]}]',
  },
  {
    rule: 'C13',
    title: 'an emphasis span with a key in it stops the group',
    input: '[*@a* b]\n',
    tree: 'p("[" em(cite.t(@a)) " b]")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"["},{"t":"Emph","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]}]},{"t":"Space"},{"t":"Str","c":"b]"}]}]',
  },
  {
    rule: 'C13',
    title: 'emphasis in a suffix',
    input: '[@a *b*]\n',
    tree: 'p(cite.b(@a " *b*"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[{"t":"Space"},{"t":"Emph","c":[{"t":"Str","c":"b"}]}],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a"},{"t":"Space"},{"t":"Str","c":"*b*]"}]]}]}]',
  },
  {
    rule: 'X1',
    title: 'white space after the opening dollar sign gives text',
    input: '$ x$\n',
    tree: 'p("$ x$")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"$"},{"t":"Space"},{"t":"Str","c":"x$"}]}]',
  },
  {
    rule: 'X2',
    title: 'a digit after the closing dollar sign gives text',
    input: '$x$5\n',
    tree: 'p("$x$5")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"$x$5"}]}]',
  },
  {
    rule: 'X2',
    title: 'white space before the closing dollar sign gives text',
    input: '$x $\n',
    tree: 'p("$x $")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"$x"},{"t":"Space"},{"t":"Str","c":"$"}]}]',
  },
  {
    rule: 'X3',
    title: 'display math',
    input: '$$x$$\n',
    tree: 'p($$"x")',
    pandoc: '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]}]}]',
  },
  {
    rule: 'X3',
    title: 'display math with an empty value',
    input: '$$ $$\n',
    tree: 'p($$"")',
    pandoc: '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},""]}]}]',
  },
  {
    rule: 'X3',
    title: 'four dollar signs are text',
    input: '$$$$\n',
    tree: 'p("$$$$")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"$$$$"}]}]',
  },
  {
    rule: 'X3',
    title: 'a blank line ends the search for display math',
    input: '$$x\n\ny$$\n',
    tree: 'p("$$x") p("y$$")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"$$x"}]},{"t":"Para","c":[{"t":"Str","c":"y$$"}]}]',
  },
  {
    rule: 'X4',
    title: 'an escaped dollar sign does not close',
    input: '$a\\$b$\n',
    tree: 'p($"a\\\\$b")',
    pandoc: '[{"t":"Para","c":[{"t":"Math","c":[{"t":"InlineMath"},"a\\\\$b"]}]}]',
  },
  {
    rule: 'X5',
    title: 'a dollar sign in a brace group does not close',
    input: '$\\text{a $ b}$\n',
    tree: 'p($"\\\\text{a $ b}")',
    pandoc: '[{"t":"Para","c":[{"t":"Math","c":[{"t":"InlineMath"},"\\\\text{a $ b}"]}]}]',
  },
  {
    rule: 'X6',
    title: 'a TeX comment with no line end after it is text',
    input: '$5%$\n',
    tree: 'p("$5%$")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"$5%$"}]}]',
  },
  {
    rule: 'X6',
    title: 'a dollar sign in a TeX comment does not close',
    input: '$a % $\nb$\n',
    tree: 'p($"a % $\\nb")',
    pandoc: '[{"t":"Para","c":[{"t":"Math","c":[{"t":"InlineMath"},"a % $\\nb"]}]}]',
  },
  {
    rule: 'X7',
    title: 'the value has no white space at the ends',
    input: '$$ x $$\n',
    tree: 'p($$"x")',
    pandoc: '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]}]}]',
  },
  {
    rule: 'X8',
    title: 'inline math keeps a line end',
    input: '$a\nb$\n',
    tree: 'p($"a\\nb")',
    pandoc: '[{"t":"Para","c":[{"t":"Math","c":[{"t":"InlineMath"},"a\\nb"]}]}]',
  },
  {
    rule: 'X8',
    title: 'a blank line ends inline math',
    input: '$a\n\nb$\n',
    tree: 'p("$a") p("b$")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"$a"}]},{"t":"Para","c":[{"t":"Str","c":"b$"}]}]',
  },
  {
    rule: 'X9',
    title: 'two inline math nodes next to each other',
    input: '$x$$y$\n',
    tree: 'p($"x" $"y")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"InlineMath"},"x"]},{"t":"Math","c":[{"t":"InlineMath"},"y"]}]}]',
  },
  {
    rule: 'X9',
    title: 'display math with a dollar sign at the start',
    input: '$$$x$$$\n',
    tree: 'p($$"$x" "$")',
    pandoc: '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"$x"]},{"t":"Str","c":"$"}]}]',
  },
  {
    rule: 'X10',
    title: 'amounts of money are text',
    input: '$5 and $6\n',
    tree: 'p("$5 and $6")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"$5"},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Str","c":"$6"}]}]',
  },
  {
    rule: 'X10',
    title: 'a dollar sign after a letter is text',
    input: 'US$5\n',
    tree: 'p("US$5")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"US$5"}]}]',
  },
  {
    rule: 'F1',
    title: 'a label with a caret gives raw nodes',
    input: 'a[^a^b]\n\n[^a^b]: x\n',
    tree: 'p("a" raw:reference-link"[^a^b]") raw:footnote-definition"[^a^b]: x"',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Link","c":[["",[],[]],[{"t":"Superscript","c":[{"t":"Str","c":"a"}]},{"t":"Str","c":"b"}],["x",""]]}]}]',
  },
  {
    rule: 'F2',
    title: 'a call with no definition is text',
    input: 'a[^1]\n',
    tree: 'p("a[^1]")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a[^1]"}]}]',
  },
  {
    rule: 'F2',
    title: 'the match of a label is case-sensitive',
    input: 'a[^A]\n\n[^a]: x\n',
    tree: 'p("a[^A]") fn[a](p("x"))',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a[^A]"}]}]',
  },
  {
    rule: 'F3',
    title: 'a definition starts after a definition with no blank line',
    input: 'a[^1][^2]\n\n[^1]: x\n[^2]: y\n',
    tree: 'p("a" fnref[1] fnref[2]) fn[1](p("x")) fn[2](p("y"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"x"}]}]},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"y"}]}]}]}]',
  },
  {
    rule: 'F3',
    title: 'a definition does not end a paragraph',
    input: 'a[^1]\n[^1]: x\n',
    tree: 'p("a[^1]\\n[^1]: x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a[^1]"},{"t":"SoftBreak"},{"t":"Str","c":"[^1]:"},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'F4',
    title: 'an indented line continues a definition',
    input: 'a[^1]\n\n[^1]: x\n\n    y\n',
    tree: 'p("a" fnref[1]) fn[1](p("x") p("y"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"x"}]},{"t":"Para","c":[{"t":"Str","c":"y"}]}]}]}]',
  },
  {
    rule: 'F4',
    title: 'a line with less indentation after a blank line ends a definition',
    input: 'a[^1]\n\n[^1]: x\n\ny\n',
    tree: 'p("a" fnref[1]) fn[1](p("x")) p("y")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"x"}]}]}]},{"t":"Para","c":[{"t":"Str","c":"y"}]}]',
  },
  {
    rule: 'F5',
    title: 'a call in a footnote definition is text',
    input: 'a[^1][^2]\n\n[^1]: x[^2]\n\n[^2]: y\n',
    tree: 'p("a" fnref[1] fnref[2]) fn[1](p("x[^2]")) fn[2](p("y"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"x[^2]"}]}]},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"y"}]}]}]}]',
  },
  {
    rule: 'F6',
    title: 'two definitions with the same label stay',
    input: 'a[^1]\n\n[^1]: x\n\n[^1]: y\n',
    tree: 'p("a" fnref[1]) fn[1](p("x")) fn[1](p("y"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"y"}]}]}]}]',
  },
  {
    rule: 'F7',
    title: 'a definition with no call stays',
    input: 'a\n\n[^1]: x\n',
    tree: 'p("a") fn[1](p("x"))',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"}]}]',
  },
  {
    rule: 'F8',
    title: 'an inline note gives a raw inline',
    input: 'a^[b]\n',
    tree: 'p("a" raw:inline-note"^[b]")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Note","c":[{"t":"Para","c":[{"t":"Str","c":"b"}]}]}]}]',
  },
  {
    rule: '7.7',
    title: 'attributes after a code span give a raw inline',
    input: 'a `x`{.r}\n',
    tree: 'p("a " raw:attributes"`x`{.r}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Code","c":[["",["r"],[]],"x"]}]}]',
  },
  {
    rule: 'SP1',
    title:
      'a bracketed span gives a span node (M2b rule SP1 replaces the raw inline of Section 7.7)',
    input: '[text]{.class}\n',
    tree: 'p(span{"id":null,"classes":["class"],"keyValues":[]}("text"))',
    pandoc: '[{"t":"Para","c":[{"t":"Span","c":[["",["class"],[]],[{"t":"Str","c":"text"}]]}]}]',
  },
  {
    rule: 'H1',
    title:
      'attributes after a heading give the heading attributes (M2b rule H1 replaces the raw inline of Section 7.7)',
    input: '## Title {#sec:x}\n',
    tree: 'h2{"id":"sec:x","classes":[],"keyValues":[]}("Title")',
    pandoc: '[{"t":"Header","c":[2,["sec:x",[],[]],[{"t":"Str","c":"Title"}]]}]',
  },
  {
    rule: '7.7',
    title: 'an image gives a raw inline',
    input: '![alt](src.png)\n',
    tree: 'p(raw:image"![alt](src.png)")',
    pandoc:
      '[{"t":"Figure","c":[["",[],[]],[null,[{"t":"Plain","c":[{"t":"Str","c":"alt"}]}]],[{"t":"Plain","c":[{"t":"Image","c":[["",[],[]],[{"t":"Str","c":"alt"}],["src.png",""]]}]}]]}]',
  },
  {
    rule: 'MA1',
    title:
      'an equation label after display math gives the label (M2b rule MA1 replaces the raw inline of Section 7.7)',
    input: '$$ x $$ {#eq:id}\n',
    tree: 'p($${"id":"eq:id","classes":[],"keyValues":[]}"x")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"DisplayMath"},"x"]},{"t":"Space"},{"t":"Str","c":"{#eq:id}"}]}]',
  },
  {
    rule: '7.7',
    title: 'a strikeout gives a raw inline',
    input: '~~x~~\n',
    tree: 'p(raw:strikeout"~~x~~")',
    pandoc: '[{"t":"Para","c":[{"t":"Strikeout","c":[{"t":"Str","c":"x"}]}]}]',
  },
  {
    rule: '7.7',
    title: 'a subscript gives a raw inline',
    input: 'H~2~O\n',
    tree: 'p("H" raw:subscript"~2~" "O")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"H"},{"t":"Subscript","c":[{"t":"Str","c":"2"}]},{"t":"Str","c":"O"}]}]',
  },
  {
    rule: '7.7',
    title: 'a superscript gives a raw inline',
    input: 'x^2^\n',
    tree: 'p("x" raw:superscript"^2^")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"x"},{"t":"Superscript","c":[{"t":"Str","c":"2"}]}]}]',
  },
  {
    rule: '7.7',
    title: 'a TeX command gives a raw inline',
    input: 'a \\cite{x} b\n',
    tree: 'p("a " raw:tex-inline"\\\\cite{x}" " b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"RawInline","c":["tex","\\\\cite{x}"]},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: '7.7',
    title: 'a TeX command with a space before the group',
    input: 'a \\x {a}\n',
    tree: 'p("a " raw:tex-inline"\\\\x {a}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"RawInline","c":["tex","\\\\x {a}"]}]}]',
  },
  {
    rule: '7.7',
    title: 'an HTML tag gives a raw inline',
    input: 'a <span>b</span>\n',
    tree: 'p("a " raw:html-inline"<span>" "b" raw:html-inline"</span>")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"RawInline","c":["html","<span>"]},{"t":"Str","c":"b"},{"t":"RawInline","c":["html","</span>"]}]}]',
  },
  {
    rule: 'T1',
    title: 'a pipe table does not end a paragraph',
    input: 'a\n| b | c |\n|---|---|\n',
    tree: 'p("a\\n| b | c |\\n|---|---|")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"|"},{"t":"Space"},{"t":"Str","c":"b"},{"t":"Space"},{"t":"Str","c":"|"},{"t":"Space"},{"t":"Str","c":"c"},{"t":"Space"},{"t":"Str","c":"|"},{"t":"SoftBreak"},{"t":"Str","c":"|---|---|"}]}]',
  },
  {
    rule: 'T2',
    title: 'a pipe in a code span does not split the header row',
    input: '| `a|b` |\n|---|\n',
    tree: 'table[-](row(cell(code"a|b")))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Code","c":[["",[],[]],"a|b"]}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T3',
    title: 'the delimiter row gives the number of columns',
    input: '| a | b | c |\n|---|---|\n',
    tree: 'raw:pipe-table-shape"| a | b | c |\\n|---|---|"',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T4',
    title: 'a line with no pipe ends the table',
    input: '| a | b |\n|---|---|\n| 1 | 2 |\nc\n',
    tree: 'table[--](row(cell("a") cell("b")) row(cell("1") cell("2"))) p("c")',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"1"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"2"}]}]]]]]]],[["",[],[]],[]]]},{"t":"Para","c":[{"t":"Str","c":"c"}]}]',
  },
  {
    rule: 'T5',
    title: 'a pipe in math does not split a cell',
    input: '| $a|b$ | c |\n|---|---|\n',
    tree: 'table[--](row(cell($"a|b") cell("c")))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Math","c":[{"t":"InlineMath"},"a|b"]}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"c"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T5',
    title: 'an escaped pipe is part of the cell',
    input: '| a\\|b | c |\n|---|---|\n',
    tree: 'table[--](row(cell("a|b") cell("c")))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a|b"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"c"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T5',
    title: 'a tag with a name that is not valid does not stop a split',
    input: '| <a; b | c> |\n|---|---|\n',
    tree: 'table[--](row(cell("<a; b") cell("c>")))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"<a;"},{"t":"Space"},{"t":"Str","c":"b"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"c>"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T6',
    title: 'the parser removes the spaces around the cell text',
    input: '|   a   | b |\n|---|---|\n',
    tree: 'table[--](row(cell("a") cell("b")))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T7',
    title: 'a short row gets empty cells',
    input: '| a | b |\n|---|---|\n| 1 |\n',
    tree: 'table[--](row(cell("a") cell("b")) row(cell("1") cell()))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"1"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T8',
    title: 'a row with more cells gives a raw block',
    input: '| a | b |\n|---|---|\n| 1 | 2 | 3 |\n',
    tree: 'raw:pipe-table-shape"| a | b |\\n|---|---|\\n| 1 | 2 | 3 |"',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"1"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"2"}]}]]]]]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T9',
    title: 'the alignment of each column',
    input: '| a | b | c | d |\n|:--|--:|:-:|---|\n',
    tree: 'table[lrc-](row(cell("a") cell("b") cell("c") cell("d")))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignLeft"},{"t":"ColWidthDefault"}],[{"t":"AlignRight"},{"t":"ColWidthDefault"}],[{"t":"AlignCenter"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"c"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"d"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T10',
    title: 'a wide table gets column widths',
    input: `| ${'a'.repeat(40)} | b |\n|---|---|\n`,
    tree: 'table[--](row(cell("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") cell("b")))',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T11',
    title: 'a caption after a table gives a raw block',
    input: '| a |\n|---|\n\n: Caption\n',
    tree: 'raw:table-caption"| a |\\n|---|\\n\\n: Caption"',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[{"t":"Plain","c":[{"t":"Str","c":"Caption"}]}]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'T11',
    title: 'a caption with the word Table gives a raw block',
    input: 'Table: Caption\n\n| a |\n|---|\n',
    tree: 'raw:table-caption"Table: Caption\\n\\n| a |\\n|---|"',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[{"t":"Plain","c":[{"t":"Str","c":"Caption"}]}]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'I1',
    title: 'emphasis and strong emphasis',
    input: '*a* **b** _c_\n',
    tree: 'p(em("a") " " strong("b") " " em("c"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Emph","c":[{"t":"Str","c":"a"}]},{"t":"Space"},{"t":"Strong","c":[{"t":"Str","c":"b"}]},{"t":"Space"},{"t":"Emph","c":[{"t":"Str","c":"c"}]}]}]',
  },
  {
    rule: 'I2',
    title: 'a code span with a line end',
    input: '`a\nb`\n',
    tree: 'p(code"a b")',
    pandoc: '[{"t":"Para","c":[{"t":"Code","c":[["",[],[]],"a b"]}]}]',
  },
  {
    rule: 'I3',
    title: 'an inline link with a title',
    input: '[a](/u "T")\n',
    tree: 'p(link<"/u" "T">("a"))',
    pandoc: '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"a"}],["/u","T"]]}]}]',
  },
  {
    rule: 'I3',
    title: 'the parser decodes the destination of a link',
    input: '[a](/a%20b&amp;c)\n',
    tree: 'p(link<"/a%20b&c">("a"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"a"}],["/a%20b&c",""]]}]}]',
  },
  {
    rule: 'I4',
    title: 'an autolink',
    input: '<https://example.org>\n',
    tree: 'p(link<"https://example.org">("https://example.org"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",["uri"],[]],[{"t":"Str","c":"https://example.org"}],["https://example.org",""]]}]}]',
  },
  {
    rule: 'I4',
    title: 'an e-mail autolink',
    input: '<a@example.org>\n',
    tree: 'p(link<"mailto:a@example.org">("a@example.org"))',
    pandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",["email"],[]],[{"t":"Str","c":"a@example.org"}],["mailto:a@example.org",""]]}]}]',
  },
  {
    rule: 'I4',
    title: 'an autolink with a scheme that Pandoc does not know',
    input: '<foo:bar>\n',
    tree: 'p(raw:html-inline"<foo:bar>")',
    pandoc: '[{"t":"Para","c":[{"t":"RawInline","c":["html","<foo:bar>"]}]}]',
  },
  {
    rule: 'I5',
    title: 'a backslash at the line end gives a hard break',
    input: 'a\\\nb\n',
    tree: 'p("a" br "b")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"LineBreak"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'I5',
    title: 'two spaces at the line end give a hard break',
    input: 'a  \nb\n',
    tree: 'p("a" br "b")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"LineBreak"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'I6',
    title: 'an escaped punctuation character',
    input: '\\*a\\*\n',
    tree: 'p("*a*")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"*a*"}]}]',
  },
  {
    rule: 'I7',
    title: 'an escaped space gives a no-break space',
    input: 'a\\ b\n',
    tree: 'p("a\u00a0b")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a\u00a0b"}]}]',
  },
  {
    rule: 'I8',
    title: 'character references',
    input: '&amp; &#169;\n',
    tree: 'p("& ©")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"&"},{"t":"Space"},{"t":"Str","c":"©"}]}]',
  },
  {
    rule: 'I9',
    title: 'a bare URL is text',
    input: 'http://example.org\n',
    tree: 'p("http://example.org")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"http://example.org"}]}]',
  },
  {
    rule: 'I10',
    title: 'quotes and dashes stay as they are',
    input: '"a" -- b...\n',
    tree: 'p("\\"a\\" -- b...")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"\\"a\\""},{"t":"Space"},{"t":"Str","c":"--"},{"t":"Space"},{"t":"Str","c":"b..."}]}]',
  },
  {
    rule: 'M1',
    title: 'a raw inline with a line end in it',
    input: 'a \\cite{x\ny}\n',
    tree: 'p("a " raw:tex-inline"\\\\cite{x\\ny}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"RawInline","c":["tex","\\\\cite{x\\ny}"]}]}]',
  },
  {
    rule: 'M3',
    title: 'a tab after a list marker',
    input: '-\ta\n',
    tree: 'ul(li(p("a")))',
    pandoc: '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: 'M4',
    title: 'a construct that cannot interrupt a paragraph',
    input: 'a\n# b\n',
    tree: 'p("a\\n# b")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"#"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: 'M5',
    title: 'a list marker in the list item of a block quote',
    input: '> - a\n>   - b\n',
    tree: 'quote(ul(li(p("a") ul(li(p("b"))))))',
    pandoc:
      '[{"t":"BlockQuote","c":[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]}]]}]}]',
  },
  {
    rule: 'M7',
    title: 'a citation group candidate deeper than 32 brackets is text',
    input: `${'['.repeat(33)}@a${']'.repeat(33)}\n`,
    tree: 'p("[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[" cite.b(@a) "]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]")',
    pandoc: null,
  },
  {
    rule: 'M7',
    title: 'a list marker deeper than 100 lists is text (a difference of Section 8.2)',
    input: `${'- '.repeat(101)}x\n`,
    tree: `${'ul(li('.repeat(100)}p("- x")${'))'.repeat(100)}`,
    pandoc: null,
    difference: true,
  },
  {
    rule: 'M8',
    title: 'a defined label after a key is a reference link',
    input: '@a [b]\n\n[b]: /u\n',
    tree: 'p(cite.t(@a) " " raw:reference-link"[b]") raw:reference-definition"[b]: /u"',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]},{"t":"Space"},{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"b"}],["/u",""]]}]}]',
  },
  {
    rule: '7.12',
    title: 'the match of a block tag is not case-sensitive',
    input: 'a\n<DIV>\nb\n</DIV>\n',
    tree: 'p("a") raw:html-block"<DIV>\\nb\\n</DIV>"',
    pandoc:
      '[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"RawBlock","c":["html","<DIV>"]},{"t":"Plain","c":[{"t":"Str","c":"b"}]},{"t":"RawBlock","c":["html","</DIV>"]}]',
  },
  {
    rule: '7.12',
    title: 'an end tag of script is not a block tag',
    input: 'a\n</script>\n',
    tree: 'p("a\\n" raw:html-inline"</script>")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"RawInline","c":["html","</script>"]}]}]',
  },
  {
    rule: '7.12',
    title: 'a starred math environment stays inline',
    input: 'a\n\\begin{align*}\nx\n\\end{align*}\n',
    tree: 'p("a\\n" raw:tex-inline"\\\\begin{align*}\\nx\\n\\\\end{align*}")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"RawInline","c":["tex","\\\\begin{align*}\\nx\\n\\\\end{align*}"]}]}]',
  },
  {
    rule: 'B3',
    title:
      'an attribute block at the end of a setext heading line gives the heading attributes (M2b rule H1)',
    input: 'Results {#sec:results}\n===\n',
    tree: 'h1{"id":"sec:results","classes":[],"keyValues":[]}("Results")',
    pandoc: '[{"t":"Header","c":[1,["sec:results",[],[]],[{"t":"Str","c":"Results"}]]}]',
  },
  {
    rule: 'B3',
    title: 'an attribute block with no space before it ends a setext heading line (M2b rule H1)',
    input: 'Growth{.c}\n---\n',
    tree: 'h2{"id":null,"classes":["c"],"keyValues":[]}("Growth")',
    pandoc: '[{"t":"Header","c":[2,["",["c"],[]],[{"t":"Str","c":"Growth"}]]}]',
  },
  {
    rule: 'B3',
    title: 'a setext underline with indentation is paragraph text',
    input: 'Growth\n -\n',
    tree: 'p("Growth\\n-")',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"Growth"},{"t":"SoftBreak"},{"t":"Str","c":"-"}]}]',
  },
  {
    rule: 'B3',
    title: 'a setext underline with more indentation than the list item content is paragraph text',
    input: '- Growth\n   ---\n',
    tree: 'ul(li(p("Growth\\n---")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"Growth"},{"t":"SoftBreak"},{"t":"Str","c":"---"}]}]]}]',
  },
  {
    rule: 'B2',
    title: 'a closing number sign run after the attribute block makes the attribute block text',
    input: '## Growth {#sec:a} ##\n',
    tree: 'h2("Growth {#sec:a}")',
    pandoc:
      '[{"t":"Header","c":[2,["",[],[]],[{"t":"Str","c":"Growth"},{"t":"Space"},{"t":"Str","c":"{#sec:a}"}]]}]',
  },
  {
    rule: 'B14',
    title: 'text after a comment at a block start divides the paragraph (step P13)',
    input: '<!-- TODO --> Tumour growth\ntreated group.\n',
    tree: 'raw:html-block"<!-- TODO -->" p("Tumour growth\\ntreated group.")',
    pandoc:
      '[{"t":"RawBlock","c":["html","<!-- TODO -->"]},{"t":"Para","c":[{"t":"Str","c":"Tumour"},{"t":"Space"},{"t":"Str","c":"growth"},{"t":"SoftBreak"},{"t":"Str","c":"treated"},{"t":"Space"},{"t":"Str","c":"group."}]}]',
  },
  {
    rule: 'B14',
    title: 'a comment and a heading on one line stay one raw block (step P13)',
    input: '<!-- a --> # x\n',
    tree: 'raw:html-block"<!-- a --> # x"',
    pandoc:
      '[{"t":"RawBlock","c":["html","<!-- a -->"]},{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"x"}]]}]',
  },
  {
    rule: 'B14',
    title: 'a comment after white space at a paragraph start keeps the paragraph as a raw block',
    input: ' <?x?>\n[^1]: x\n',
    tree: 'raw:html-block" <?x?>\\n[^1]: x"',
    pandoc:
      '[{"t":"Para","c":[{"t":"RawInline","c":["html","<?x?>"]},{"t":"SoftBreak"},{"t":"Str","c":"[^1]:"},{"t":"Space"},{"t":"Str","c":"x"}]}]',
  },
  {
    rule: 'B14',
    title: 'a comment with a blank line keeps the next line of its text (step P13)',
    input: '<!-- a\n\nb --> after\nmore\n',
    tree: 'raw:html-block"<!-- a\\n\\nb --> after\\nmore"',
    pandoc:
      '[{"t":"RawBlock","c":["html","<!-- a\\n\\nb -->"]},{"t":"Para","c":[{"t":"Str","c":"after"},{"t":"SoftBreak"},{"t":"Str","c":"more"}]}]',
  },
  {
    rule: 'B14',
    title: 'a comment before a setext underline is in the heading',
    input: '<!-- a --> Title\n=====\n',
    tree: 'h1(raw:html-inline"<!-- a -->" " Title")',
    pandoc:
      '[{"t":"Header","c":[1,["",[],[]],[{"t":"RawInline","c":["html","<!-- a -->"]},{"t":"Space"},{"t":"Str","c":"Title"}]]}]',
  },
  {
    rule: 'B9',
    title: 'in a list item a number marker other than 1 ends the paragraph',
    input: '- a\n  2. b\n',
    tree: 'ul(li(p("a") p("2. b")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"Plain","c":[{"t":"Str","c":"2."},{"t":"Space"},{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: 'B9',
    title: 'in a list item a letter marker ends the paragraph and starts a raw block',
    input: '- a\n  a. c\n',
    tree: 'ul(li(p("a") raw:list-marker"a. c"))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"OrderedList","c":[[1,{"t":"LowerAlpha"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"c"}]}]]]}]]}]',
  },
  {
    rule: 'B9',
    title: 'in a list item the marker 01 starts a list at 1',
    input: '- a\n  01. b\n',
    tree: 'ul(li(p("a") ol1.(li(p("b")))))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]}]]}]',
  },
  {
    rule: 'B9',
    title: 'a marker line after a nested item ends the nested list',
    input: '- a\n  - b\n  2. d\n',
    tree: 'ul(li(p("a") ul(li(p("b"))) p("2. d")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]},{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]},{"t":"Plain","c":[{"t":"Str","c":"2."},{"t":"Space"},{"t":"Str","c":"d"}]}]]}]',
  },
  {
    rule: 'B9',
    title: 'a letter marker at the start of a line after a list item ends the list',
    input: '- a\nb. c\n',
    tree: 'ul(li(p("a"))) raw:list-marker"b. c"',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]},{"t":"OrderedList","c":[[2,{"t":"LowerAlpha"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"c"}]}]]]}]',
  },
  {
    rule: 'B9',
    title: 'a marker line in math does not end the paragraph of a list item',
    input: '- a $x\n  b. c$\n',
    tree: 'ul(li(p("a " $"x\\nb. c")))',
    pandoc:
      '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Math","c":[{"t":"InlineMath"},"x\\nb. c"]}]}]]}]',
  },
  {
    rule: 'B9',
    title: 'outside a list a letter marker does not end the paragraph',
    input: 'a\nb. c\n',
    tree: 'p("a\\nb. c")',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"SoftBreak"},{"t":"Str","c":"b."},{"t":"Space"},{"t":"Str","c":"c"}]}]',
  },
];

describe('parser rules of Section 7', () => {
  for (const item of CASES) {
    it(`${item.rule}: ${item.title}`, () => {
      const tree = parseMarkdown(item.input);
      expect(treeText(tree)).toBe(item.tree);
      if (item.pandoc !== null)
        expect(agreesWithPandoc(tree, item.pandoc)).toBe(item.difference !== true);
    });
  }
});
