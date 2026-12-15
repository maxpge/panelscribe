// Unit tests of the escape rules of the canonical writer (docs/M2-DESIGN.md Section 10.3).
//
// Each row of the escape table has one or more cases, and each case checks the row in two directions.
// First: the writer escapes the character, the output parses back to the same tree, and Pandoc reads
// the output as the tree. Second: the output with no escape ("plain") gives the syntax. The parser and
// Pandoc then read a different tree. The pinned Pandoc 3.14 gave the JSON blocks, with the reader
// format of the oracle (docs/M2B-DESIGN.md Section 12.2): "--sandbox -f
// markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references". The test does not run Pandoc.

import { describe, expect, it } from 'vitest';
import {
  normalizeMarkdownTree,
  parseMarkdown,
  semanticTree,
  writeMarkdown,
} from '../src/markdown/index.js';
import type { MdRoot } from '../src/markdown/types.js';
import { ESCAPE_RULES } from '../src/markdown/write/escape.js';
import { affixParser } from './helpers/markdown-fixtures.js';
import {
  matchBlocks,
  normalizePandoc,
  normalizeTreeForOracle,
  type PandocDocument,
} from './helpers/markdown-oracle.js';
import { br, cite, code, doc, h, item, link, p, row, table } from './helpers/tree-build.js';
import { treeText } from './helpers/tree-text.js';

interface WriteCase {
  rule: string;
  /** The name of the row in ESCAPE_RULES. */
  row: string;
  title: string;
  tree: MdRoot;
  normal: string;
  /** The canonical output. */
  output: string;
  /** The Pandoc JSON blocks of the output. */
  pandoc: string;
  /** The output with no escape, or null if the row must not escape the character in this case. */
  plain: string | null;
  /** The Pandoc JSON blocks of `plain`. */
  plainPandoc: string | null;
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
    rule: '10.3',
    row: 'backslash',
    title: 'a backslash always gets a backslash',
    tree: doc(p('a\\x y')),
    normal: 'p("a\\\\x y")',
    output: 'a\\\\x y\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a\\\\x"},{"t":"Space"},{"t":"Str","c":"y"}]}]',
    plain: 'a\\x y\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"RawInline","c":["tex","\\\\x "]},{"t":"Str","c":"y"}]}]',
  },
  {
    rule: '10.3',
    row: 'backtick',
    title: 'a backtick always gets a backslash',
    tree: doc(p('a`b`c')),
    normal: 'p("a`b`c")',
    output: 'a\\`b\\`c\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a`b`c"}]}]',
    plain: 'a`b`c\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Code","c":[["",[],[]],"b"]},{"t":"Str","c":"c"}]}]',
  },
  {
    rule: '10.3',
    row: 'asterisk',
    title: 'an asterisk always gets a backslash',
    tree: doc(p('*a*')),
    normal: 'p("*a*")',
    output: '\\*a\\*\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"*a*"}]}]',
    plain: '*a*\n',
    plainPandoc: '[{"t":"Para","c":[{"t":"Emph","c":[{"t":"Str","c":"a"}]}]}]',
  },
  {
    rule: '10.3',
    row: 'underscore',
    title: 'an underscore gets a backslash if it is not between two letters',
    tree: doc(p('_a_ b_c')),
    normal: 'p("_a_ b_c")',
    output: '\\_a\\_ b_c\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"_a_"},{"t":"Space"},{"t":"Str","c":"b_c"}]}]',
    plain: '_a_ b_c\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Emph","c":[{"t":"Str","c":"a"}]},{"t":"Space"},{"t":"Str","c":"b_c"}]}]',
  },
  {
    rule: '10.3',
    row: 'brackets',
    title: 'brackets always get a backslash',
    tree: doc(p('[a](b)')),
    normal: 'p("[a](b)")',
    output: '\\[a\\](b)\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"[a](b)"}]}]',
    plain: '[a](b)\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"a"}],["b",""]]}]}]',
  },
  {
    rule: '10.3',
    row: 'caret-tilde',
    title: 'a caret and a tilde always get a backslash',
    tree: doc(p('a^b^ c~d~')),
    normal: 'p("a^b^ c~d~")',
    output: 'a\\^b\\^ c\\~d\\~\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a^b^"},{"t":"Space"},{"t":"Str","c":"c~d~"}]}]',
    plain: 'a^b^ c~d~\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Superscript","c":[{"t":"Str","c":"b"}]},{"t":"Space"},{"t":"Str","c":"c"},{"t":"Subscript","c":[{"t":"Str","c":"d"}]}]}]',
  },
  {
    rule: '10.3',
    row: 'brace',
    title: 'an opening brace always gets a backslash',
    tree: doc(p(code('a'), '{.b}')),
    normal: 'p(code"a" "{.b}")',
    output: '`a`\\{.b}\n',
    pandoc: '[{"t":"Para","c":[{"t":"Code","c":[["",[],[]],"a"]},{"t":"Str","c":"{.b}"}]}]',
    plain: '`a`{.b}\n',
    plainPandoc: '[{"t":"Para","c":[{"t":"Code","c":[["",["b"],[]],"a"]}]}]',
  },
  {
    rule: '10.3',
    row: 'dollar',
    title: 'a dollar sign gets a backslash before a character that is not white space',
    tree: doc(p('$a$ and $ b')),
    normal: 'p("$a$ and $ b")',
    output: '\\$a$ and $ b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"$a$"},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Str","c":"$"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
    plain: '$a$ and $ b\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Math","c":[{"t":"InlineMath"},"a"]},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Str","c":"$"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: '10.3',
    row: 'at',
    title: 'an at sign gets a backslash before a key',
    tree: doc(p('see @b, x@y and .@z')),
    normal: 'p("see @b, x@y and .@z")',
    output: 'see \\@b, x@y and .@z\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"see"},{"t":"Space"},{"t":"Str","c":"@b,"},{"t":"Space"},{"t":"Str","c":"x@y"},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Str","c":".@z"}]}]',
    plain: 'see @b, x@y and .@z\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"see"},{"t":"Space"},{"t":"Cite","c":[[{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@b"}]]},{"t":"Str","c":","},{"t":"Space"},{"t":"Str","c":"x@y"},{"t":"Space"},{"t":"Str","c":"and"},{"t":"Space"},{"t":"Str","c":".@z"}]}]',
  },
  {
    rule: '10.3',
    row: 'before-textual-group',
    title: 'a hyphen before a textual group gets a backslash',
    tree: doc(p('a -', cite('textual', item('b')))),
    normal: 'p("a -" cite.t(@b))',
    output: 'a \\-@b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"-"},{"t":"Cite","c":[[{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@b"}]]}]}]',
    plain: 'a -@b\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Cite","c":[[{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"SuppressAuthor"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@b"}]]}]}]',
  },
  {
    rule: '10.3',
    row: 'before-textual-group',
    title: 'a full stop before a textual group gets a backslash',
    tree: doc(p('end.', cite('textual', item('b')))),
    normal: 'p("end." cite.t(@b))',
    output: 'end\\.@b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"end."},{"t":"Cite","c":[[{"citationId":"b","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@b"}]]}]}]',
    plain: 'end.@b\n',
    plainPandoc: '[{"t":"Para","c":[{"t":"Str","c":"end.@b"}]}]',
  },
  {
    rule: '10.3',
    row: 'image',
    title: 'an exclamation mark before a link gets a backslash',
    tree: doc(p('!', link('/a', null, 'x'))),
    normal: 'p("!" link<"/a">("x"))',
    output: '\\![x](/a)\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"!"},{"t":"Link","c":[["",[],[]],[{"t":"Str","c":"x"}],["/a",""]]}]}]',
    plain: '![x](/a)\n',
    plainPandoc:
      '[{"t":"Figure","c":[["",[],[]],[null,[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]],[{"t":"Plain","c":[{"t":"Image","c":[["",[],[]],[{"t":"Str","c":"x"}],["/a",""]]}]}]]}]',
  },
  {
    rule: '10.3',
    row: 'html',
    title: 'a less-than sign before an email address that starts with a digit gets a backslash',
    tree: doc(p('Mail <1@b.co> now')),
    normal: 'p("Mail <1@b.co> now")',
    output: 'Mail \\<1@b.co> now\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"Mail"},{"t":"Space"},{"t":"Str","c":"<1@b.co>"},{"t":"Space"},{"t":"Str","c":"now"}]}]',
    plain: 'Mail <1@b.co> now\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"Mail"},{"t":"Space"},{"t":"Link","c":[["",["email"],[]],[{"t":"Str","c":"1@b.co"}],["mailto:1@b.co",""]]},{"t":"Space"},{"t":"Str","c":"now"}]}]',
  },
  {
    rule: '10.3',
    row: 'html',
    title: 'a less-than sign before a letter gets a backslash',
    tree: doc(p('a <b> c')),
    normal: 'p("a <b> c")',
    output: 'a \\<b> c\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"Str","c":"<b>"},{"t":"Space"},{"t":"Str","c":"c"}]}]',
    plain: 'a <b> c\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"Space"},{"t":"RawInline","c":["html","<b>"]},{"t":"Space"},{"t":"Str","c":"c"}]}]',
  },
  {
    rule: '10.3',
    row: 'character-reference',
    title: 'an ampersand before a character reference gets a backslash',
    tree: doc(p('&amp; & b')),
    normal: 'p("&amp; & b")',
    output: '\\&amp; & b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"&amp;"},{"t":"Space"},{"t":"Str","c":"&"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
    plain: '&amp; & b\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"&"},{"t":"Space"},{"t":"Str","c":"&"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
  },
  {
    rule: '10.3',
    row: 'parenthesis-after-link',
    title: 'a parenthesis after a bracketed group gets a backslash',
    tree: doc(p(cite('bracketed', item('a')), '(b)')),
    normal: 'p(cite.b(@a) "(b)")',
    output: '[@a]\\(b)\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"NormalCitation"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"[@a]"}]]},{"t":"Str","c":"(b)"}]}]',
    plain: '[@a](b)\n',
    plainPandoc:
      '[{"t":"Para","c":[{"t":"Link","c":[["",[],[]],[{"t":"Cite","c":[[{"citationId":"a","citationPrefix":[],"citationSuffix":[],"citationMode":{"t":"AuthorInText"},"citationNoteNum":1,"citationHash":0}],[{"t":"Str","c":"@a"}]]}],["b",""]]}]}]',
  },
  {
    rule: '10.3',
    row: 'pipe-in-cell',
    title: 'a pipe in a table cell gets a backslash',
    tree: doc(table([null, null], null, row(['a|b'], ['c']))),
    normal: 'table[--](row(cell("a|b") cell("c")))',
    output: '| a\\|b | c |\n| --- | --- |\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a|b"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"c"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
    plain: '| a|b | c |\n| --- | --- |\n',
    plainPandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}],[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]],[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: '10.3',
    row: 'line-block',
    title: 'a pipe at a line start gets a backslash before a space',
    tree: doc(p('| a')),
    normal: 'p("| a")',
    output: '\\| a\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"|"},{"t":"Space"},{"t":"Str","c":"a"}]}]',
    plain: '| a\n',
    plainPandoc: '[{"t":"LineBlock","c":[[{"t":"Str","c":"a"}]]}]',
  },
  {
    rule: '10.3',
    row: 'atx-heading',
    title: 'a number sign at a line start gets a backslash before a space',
    tree: doc(p('# a'), p('#hashtag')),
    normal: 'p("# a") p("#hashtag")',
    output: '\\# a\n\n#hashtag\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"#"},{"t":"Space"},{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"#hashtag"}]}]',
    plain: '# a\n\n#hashtag\n',
    plainPandoc:
      '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"a"}]]},{"t":"Para","c":[{"t":"Str","c":"#hashtag"}]}]',
  },
  {
    rule: '10.3',
    row: 'heading-closing-sequence',
    title: 'a number sign at the end of a heading gets a backslash',
    tree: doc(h(1, 'C#')),
    normal: 'h1("C#")',
    output: '# C\\#\n',
    pandoc: '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"C#"}]]}]',
    plain: '# C#\n',
    plainPandoc: '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"C"}]]}]',
  },
  {
    rule: '10.3',
    row: 'block-quote',
    title: 'a greater-than sign at a line start gets a backslash',
    tree: doc(p('>a')),
    normal: 'p(">a")',
    output: '\\>a\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":">a"}]}]',
    plain: '>a\n',
    plainPandoc: '[{"t":"BlockQuote","c":[{"t":"Para","c":[{"t":"Str","c":"a"}]}]}]',
  },
  {
    rule: '10.3',
    row: 'bullet-marker',
    title: 'a hyphen at a line start gets a backslash before a space',
    tree: doc(p('- a')),
    normal: 'p("- a")',
    output: '\\- a\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"-"},{"t":"Space"},{"t":"Str","c":"a"}]}]',
    plain: '- a\n',
    plainPandoc: '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: '10.3',
    row: 'bullet-marker',
    title: 'a plus sign at a line start gets a backslash before a space',
    tree: doc(p('+ a')),
    normal: 'p("+ a")',
    output: '\\+ a\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"+"},{"t":"Space"},{"t":"Str","c":"a"}]}]',
    plain: '+ a\n',
    plainPandoc: '[{"t":"BulletList","c":[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]}]',
  },
  {
    rule: '10.3',
    row: 'thematic-break',
    title: 'a line of hyphens gets a backslash',
    tree: doc(p('---')),
    normal: 'p("---")',
    output: '\\---\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"---"}]}]',
    plain: '---\n',
    plainPandoc: '[{"t":"HorizontalRule"}]',
  },
  {
    rule: '10.3',
    row: 'thematic-break',
    title: 'an equals line after a hard break gets a backslash',
    tree: doc(p('a', br(), '==')),
    normal: 'p("a" br "==")',
    output: 'a\\\n\\==\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a"},{"t":"LineBreak"},{"t":"Str","c":"=="}]}]',
    plain: 'a\\\n==\n',
    plainPandoc: '[{"t":"Header","c":[1,["",[],[]],[{"t":"Str","c":"a"},{"t":"LineBreak"}]]}]',
  },
  {
    rule: '10.3',
    row: 'definition-or-caption',
    title: 'a colon at a paragraph start gets a backslash before a space',
    tree: doc(p('a'), p(': b')),
    normal: 'p("a") p(": b")',
    output: 'a\n\n\\: b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":":"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
    plain: 'a\n\n: b\n',
    plainPandoc:
      '[{"t":"DefinitionList","c":[[[{"t":"Str","c":"a"}],[[{"t":"Para","c":[{"t":"Str","c":"b"}]}]]]]}]',
  },
  {
    rule: '10.3',
    row: 'definition-or-caption',
    title: 'a tilde at a paragraph start gets a backslash before a space',
    tree: doc(p('a'), p('~ b')),
    normal: 'p("a") p("~ b")',
    output: 'a\n\n\\~ b\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"a"}]},{"t":"Para","c":[{"t":"Str","c":"~"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
    plain: 'a\n\n~ b\n',
    plainPandoc:
      '[{"t":"DefinitionList","c":[[[{"t":"Str","c":"a"}],[[{"t":"Para","c":[{"t":"Str","c":"b"}]}]]]]}]',
  },
  {
    rule: '10.3',
    row: 'table-caption',
    title: 'the colon of Table: at a paragraph start gets a backslash',
    tree: doc(table([null], null, row(['a'])), p('Table: b')),
    normal: 'table[-](row(cell("a"))) p("Table: b")',
    output: '| a |\n| --- |\n\nTable\\: b\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]},{"t":"Para","c":[{"t":"Str","c":"Table:"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
    plain: '| a |\n| --- |\n\nTable: b\n',
    plainPandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: '10.3',
    row: 'table-caption',
    title: 'a colon before a letter next to a table gets a backslash',
    tree: doc(table([null], null, row(['a'])), p(':b')),
    normal: 'table[-](row(cell("a"))) p(":b")',
    output: '| a |\n| --- |\n\n\\:b\n',
    pandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]},{"t":"Para","c":[{"t":"Str","c":":b"}]}]',
    plain: '| a |\n| --- |\n\n:b\n',
    plainPandoc:
      '[{"t":"Table","c":[["",[],[]],[null,[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]],[[{"t":"AlignDefault"},{"t":"ColWidthDefault"}]],[["",[],[]],[[["",[],[]],[[["",[],[]],{"t":"AlignDefault"},1,1,[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]]]],[[["",[],[]],0,[],[]]],[["",[],[]],[]]]}]',
  },
  {
    rule: 'E1',
    row: 'fenced-div',
    title:
      'three colons at the start of a line get a backslash (M2b rule E1 replaces the row of Section 10.3)',
    tree: doc(p('::: note'), p('b'), p(':::')),
    normal: 'p("::: note") p("b") p(":::")',
    output: '\\::: note\n\nb\n\n\\:::\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":":::"},{"t":"Space"},{"t":"Str","c":"note"}]},{"t":"Para","c":[{"t":"Str","c":"b"}]},{"t":"Para","c":[{"t":"Str","c":":::"}]}]',
    plain: '::: note\n\nb\n\n:::\n',
    plainPandoc: '[{"t":"Div","c":[["",["note"],[]],[{"t":"Para","c":[{"t":"Str","c":"b"}]}]]}]',
  },
  {
    rule: '10.3',
    row: 'title-block',
    title: 'a percent sign at the start of the body gets a backslash',
    tree: doc(p('% a')),
    normal: 'p("% a")',
    output: '\\% a\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"%"},{"t":"Space"},{"t":"Str","c":"a"}]}]',
    plain: '% a\n',
    plainPandoc: '[]',
  },
  {
    rule: '10.3',
    row: 'ordered-marker',
    title: 'a full stop after a number at a paragraph start gets a backslash',
    tree: doc(p('1. a')),
    normal: 'p("1. a")',
    output: '1\\. a\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"1."},{"t":"Space"},{"t":"Str","c":"a"}]}]',
    plain: '1. a\n',
    plainPandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Decimal"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]}]',
  },
  {
    rule: '10.3',
    row: 'ordered-marker',
    title: 'a parenthesis after a letter at a paragraph start gets a backslash',
    tree: doc(p('a) b')),
    normal: 'p("a) b")',
    output: 'a\\) b\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"a)"},{"t":"Space"},{"t":"Str","c":"b"}]}]',
    plain: 'a) b\n',
    plainPandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"LowerAlpha"},{"t":"OneParen"}],[[{"t":"Plain","c":[{"t":"Str","c":"b"}]}]]]}]',
  },
  {
    rule: '10.3',
    row: 'ordered-marker',
    title: 'a full stop after a Roman number gets a backslash',
    tree: doc(p('IV. x')),
    normal: 'p("IV. x")',
    output: 'IV\\. x\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"IV."},{"t":"Space"},{"t":"Str","c":"x"}]}]',
    plain: 'IV. x\n',
    plainPandoc:
      '[{"t":"OrderedList","c":[[4,{"t":"UpperRoman"},{"t":"Period"}],[[{"t":"Plain","c":[{"t":"Str","c":"x"}]}]]]}]',
  },
  {
    rule: '10.3',
    row: 'ordered-marker',
    title: 'an uppercase letter with a full stop and one space gets no backslash',
    tree: doc(p('A. Smith')),
    normal: 'p("A. Smith")',
    output: 'A. Smith\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"A."},{"t":"Space"},{"t":"Str","c":"Smith"}]}]',
    plain: null,
    plainPandoc: null,
  },
  {
    rule: '10.3',
    row: 'ordered-marker',
    title: 'the abbreviation p. before a number gets no backslash',
    tree: doc(p('p. 5 shows')),
    normal: 'p("p. 5 shows")',
    output: 'p. 5 shows\n',
    pandoc:
      '[{"t":"Para","c":[{"t":"Str","c":"p."},{"t":"Space"},{"t":"Str","c":"5"},{"t":"Space"},{"t":"Str","c":"shows"}]}]',
    plain: null,
    plainPandoc: null,
  },
  {
    rule: '10.3',
    row: 'example-marker',
    title: 'an opening parenthesis before an example label gets a backslash',
    tree: doc(p('(@) a')),
    normal: 'p("(@) a")',
    output: '\\(@\\) a\n',
    pandoc: '[{"t":"Para","c":[{"t":"Str","c":"(@)"},{"t":"Space"},{"t":"Str","c":"a"}]}]',
    plain: '(@) a\n',
    plainPandoc:
      '[{"t":"OrderedList","c":[[1,{"t":"Example"},{"t":"TwoParens"}],[[{"t":"Plain","c":[{"t":"Str","c":"a"}]}]]]}]',
  },
];

describe('escape rules (Section 10.3)', () => {
  for (const item of WRITE_CASES) {
    it(`${item.rule} (${item.row}): ${item.title}`, () => {
      expect(treeText(normalizeMarkdownTree(item.tree))).toBe(item.normal);
      const output = writeMarkdown(item.tree);
      expect(output).toBe(item.output);
      expect(semanticTree(parseMarkdown(output))).toEqual(semanticTree(item.tree));
      expect(agreesWithPandoc(item.tree, item.pandoc)).toBe(true);
      if (item.plain === null || item.plainPandoc === null) return;
      expect(item.plain).not.toBe(output);
      expect(semanticTree(parseMarkdown(item.plain))).not.toEqual(semanticTree(item.tree));
      expect(agreesWithPandoc(item.tree, item.plainPandoc)).toBe(false);
    });
  }

  it('10.3: each row of the escape table has a case in two directions', () => {
    const rows = new Set(WRITE_CASES.filter((item) => item.plain !== null).map((item) => item.row));
    const missing = ESCAPE_RULES.map((rule) => rule.name).filter((name) => !rows.has(name));
    expect(missing).toEqual([]);
  });
});
