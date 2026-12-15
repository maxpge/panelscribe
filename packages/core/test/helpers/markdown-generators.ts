// Random Markdown text and random Markdown trees (docs/M2-DESIGN.md Section 12.4 and
// docs/M2B-DESIGN.md Section 12.3).
//
// - G1 (`markdownTextArbitrary`): random text with syntax characters and syntax pieces.
// - G2 (`treeArbitrary`): random trees in normal form. The writer must write each tree so that a new
//   parse gives the same semantic tree, and Pandoc gives the same result (scripts/markdown-oracle.mjs --fuzz).
// - `escapeTextArbitrary` (P7), `citationGroupArbitrary` (P8) and `writableAttributesArbitrary` (P9).
//
// The trees do not contain the cases of Section 8.2 (known differences) and the cases that the canonical
// form cannot write (Section 10). Each such limit has a comment.
//
// The file has only type imports from the source. Thus Node can run it with type stripping
// (scripts/markdown-oracle.mjs imports it).

import fc from 'fast-check';
import type {
  MdAttributes,
  MdBlock,
  MdBlockquote,
  MdCitationGroup,
  MdCitationItem,
  MdCode,
  MdDiv,
  MdFootnoteDefinition,
  MdHeading,
  MdInline,
  MdList,
  MdListItem,
  MdParagraph,
  MdRawBlock,
  MdRawInline,
  MdRoot,
  MdTable,
  MdTableCell,
  MdTableRow,
  MdText,
} from '../../src/markdown/types.js';

/** The value or null. The value comes with the probability `chance` (fc.option gives null with 1 / freq). */
function sometimes<T>(arbitrary: fc.Arbitrary<T>, chance: number): fc.Arbitrary<T | null> {
  const weight = Math.round(chance * 100);
  return fc.oneof({ arbitrary, weight }, { arbitrary: fc.constant(null), weight: 100 - weight });
}

// ---------------------------------------------------------------------------------------
// G1: Markdown text
// ---------------------------------------------------------------------------------------

/** The syntax characters of Section 12.4. M2b adds `=` and `"` (docs/M2B-DESIGN.md Section 12.3). */
export const SYNTAX_CHARACTERS: readonly string[] = [...'*_[]()@$^~{}<>|#-+.:;!\\`="'];

const TEXT_CHARACTERS = [...'abcxyzAIV1250', 'é', '中'];
const SPACE_PIECES = [' ', ' ', ' ', '\t', '\n', '\n', '\n\n', '\r', '\r\n'];
const INLINE_PIECES = [
  '[@a]',
  '@b',
  '$x$',
  '$$y$$',
  '$5%$',
  '[^1]',
  '\\begin{x}',
  '\\begin{figure}',
  '\\end{figure}',
  '<b>',
  '<div>',
  '<!-- c -->',
  '{#id}',
  // M2b: spans, attribute blocks and comment anchors.
  '[a]{.c}',
  ']{',
  '{#sec:a}',
  '{.unnumbered}',
  '{-}',
  '{#eq:a}',
  '{k="v"}',
  '[]{.comment-end comment-id="0"}',
  '[c]{.comment-start comment-id="0"}',
  '[x]{.ul}',
  // Rule SP7: a reference form with an attribute block.
  '[a][b]{.c}',
];
const BLOCK_PIECES = [
  '@a. ',
  '(@) ',
  'II. ',
  '[^1]: n',
  '| a | b |\n| --- | --- |\n| 1 | 2 |\n',
  '```',
  '- ',
  '1. ',
  '> ',
  '# ',
  // M2b: fences of divs.
  '::: note',
  ':::',
  '::: {#box:a .box}',
  // A lenient reference definition with a tab at the end (rule B22).
  '[r]: u v\t',
].map((piece) => `\n${piece}`);

export interface MarkdownTextOptions {
  /**
   * False: no footnote syntax (`[^`) and no `&` in the text. Property P3 uses this, because footnote
   * labels get new numbers and character references change the text.
   */
  footnotes?: boolean;
}

/** G1: random Markdown text with up to 400 characters. */
export function markdownTextArbitrary(options: MarkdownTextOptions = {}): fc.Arbitrary<string> {
  const footnotes = options.footnotes ?? true;
  const inline = footnotes ? INLINE_PIECES : INLINE_PIECES.filter((piece) => !piece.includes('[^'));
  const block = footnotes ? BLOCK_PIECES : BLOCK_PIECES.filter((piece) => !piece.includes('[^'));
  const piece = fc.oneof(
    { arbitrary: fc.constantFrom(...SYNTAX_CHARACTERS), weight: 6 },
    { arbitrary: fc.constantFrom(...TEXT_CHARACTERS), weight: 8 },
    { arbitrary: fc.constantFrom(...SPACE_PIECES), weight: 4 },
    { arbitrary: fc.constantFrom(...inline), weight: 2 },
    { arbitrary: fc.constantFrom(...block), weight: 1 },
  );
  const text = fc.array(piece, { maxLength: 160 }).map((pieces) => pieces.join('').slice(0, 400));
  if (footnotes) return text;
  return text.filter((value) => !value.includes('[^') && !value.includes('&'));
}

// ---------------------------------------------------------------------------------------
// Words, keys, affixes, math and code
// ---------------------------------------------------------------------------------------

const COMMON_WORDS = [
  'tumour',
  'growth',
  'mice',
  'cells',
  'X',
  'data',
  'model',
  'volume',
  'day',
  'the',
  'a',
  'in',
  'of',
  'p',
  'I',
  'II',
  'A',
  'mm³',
  '±',
  '5',
  '2020',
];

/** Characters of the escape table (Section 10.3), with letters, digits and a non-breaking space. */
export const ESCAPE_CHARACTERS: readonly string[] = [
  ...SYNTAX_CHARACTERS,
  ...'&%=',
  ...'abAI12',
  'é',
  '\u00a0',
];

/** A word with no white space. Some words contain syntax characters. */
const wordArbitrary: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.constantFrom(...COMMON_WORDS), weight: 6 },
  {
    arbitrary: fc.string({
      unit: fc.constantFrom(...'abcxyz0123456789', 'é', '中'),
      minLength: 1,
      maxLength: 6,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.string({
      unit: fc.constantFrom(...ESCAPE_CHARACTERS),
      minLength: 1,
      maxLength: 5,
    }),
    weight: 3,
  },
);

/** Text with words and single spaces, with no space at the ends. */
const wordsArbitrary: fc.Arbitrary<string> = fc
  .array(wordArbitrary, { minLength: 1, maxLength: 4 })
  .map((words) => words.join(' '));

/** The reserved prefixes of citation keys (packages/core/src/ids.ts). */
const RESERVED_PREFIXES = ['fig:', 'tab:', 'eq:', 'sec:', 'box:', 'note:', 'vid:'];

/** The item kind of a key (rule N13). */
export function keyKind(key: string): 'citation' | 'reference' {
  return RESERVED_PREFIXES.some((prefix) => key.startsWith(prefix)) ? 'reference' : 'citation';
}

const KEY_WORDS = [
  'smith2020',
  'lee2021',
  'a',
  'b1',
  'fig:growth',
  'fig:growth.volume',
  'tab:cohort',
  'eq:model',
  'sec:methods',
  'Smith_2020',
  'doe-2019',
  'x.y',
  'a:b',
  'a://b',
  '_private',
  '*star',
  'é2',
  '中文',
  '2020smith',
  // Keys that need braces (rule C2).
  'a.b.',
  'key:',
  'a--b',
  'a+',
];

const KEY_PUNCTUATION = [...':.#$%&-+?<>~/_'];
const KEY_ALPHANUMERIC = [...'abcdefxyz0123456789', 'é', '中'];

/** A key of rule C1: alphanumeric runs, separated by one punctuation character. */
const generatedKeyArbitrary: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom('', '', '', '_'),
    fc.array(
      fc.string({ unit: fc.constantFrom(...KEY_ALPHANUMERIC), minLength: 1, maxLength: 4 }),
      {
        minLength: 1,
        maxLength: 3,
      },
    ),
    fc.array(fc.constantFrom(...KEY_PUNCTUATION), { minLength: 2, maxLength: 2 }),
  )
  .map(([start, runs, punctuation]) =>
    runs.reduce(
      (key, run, index) =>
        index === 0 ? `${start}${run}` : `${key}${punctuation[index - 1] ?? '-'}${run}`,
      '',
    ),
  );

export const citationKeyArbitrary: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.constantFrom(...KEY_WORDS), weight: 3 },
  { arbitrary: generatedKeyArbitrary, weight: 2 },
);

// Affixes come from a safe grammar. The writer writes an affix with no change.
const PREFIXES = ['', '', '', 'see', 'see also', 'e.g.', 'cf.', 'compare', 'see *the* review'];
const BRACKETED_SUFFIXES = [
  '',
  '',
  '',
  ', p. 3',
  ', pp. 3–5',
  ', fig. 2',
  ' and others',
  ', table 1',
  ', *passim*',
  ', $n = 3$',
];
const TEXTUAL_SUFFIXES = ['', '', 'p. 3', 'pp. 3–5', 'fig. 2', 'chapter 4'];

function citationItemArbitrary(
  prefixes: readonly string[],
  suffixes: readonly string[],
): fc.Arbitrary<MdCitationItem> {
  return fc
    .record({
      key: citationKeyArbitrary,
      suppressAuthor: fc.boolean(),
      prefix: fc.constantFrom(...prefixes),
      suffix: fc.constantFrom(...suffixes),
    })
    .map(({ key, suppressAuthor, prefix, suffix }) => ({
      key,
      kind: keyKind(key),
      suppressAuthor,
      prefix,
      suffix,
    }));
}

/** P8 and G2: a bracketed or textual citation group with random items. */
export const citationGroupArbitrary: fc.Arbitrary<MdCitationGroup> = fc.oneof(
  fc
    .array(citationItemArbitrary(PREFIXES, BRACKETED_SUFFIXES), { minLength: 1, maxLength: 3 })
    .map((items): MdCitationGroup => ({ type: 'citationGroup', mode: 'bracketed', items })),
  fc
    .tuple(
      citationItemArbitrary([''], TEXTUAL_SUFFIXES),
      fc.array(citationItemArbitrary(PREFIXES, BRACKETED_SUFFIXES), { maxLength: 2 }),
    )
    .map(([first, rest]): MdCitationGroup => ({
      type: 'citationGroup',
      mode: 'textual',
      items: [first, ...rest],
    })),
);

/**
 * A citation group with no "$" in a key. The canonical form has no escape for "$" in a key: Pandoc
 * keeps a backslash in a braced key (`@{x\$y}` gives the key `x\$y`). The generator uses it in two
 * places:
 *
 * - A table cell. Pandoc finds the cells of a pipe table before it reads the citations (rule T5). A
 *   "$" in a key can then start a math span to a later "$" in the row. Then the "|" between them does
 *   not split the cells.
 * - Text in brackets: the content of a span and the text of a comment start. Pandoc finds the
 *   closing bracket of a span or a link with a scan that reads math (function
 *   `inlinesInBalancedBrackets`). A "$" in a key can start a math span to a later "$" in the
 *   paragraph. Then the closing bracket is in the math: `[@{x$y}]{.c} [$z$](u)` gives one link with
 *   the text `@{x$y}]{.c} [$z$`. Part C sent this case to part A and to the lead (notes file,
 *   2026-12-15 00:46 UTC).
 */
const noDollarCitationGroupArbitrary: fc.Arbitrary<MdCitationGroup> = citationGroupArbitrary.filter(
  (group) => group.items.every((item) => !item.key.includes('$')),
);

// Math from a safe alphabet: balanced braces, no "$", no "%" and no white space at the ends.
const MATH_TOKENS = [
  'x',
  'y',
  'k',
  '1',
  '2',
  '+',
  '-',
  '=',
  '^2',
  '_0',
  '\\alpha',
  '\\frac{a}{b}',
  '{x}',
  '(a)',
  '\\{',
  '\\}',
  '\\$',
  '|x|',
];

const mathArbitrary: fc.Arbitrary<string> = fc
  .array(fc.tuple(fc.constantFrom(...MATH_TOKENS), fc.constantFrom('', '', ' ')), {
    minLength: 1,
    maxLength: 5,
  })
  .map((tokens) =>
    tokens
      .map(([token, space]) => token + space)
      .join('')
      .trim(),
  );

// Each line of display math starts with a letter. Math has no escapes, and a line such as "- x" or
// "=" can start a block in the paragraph. Examples are a nested list item and a setext underline.
const displayMathArbitrary: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: mathArbitrary, weight: 5 },
  {
    arbitrary: fc.tuple(mathArbitrary, mathArbitrary).map(([a, b]) => `x ${a}\nk ${b}`),
    weight: 2,
  },
  { arbitrary: fc.constant(''), weight: 1 },
);

/** An inline code value with a character that is not a space. */
const codeValueArbitrary: fc.Arbitrary<string> = fc
  .string({ unit: fc.constantFrom(...'ab1 `*_[]$|\\<'), minLength: 1, maxLength: 6 })
  .filter((value) => value.trim() !== '');

const CODE_LINE_UNITS = [...'abcx1 ;=(){}<>`~#-*', '`'];

/** Code block lines with no space at the end. */
const codeBlockValueArbitrary: fc.Arbitrary<string> = fc
  .array(
    fc
      .string({ unit: fc.constantFrom(...CODE_LINE_UNITS), maxLength: 12 })
      .map((line) => line.trimEnd()),
    {
      maxLength: 4,
    },
  )
  .map((lines) => lines.join('\n'));

const URLS = [
  'https://example.org/a',
  'https://example.org/a b',
  'methods.html',
  'https://example.org/a(b)c',
  'https://example.org/a|b',
  'mailto:a@example.org',
  '#sec:methods',
  '',
  'a<b>c',
  'https://example.org/é',
];
const TITLES: (string | null)[] = [null, null, null, 'Title', 'a "b" c', 'x\\y'];

// ---------------------------------------------------------------------------------------
// Attributes (docs/M2B-DESIGN.md Sections 6 and 10.1)
// ---------------------------------------------------------------------------------------

/** IDs of rule AT2. The writer writes `#id`. */
const ID_FORMS = ['a', 'sec:intro', 'fig:growth.volume', 'box_1', 'Übersicht', '1a', 'a-b', 'x.y'];
/** IDs that are not of rule AT2. The writer writes `id="..."` (rule W20). */
const OTHER_IDS = ['a b', 'x/y', '#a', 'a"b', 'a}b', ' a', '\u00a0a', 'c:\\d'];
/** Classes that are identifiers (rule AT3). */
const CLASS_FORMS = ['note', 'box', 'panel', 'x', 'a1-b:c.d', 'Übersicht', 'unnumbered'];
/**
 * Classes that are not identifiers. The writer writes `class="..."` (rule W21). A class with white
 * space cannot be written (`attributes-invalid`), thus the generator makes none.
 */
const OTHER_CLASSES = ['1x', '-x', '_a', 'a/b', 'a"b'];
/** Pandoc changes these classes of a span to `Underline` and `SmallCaps` (rule SP5). */
const SPECIAL_CLASSES = ['ul', 'underline', 'smallcaps'];
/** Keys are identifiers. The keys `id` and `class` cannot be in `keyValues` (Section 10.5). */
const KEYS = ['k', 'ref', 'lang', 'data-x', 'Wert', 'author'];
/**
 * Values with the characters of rule W22: `"`, `\`, `}`, `&amp;`, white space at the start (also
 * U+00A0 and U+3000), and empty values. The normal form has no line end in a value (rule N14).
 */
const VALUES = [
  '',
  'v',
  'a b',
  'volume',
  'a"b',
  'a\\b',
  'a}b',
  '&amp;',
  '&',
  ' a',
  '\u00a0a',
  '\u3000a',
  'a\u00a0',
  'x=y',
  "it's",
  '1|2',
];

export interface AttributesOptions {
  /** Add the classes and the pair `style` that Pandoc changes in a span (rule SP5). */
  special?: boolean;
  /** Make only attributes with one or more items (a heading drops empty attributes, rule N15). */
  nonEmpty?: boolean;
}

/** P9 and G2: random attributes that the writer can write. */
export function writableAttributesArbitrary(
  options: AttributesOptions = {},
): fc.Arbitrary<MdAttributes> {
  const classChoices: fc.WeightedArbitrary<string>[] = [
    { arbitrary: fc.constantFrom(...CLASS_FORMS), weight: 6 },
    { arbitrary: fc.constantFrom(...OTHER_CLASSES), weight: 1 },
  ];
  const pairChoices: fc.WeightedArbitrary<[string, string]>[] = [
    { arbitrary: fc.tuple(fc.constantFrom(...KEYS), fc.constantFrom(...VALUES)), weight: 6 },
  ];
  if (options.special === true) {
    classChoices.push({ arbitrary: fc.constantFrom(...SPECIAL_CLASSES), weight: 2 });
    pairChoices.push({
      arbitrary: fc.constantFrom<[string, string]>(
        ['style', 'font-variant: small-caps;'],
        ['style', 'color: red'],
      ),
      weight: 1,
    });
  }
  const attributes = fc.record({
    id: fc.oneof(
      { arbitrary: fc.constant(null), weight: 4 },
      { arbitrary: fc.constantFrom(...ID_FORMS), weight: 3 },
      { arbitrary: fc.constantFrom(...OTHER_IDS), weight: 1 },
    ),
    classes: fc.array(fc.oneof(...classChoices), { maxLength: 3 }),
    keyValues: fc.array(fc.oneof(...pairChoices), { maxLength: 2 }),
  });
  if (options.nonEmpty !== true) return attributes;
  return attributes.filter(
    (value) => value.id !== null || value.classes.length > 0 || value.keyValues.length > 0,
  );
}

/** Attributes of a span: no classes `comment-start` or `comment-end` (rule SP6). */
const spanAttributesArbitrary = writableAttributesArbitrary({ special: true });

/** An equation label: `{#eq:ID}` (rule MA1). */
const labelArbitrary: fc.Arbitrary<MdAttributes> = fc
  .constantFrom('model', 'growth', 'a', '1', 'Wachstum.1', 'a_b-c:d')
  .map((name) => ({ id: `eq:${name}`, classes: [], keyValues: [] }));

/** The attributes of a comment anchor (Section 4.7). */
function commentAttributesArbitrary(className: 'comment-start' | 'comment-end') {
  return fc.oneof(
    {
      arbitrary: fc
        .tuple(
          fc.constantFrom('0', '1', '7', '12'),
          fc.boolean(),
          fc.constantFrom('2026-12-01T10:00:00Z', 'today'),
        )
        .map(([id, author, date]): MdAttributes => ({
          id: null,
          classes: [className],
          keyValues: [
            ['comment-id', id],
            ...(author && className === 'comment-start'
              ? ([
                  ['author', 'Ada Example'],
                  ['date', date],
                ] as [string, string][])
              : []),
          ],
        })),
      weight: 4,
    },
    {
      // Rule CA4: the ID of the span is the comment ID if there is no pair `comment-id`.
      arbitrary: fc
        .constantFrom('3', 'c1')
        .map((id): MdAttributes => ({ id, classes: [className], keyValues: [] })),
      weight: 1,
    },
  );
}

// ---------------------------------------------------------------------------------------
// G2: inline content
// ---------------------------------------------------------------------------------------

// The generator makes runs (Section 9.2): a text or an inline atom with a set of marks. The limits
// of the writer apply to adjacent runs, because the nesting of the nodes can change in the normal form.
// Then the runs become nodes with the algorithm of Section 9.3.

type GeneratedMark =
  | { type: 'bold' }
  | { type: 'italic' }
  | { type: 'code' }
  | { type: 'link'; url: string; title: string | null }
  | { type: 'span'; attributes: MdAttributes };

type GeneratedRun =
  | { kind: 'text'; text: string; marks: GeneratedMark[] }
  | { kind: 'atom'; node: MdInline; marks: GeneratedMark[] };

interface InlineContext {
  /** Hard breaks between the segments (paragraphs only). */
  breaks: boolean;
  links: boolean;
  citations: boolean;
  /** Footnote references (paragraphs of the root only). */
  notes: boolean;
  displayMath: boolean;
  raw: boolean;
  /** Table cells and comment texts: no "$" in citation keys (`noDollarCitationGroupArbitrary`). */
  noDollarKeys: boolean;
  /** M2b: span marks and empty spans. */
  spans: boolean;
  /** M2b: comment anchors. */
  comments: boolean;
  /** M2b: the content is in brackets (comment texts). See `needsTextBefore`. */
  brackets: boolean;
}

/**
 * The text of a comment start (rule CA1): no footnote calls, no display math, no raw inlines, no
 * spans and no comment anchors. A Word comment with two paragraphs gives a hard break (Section 4.7),
 * but the generator makes none.
 */
const COMMENT_CONTEXT: InlineContext = {
  breaks: false,
  links: true,
  citations: true,
  notes: false,
  displayMath: false,
  raw: false,
  noDollarKeys: true,
  spans: false,
  comments: false,
  brackets: true,
};

function commentTextArbitrary(): fc.Arbitrary<MdInline[]> {
  return fc.oneof(
    { arbitrary: inlineArbitrary(COMMENT_CONTEXT), weight: 5 },
    { arbitrary: fc.constant<MdInline[]>([]), weight: 1 },
  );
}

const RAW_INLINES: MdRawInline[] = [
  { type: 'rawInline', reason: 'tex-inline', value: '\\cite{smith2020}' },
  { type: 'rawInline', reason: 'html-inline', value: '<span class="x">' },
  { type: 'rawInline', reason: 'html-inline', value: '<!-- note -->' },
  { type: 'rawInline', reason: 'superscript', value: '^2^' },
  // M2b: a span is raw only with two or more IDs (rule AT10).
  { type: 'rawInline', reason: 'bracketed-span', value: '[a]{#x #y}' },
];

function textNode(value: string): MdText {
  return { type: 'text', value };
}

function sameAttributes(a: MdAttributes, b: MdAttributes): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function sameMark(a: GeneratedMark, b: GeneratedMark): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'link' && b.type === 'link') return a.url === b.url && a.title === b.title;
  if (a.type === 'span' && b.type === 'span') return sameAttributes(a.attributes, b.attributes);
  return true;
}

function hasMark(marks: readonly GeneratedMark[], mark: GeneratedMark): boolean {
  return marks.some((other) => sameMark(other, mark));
}

function sameMarks(a: readonly GeneratedMark[], b: readonly GeneratedMark[]): boolean {
  return a.length === b.length && a.every((mark) => hasMark(b, mark));
}

function isTextual(run: GeneratedRun | undefined): boolean {
  return run?.kind === 'atom' && run.node.type === 'citationGroup' && run.node.mode === 'textual';
}

function isMath(run: GeneratedRun | undefined): boolean {
  return (
    run?.kind === 'atom' && (run.node.type === 'inlineMath' || run.node.type === 'displayMath')
  );
}

function isBreak(run: GeneratedRun | undefined): boolean {
  return run?.kind === 'atom' && run.node.type === 'break';
}

/**
 * True if the run starts with "[" in the output: a new link, a bracketed group, a footnote call, a
 * new span or an atom of M2b (an empty span or a comment anchor).
 */
function startsWithBracket(run: GeneratedRun | undefined, before: GeneratedRun): boolean {
  if (run === undefined) return false;
  const opens = run.marks.some(
    (mark) => (mark.type === 'link' || mark.type === 'span') && !hasMark(before.marks, mark),
  );
  if (opens) return true;
  if (run.kind !== 'atom') return false;
  return (
    run.node.type === 'footnoteReference' ||
    run.node.type === 'span' ||
    run.node.type === 'commentStart' ||
    run.node.type === 'commentEnd' ||
    (run.node.type === 'rawInline' && run.node.value.startsWith('[')) ||
    (run.node.type === 'citationGroup' && run.node.mode === 'bracketed')
  );
}

/** True for display math with an equation label (rule MA1). */
function isLabel(run: GeneratedRun | undefined): boolean {
  return (
    run?.kind === 'atom' && run.node.type === 'displayMath' && run.node.attributes !== undefined
  );
}

/** True if the run opens a `bold` or `italic` mark that the run before does not have. */
function opensEmphasis(before: GeneratedRun, run: GeneratedRun): boolean {
  return run.marks.some(
    (mark) => (mark.type === 'bold' || mark.type === 'italic') && !hasMark(before.marks, mark),
  );
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]$/u;
const SPACE_RUN = (): GeneratedRun => ({ kind: 'text', text: ' ', marks: [] });

/**
 * Change the runs into the normal form (rules N2, N4 and N5), with the limits of the canonical form:
 * - No digit directly after inline math (rule X2), and no math directly after math.
 * - A textual citation comes at the start, or after text with the same marks (rule C3). This text
 *   does not end with a letter or a digit. A mark does not end directly before it (rule P11).
 * - A space separates a citation group from a link, a bracketed group or a footnote call after it.
 *   The canonical form has no escape for "[" there (rules C4, C9 and C11).
 * - A raw inline is not at a line start (a raw HTML inline there can be an HTML block).
 * - M2b: white space, a hard break or the end follows an equation label (rule W32). A space
 *   separates a citation group from a span after it (rules C4 and C11).
 * - M2b: N4 does not apply to span marks (rule N18). The generator puts no white space at the
 *   start or the end of a span, because N2 does not change the content of a span (rule N20).
 */
function fixRuns(input: GeneratedRun[], brackets = false): GeneratedRun[] {
  let runs = input.map((run) => ({ ...run, marks: [...run.marks] }));
  for (let pass = 0; pass < 20; pass += 1) {
    const before = JSON.stringify(runs);
    runs = joinRuns(runs);
    runs = trimRuns(runs);
    for (const type of ['bold', 'italic', 'link'] as const) runs = moveSpacesOut(runs, type);
    runs = applyLimits(runs, brackets);
    if (JSON.stringify(runs) === before) break;
  }
  return runs;
}

/** N5: join adjacent text runs with the same marks. Remove empty text runs. */
function joinRuns(runs: GeneratedRun[]): GeneratedRun[] {
  const result: GeneratedRun[] = [];
  for (const run of runs) {
    if (run.kind === 'text' && run.text === '') continue;
    const last = result.at(-1);
    if (run.kind === 'text' && last?.kind === 'text' && sameMarks(last.marks, run.marks)) {
      last.text += run.text;
    } else {
      result.push(run);
    }
  }
  return result;
}

/** N2: no white space at the ends and next to a hard break. No hard break at the ends. */
function trimRuns(runs: GeneratedRun[]): GeneratedRun[] {
  const result = runs.filter(
    (run, index) =>
      !(isBreak(run) && (index === 0 || index === runs.length - 1 || isBreak(runs[index + 1]))),
  );
  result.forEach((run, index) => {
    if (run.kind !== 'text') return;
    if (index === 0 || isBreak(result[index - 1])) run.text = run.text.replace(/^[ \t]+/, '');
    if (index === result.length - 1 || isBreak(result[index + 1]))
      run.text = run.text.replace(/[ \t]+$/, '');
  });
  return result.filter((run) => run.kind !== 'text' || run.text !== '');
}

/** N4: spaces at the start and the end of a span lose the mark. Also for links, to keep the text simple. */
function moveSpacesOut(runs: GeneratedRun[], type: 'bold' | 'italic' | 'link'): GeneratedRun[] {
  const result: GeneratedRun[] = [];
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index];
    if (run === undefined) continue;
    const mark = run.marks.find((item) => item.type === type);
    if (mark === undefined || run.kind !== 'text') {
      result.push(run);
      continue;
    }
    const previous = runs[index - 1];
    const next = runs[index + 1];
    const spanStart = previous === undefined || !hasMark(previous.marks, mark);
    const spanEnd = next === undefined || !hasMark(next.marks, mark);
    const without = run.marks.filter((item) => !sameMark(item, mark));
    let text = run.text;
    let lead = '';
    let trail = '';
    if (spanStart) {
      lead = /^\s*/u.exec(text)?.[0] ?? '';
      text = text.slice(lead.length);
    }
    if (spanEnd) {
      trail = /\s*$/u.exec(text)?.[0] ?? '';
      text = text.slice(0, text.length - trail.length);
    }
    if (lead !== '') result.push({ kind: 'text', text: lead, marks: without });
    if (text !== '') result.push({ kind: 'text', text, marks: run.marks });
    if (trail !== '') result.push({ kind: 'text', text: trail, marks: without });
  }
  return result;
}

function spanMarks(marks: readonly GeneratedMark[]): GeneratedMark[] {
  return marks.filter((mark) => mark.type === 'span');
}

/**
 * True if a text run must come directly before a citation group in brackets. Pandoc 3.14 reads a
 * key as a citation only if the key does not start at the position where the last text (`Str`)
 * ends. The text of a bracketed span is a separate part with its own positions: the first column
 * of each part is 1. Pandoc does not reset the last text position after the part. Thus a key in a
 * later part is not a citation if it starts at the same column as the end of the last text in an
 * earlier part. Example: in `[g]{.c} [*@a*]{.c}`, "@a" is text. In `[gg]{.c} [*@a*]{.c}`, it is
 * a citation (notes file, 2026-12-15 00:46 UTC, fixture known-differences/citation-in-span-column).
 * A letter or a digit with the same spans before the group puts the last text position in the same
 * part, before the key. Punctuation does not change the position (`[ggg]{.c} [, *@a*]{.c}` gives
 * text). Inline code and text in a link do not change it.
 */
function needsTextBefore(
  previous: GeneratedRun | undefined,
  run: GeneratedRun,
  brackets: boolean,
): boolean {
  if (run.kind !== 'atom' || run.node.type !== 'citationGroup') return false;
  const spans = spanMarks(run.marks);
  if (!brackets && spans.length === 0) return false;
  return !(
    previous?.kind === 'text' &&
    sameMarks(spanMarks(previous.marks), spans) &&
    previous.marks.every((mark) => mark.type !== 'link' && mark.type !== 'code') &&
    /[\p{L}\p{N}]/u.test(previous.text)
  );
}

function applyLimits(runs: GeneratedRun[], brackets: boolean): GeneratedRun[] {
  const result: GeneratedRun[] = [];
  runs.forEach((run, index) => {
    if (needsTextBefore(result.at(-1), run, brackets)) {
      result.push({ kind: 'text', text: 'x ', marks: spanMarks(run.marks) });
    }
    const previous = result.at(-1);
    if (previous !== undefined) {
      if (isMath(previous) && (isMath(run) || (run.kind === 'text' && /^\d/.test(run.text)))) {
        result.push(SPACE_RUN());
      } else if (isTextual(run)) {
        const safe =
          previous.kind === 'text' &&
          previous.marks.every((mark) => hasMark(run.marks, mark)) &&
          !(sameMarks(previous.marks, run.marks) && LETTER_OR_DIGIT.test(previous.text));
        if (!safe) result.push(SPACE_RUN());
      } else if (
        previous.kind === 'atom' &&
        previous.node.type === 'citationGroup' &&
        startsWithBracket(run, previous)
      ) {
        result.push(SPACE_RUN());
      } else if (
        isLabel(previous) &&
        !isBreak(run) &&
        // The text starts with white space only if no mark opens before it: the writer writes
        // inline code " " as a backtick, a space and a backtick.
        !(
          run.kind === 'text' &&
          run.marks.every((mark) => hasMark(previous.marks, mark)) &&
          /^[ \t\n]/.test(run.text)
        )
      ) {
        result.push(SPACE_RUN());
      } else if (isTextual(previous) && opensEmphasis(previous, run)) {
        // A key ends with a letter or a digit. An emphasis run after it cannot open before
        // punctuation (CommonMark flanking), and the writer cannot write the key character as a
        // character reference (Section 10.2).
        result.push(SPACE_RUN());
      }
    }
    if (
      run.kind === 'atom' &&
      run.node.type === 'rawInline' &&
      (result.length === 0 || isBreak(result.at(-1)))
    ) {
      result.push({ kind: 'text', text: 'x ', marks: [] });
    }
    result.push(run);
    void index;
  });
  return result;
}

/** With the same length, a span is outside the other marks (rule N19). */
const MARK_ORDER = { span: -1, link: 0, bold: 1, italic: 2, code: 3 } as const;

/**
 * Make inline nodes from runs (Section 9.3, and rule N19 of docs/M2B-DESIGN.md). Two span marks
 * with the same length keep their order (the sort is stable).
 */
function runsToNodes(runs: GeneratedRun[]): MdInline[] {
  const root: MdInline[] = [];
  const stack: { mark: GeneratedMark; children: MdInline[] }[] = [];
  const current = (): MdInline[] => stack.at(-1)?.children ?? root;
  runs.forEach((run, index) => {
    const marks = run.marks.filter((mark) => mark.type !== 'code');
    let keep = 0;
    while (keep < stack.length && hasMark(marks, stack[keep]?.mark ?? { type: 'code' })) keep += 1;
    stack.length = keep;
    const reach = (mark: GeneratedMark): number => {
      let end = index;
      while (end < runs.length && hasMark(runs[end]?.marks ?? [], mark)) end += 1;
      return end;
    };
    const opening = marks
      .filter((mark) => !stack.some((open) => sameMark(open.mark, mark)))
      .sort((a, b) => reach(b) - reach(a) || MARK_ORDER[a.type] - MARK_ORDER[b.type]);
    for (const mark of opening) {
      const children: MdInline[] = [];
      let node: MdInline;
      if (mark.type === 'link') {
        node = { type: 'link', url: mark.url, title: mark.title, children };
      } else if (mark.type === 'span') {
        node = {
          type: 'span',
          attributes: structuredClone(mark.attributes),
          children,
        };
      } else {
        node = { type: mark.type === 'bold' ? 'strong' : 'emphasis', children };
      }
      current().push(node);
      stack.push({ mark, children });
    }
    if (run.kind === 'atom') current().push(structuredClone(run.node));
    else if (run.marks.some((mark) => mark.type === 'code'))
      current().push({ type: 'inlineCode', value: run.text });
    else current().push(textNode(run.text));
  });
  return root;
}

const SEPARATORS = [' ', ' ', ' ', ' ', '', '', ', ', '.', '-', ' (', ') ', '/'];

/**
 * The items of one segment. A segment has one set of marks. `spanned` is true if the marks have a
 * span mark: the citation keys then have no "$" (`noDollarCitationGroupArbitrary`).
 */
function itemArbitrary(
  context: InlineContext,
  linked: boolean,
  spanned: boolean,
): fc.Arbitrary<GeneratedRun> {
  const choices: fc.WeightedArbitrary<GeneratedRun>[] = [
    {
      arbitrary: wordsArbitrary.map((text): GeneratedRun => ({ kind: 'text', text, marks: [] })),
      weight: 10,
    },
    {
      arbitrary: codeValueArbitrary.map((text): GeneratedRun => ({
        kind: 'text',
        text,
        marks: [{ type: 'code' }],
      })),
      weight: 2,
    },
    {
      arbitrary: mathArbitrary.map((value): GeneratedRun => ({
        kind: 'atom',
        node: { type: 'inlineMath', value },
        marks: [],
      })),
      weight: 2,
    },
  ];
  if (context.citations && !linked) {
    const groups =
      context.noDollarKeys || spanned ? noDollarCitationGroupArbitrary : citationGroupArbitrary;
    choices.push({
      arbitrary: groups.map((node): GeneratedRun => ({ kind: 'atom', node, marks: [] })),
      weight: 3,
    });
  }
  if (context.displayMath) {
    choices.push({
      arbitrary: fc
        .tuple(displayMathArbitrary, sometimes(labelArbitrary, 0.5))
        .map(([value, label]): GeneratedRun => ({
          kind: 'atom',
          node:
            label === null
              ? { type: 'displayMath', value }
              : { type: 'displayMath', value, attributes: label },
          marks: [],
        })),
      weight: 1,
    });
  }
  if (context.spans && !linked) {
    // An empty span is an atom (rule N16). Links and spans cannot contain it in the generator, to
    // keep the brackets simple.
    choices.push({
      arbitrary: spanAttributesArbitrary.map((attributes): GeneratedRun => ({
        kind: 'atom',
        node: { type: 'span', attributes, children: [] },
        marks: [],
      })),
      weight: 1,
    });
  }
  if (context.comments && !linked) {
    choices.push(
      {
        arbitrary: fc
          .tuple(commentAttributesArbitrary('comment-start'), commentTextArbitrary())
          .map(([attributes, children]): GeneratedRun => ({
            kind: 'atom',
            node: { type: 'commentStart', attributes, children },
            marks: [],
          })),
        weight: 1,
      },
      {
        arbitrary: commentAttributesArbitrary('comment-end').map((attributes): GeneratedRun => ({
          kind: 'atom',
          node: { type: 'commentEnd', attributes },
          marks: [],
        })),
        weight: 1,
      },
    );
  }
  if (context.notes && !linked) {
    choices.push({
      arbitrary: fc.constant<GeneratedRun>({
        kind: 'atom',
        node: { type: 'footnoteReference', label: '?' },
        marks: [],
      }),
      weight: 1,
    });
  }
  if (context.raw && !linked) {
    choices.push({
      arbitrary: fc
        .constantFrom(...RAW_INLINES)
        .map((node): GeneratedRun => ({ kind: 'atom', node, marks: [] })),
      weight: 1,
    });
  }
  return fc.oneof(...choices);
}

const linkMarkArbitrary: fc.Arbitrary<GeneratedMark> = fc
  .tuple(fc.constantFrom(...URLS), fc.constantFrom(...TITLES))
  .map(([url, title]) => ({ type: 'link', url, title }));

/** One segment: items with one set of marks, with separators between the items. */
function segmentArbitrary(context: InlineContext): fc.Arbitrary<GeneratedRun[]> {
  const plain = fc.record({ bold: fc.boolean(), italic: fc.boolean() });
  const linked = context.links ? fc.option(linkMarkArbitrary, { freq: 4 }) : fc.constant(null);
  const spanned = context.spans ? sometimes(spanAttributesArbitrary, 0.2) : fc.constant(null);
  return fc.tuple(plain, linked, spanned).chain(([{ bold, italic }, link, span]) => {
    const marks: GeneratedMark[] = [];
    if (link !== null) marks.push(link);
    if (bold) marks.push({ type: 'bold' });
    if (italic) marks.push({ type: 'italic' });
    if (span !== null) marks.push({ type: 'span', attributes: span });
    // An autolink: one text that is the URL.
    if (
      link !== null &&
      link.type === 'link' &&
      link.url.startsWith('https://example.org/a') &&
      !link.url.includes(' ')
    ) {
      return fc.oneof(
        {
          arbitrary: fc.constant<GeneratedRun[]>([
            { kind: 'text', text: link.url, marks: [{ type: 'link', url: link.url, title: null }] },
          ]),
          weight: 1,
        },
        { arbitrary: itemsArbitrary(context, marks, true), weight: 3 },
      );
    }
    return itemsArbitrary(context, marks, link !== null);
  });
}

function itemsArbitrary(
  context: InlineContext,
  marks: GeneratedMark[],
  linked: boolean,
): fc.Arbitrary<GeneratedRun[]> {
  const spanned = marks.some((mark) => mark.type === 'span');
  return fc
    .array(fc.tuple(itemArbitrary(context, linked, spanned), fc.constantFrom(...SEPARATORS)), {
      minLength: 1,
      maxLength: 3,
    })
    .map((pairs) => {
      const runs: GeneratedRun[] = [];
      pairs.forEach(([item, separator], index) => {
        runs.push({ ...item, marks: [...item.marks, ...marks] } as GeneratedRun);
        if (index < pairs.length - 1)
          runs.push({ kind: 'text', text: separator, marks: [...marks] });
      });
      return runs;
    });
}

const inlineCache = new Map<string, fc.Arbitrary<MdInline[]>>();

/** Inline content in normal form. */
function inlineArbitrary(context: InlineContext): fc.Arbitrary<MdInline[]> {
  const cacheKey = JSON.stringify(context);
  const cached = inlineCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const between = context.breaks
    ? fc.oneof(
        { arbitrary: fc.constantFrom(...SEPARATORS), weight: 10 },
        { arbitrary: fc.constant(null), weight: 1 },
      )
    : fc.constantFrom(...SEPARATORS);
  // M2b: a span over two or more segments, with the separators between them. Thus spans
  // can contain other spans, and spans of the same length occur.
  const outer = context.spans
    ? sometimes(fc.tuple(spanAttributesArbitrary, fc.nat(3), fc.nat(3)), 0.25)
    : fc.constant(null);
  const result = fc
    .tuple(
      fc.array(fc.tuple(segmentArbitrary(context), between), { minLength: 1, maxLength: 4 }),
      outer,
    )
    .map(([pairs, span]) => {
      const runs: GeneratedRun[] = [];
      const first = span === null ? -1 : Math.min(span[1], span[2], pairs.length - 1);
      const last = span === null ? -1 : Math.min(Math.max(span[1], span[2]), pairs.length - 1);
      pairs.forEach(([segment, separator], index) => {
        const inSpan = span !== null && index >= first && index <= last;
        const add = (run: GeneratedRun): GeneratedRun => {
          if (!inSpan || span === null) return run;
          const mark: GeneratedMark = { type: 'span', attributes: span[0] };
          // Rule N17: two equal span marks on one run are one mark.
          const marked = hasMark(run.marks, mark) ? run : { ...run, marks: [...run.marks, mark] };
          return withoutDollarKeys(marked);
        };
        runs.push(...structuredClone(segment).map(add));
        if (index === pairs.length - 1) return;
        const between: GeneratedRun =
          separator === null
            ? { kind: 'atom', node: { type: 'break' }, marks: [] }
            : { kind: 'text', text: separator, marks: [] };
        // A hard break in a span is not at the start or the end of the span (rule N20).
        runs.push(index < last ? add(between) : between);
      });
      return runsToNodes(fixRuns(runs, context.brackets));
    });
  inlineCache.set(cacheKey, result);
  return result;
}

/**
 * A run in a span: each "$" in a citation key becomes "-" (see `noDollarCitationGroupArbitrary`).
 * The keys of the generator never start with "$".
 */
function withoutDollarKeys(run: GeneratedRun): GeneratedRun {
  if (run.kind !== 'atom' || run.node.type !== 'citationGroup') return run;
  if (run.node.items.every((item) => !item.key.includes('$'))) return run;
  const items = run.node.items.map((item) => ({ ...item, key: item.key.replaceAll('$', '-') }));
  return { ...run, node: { ...run.node, items } };
}

/** A span with content gives runs with a span mark. Each other node is an atom (rule N16). */
function m2bNodeToRuns(node: MdInline, marks: GeneratedMark[]): GeneratedRun[] {
  if (node.type === 'span' && node.children.length > 0) {
    return nodesToRuns(node.children, [...marks, { type: 'span', attributes: node.attributes }]);
  }
  return [{ kind: 'atom', node, marks }];
}

/** Make the runs of inline nodes, as N3 does. The tree generator uses it after it removes footnote calls. */
function nodesToRuns(nodes: readonly MdInline[], marks: GeneratedMark[] = []): GeneratedRun[] {
  const runs: GeneratedRun[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        runs.push({ kind: 'text', text: node.value, marks });
        break;
      case 'inlineCode':
        runs.push({ kind: 'text', text: node.value, marks: [...marks, { type: 'code' }] });
        break;
      case 'emphasis':
        runs.push(...nodesToRuns(node.children, [...marks, { type: 'italic' }]));
        break;
      case 'strong':
        runs.push(...nodesToRuns(node.children, [...marks, { type: 'bold' }]));
        break;
      case 'link':
        runs.push(
          ...nodesToRuns(node.children, [
            ...marks,
            { type: 'link', url: node.url, title: node.title },
          ]),
        );
        break;
      default:
        runs.push(...m2bNodeToRuns(node, marks));
    }
  }
  return runs;
}

// ---------------------------------------------------------------------------------------
// G2: blocks
// ---------------------------------------------------------------------------------------

const PARAGRAPH_CONTEXT: InlineContext = {
  breaks: true,
  links: true,
  citations: true,
  notes: false,
  displayMath: true,
  raw: true,
  noDollarKeys: false,
  spans: true,
  comments: true,
  brackets: false,
};

function paragraphArbitrary(notes: boolean): fc.Arbitrary<MdParagraph> {
  return inlineArbitrary({ ...PARAGRAPH_CONTEXT, notes })
    .filter((children) => children.length > 0)
    .map((children) => ({ type: 'paragraph', children }));
}

const headingArbitrary: fc.Arbitrary<MdHeading> = fc
  .tuple(
    fc.constantFrom<MdHeading['depth']>(1, 2, 3, 4, 5, 6),
    // Rule N15: a heading with empty attributes has no field `attributes`.
    sometimes(writableAttributesArbitrary({ nonEmpty: true }), 0.5),
    fc.oneof(
      {
        arbitrary: inlineArbitrary({
          ...PARAGRAPH_CONTEXT,
          breaks: false,
          displayMath: false,
          raw: false,
        }),
        weight: 9,
      },
      { arbitrary: fc.constant<MdInline[]>([]), weight: 1 },
    ),
  )
  .map(([depth, attributes, children]): MdHeading =>
    attributes === null
      ? { type: 'heading', depth, children }
      : { type: 'heading', depth, attributes, children },
  );

const codeArbitrary: fc.Arbitrary<MdCode> = fc
  .tuple(fc.constantFrom(null, 'r', 'python', 'js'), codeBlockValueArbitrary)
  .map(([lang, value]) => ({ type: 'code', lang, value }));

const CELL_CONTEXT: InlineContext = {
  breaks: false,
  links: true,
  citations: true,
  notes: false,
  displayMath: false,
  raw: false,
  noDollarKeys: true,
  spans: true,
  comments: true,
  brackets: false,
};

const tableArbitrary: fc.Arbitrary<MdTable> = fc
  .integer({ min: 1, max: 3 })
  .chain((columns) =>
    fc.tuple(
      fc.array(fc.constantFrom<MdTable['align'][number]>(null, 'left', 'right', 'center'), {
        minLength: columns,
        maxLength: columns,
      }),
      fc.array(
        fc.array(
          fc.oneof(
            { arbitrary: inlineArbitrary(CELL_CONTEXT), weight: 6 },
            { arbitrary: fc.constant<MdInline[]>([]), weight: 1 },
          ),
          { minLength: columns, maxLength: columns },
        ),
        { minLength: 1, maxLength: 3 },
      ),
    ),
  )
  .map(([align, rows]) => ({
    type: 'table',
    align,
    columnWidths: null,
    children: rows.map((cells): MdTableRow => ({
      type: 'tableRow',
      children: cells.map((children): MdTableCell => ({ type: 'tableCell', children })),
    })),
  }));

const RAW_BLOCKS: MdRawBlock[] = [
  { type: 'rawBlock', reason: 'html-block', value: '<div class="note">\nText.\n</div>' },
  { type: 'rawBlock', reason: 'html-block', value: '<!-- A comment. -->' },
  { type: 'rawBlock', reason: 'tex-block', value: '\\begin{figure}\nx\n\\end{figure}' },
  // M2b: a fenced div is raw only with two or more IDs (rule AT10).
  { type: 'rawBlock', reason: 'fenced-div', value: '::: {#a #b}\nText.\n:::' },
];

const rawBlockArbitrary: fc.Arbitrary<MdRawBlock> = fc
  .constantFrom(...RAW_BLOCKS)
  .map((block) => structuredClone(block));

/** The attributes of a div: a name (`::: note`, rule D12) or an attribute block (rule W26). */
const divAttributesArbitrary: fc.Arbitrary<MdAttributes> = fc.oneof(
  {
    arbitrary: fc
      .constantFrom('note', 'box', 'panel')
      .map((name): MdAttributes => ({ id: null, classes: [name], keyValues: [] })),
    weight: 2,
  },
  { arbitrary: writableAttributesArbitrary(), weight: 3 },
);

/**
 * M2b: a fenced div with zero or more blocks. The blocks can contain divs, lists and block quotes.
 * The last block can be a raw block (rule W27).
 */
function divArbitrary(depth: number, nested: boolean): fc.Arbitrary<MdDiv> {
  return fc
    .tuple(
      divAttributesArbitrary,
      blocksArbitrary(depth, nested, 0, 3),
      sometimes(rawBlockArbitrary, 0.2),
    )
    .map(([attributes, children, raw]) => ({
      type: 'div',
      attributes,
      children: raw === null ? children : [...children, raw],
    }));
}

/** M2b: two to four nested divs, for the fence lengths of rule W25. */
const divChainArbitrary: fc.Arbitrary<MdDiv> = fc
  .array(fc.tuple(divAttributesArbitrary, sometimes(paragraphArbitrary(false), 0.5)), {
    minLength: 2,
    maxLength: 4,
  })
  .map((levels) => {
    let inner: MdBlock[] = [];
    for (const [attributes, paragraph] of levels) {
      const children = paragraph === null ? inner : [paragraph, ...inner];
      inner = [{ type: 'div', attributes, children }];
    }
    return inner[0] as MdDiv;
  });

const blockCache = new Map<string, fc.Arbitrary<MdBlock>>();

/**
 * A block in a container. `depth` limits the nesting of containers. `nested` is true in a list item:
 * there an ordered list starts at 1 (rule B9).
 */
function blockArbitrary(depth: number, nested: boolean): fc.Arbitrary<MdBlock> {
  const cacheKey = `${depth}:${nested}`;
  const cached = blockCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const choices: fc.WeightedArbitrary<MdBlock>[] = [
    { arbitrary: paragraphArbitrary(false), weight: 8 },
    { arbitrary: headingArbitrary, weight: 2 },
    { arbitrary: codeArbitrary, weight: 2 },
    { arbitrary: fc.constant<MdBlock>({ type: 'thematicBreak' }), weight: 1 },
  ];
  if (!nested) choices.push({ arbitrary: tableArbitrary, weight: 2 });
  if (depth > 0) {
    choices.push(
      { arbitrary: blockquoteArbitrary(depth - 1, nested), weight: 2 },
      { arbitrary: listArbitrary(depth - 1, nested), weight: 3 },
      { arbitrary: divArbitrary(depth - 1, nested), weight: 2 },
    );
  }
  const result = fc.oneof(...choices).map((block) => structuredClone(block));
  blockCache.set(cacheKey, result);
  return result;
}

function blockquoteArbitrary(depth: number, nested: boolean): fc.Arbitrary<MdBlockquote> {
  return blocksArbitrary(depth, nested, 1, 2).map((children) => ({ type: 'blockquote', children }));
}

/** Blocks with no two adjacent lists of the same kind (rule N9 would join them). */
function blocksArbitrary(
  depth: number,
  nested: boolean,
  minLength: number,
  maxLength: number,
): fc.Arbitrary<MdBlock[]> {
  return fc
    .array(blockArbitrary(depth, nested), { minLength, maxLength })
    .map((blocks) => separateLists(blocks));
}

function sameListKind(a: MdBlock | undefined, b: MdBlock): boolean {
  if (a?.type !== 'list' || b.type !== 'list' || a.ordered !== b.ordered) return false;
  return !a.ordered || a.delimiter === b.delimiter;
}

function separateLists(blocks: MdBlock[]): MdBlock[] {
  const result: MdBlock[] = [];
  for (const block of blocks) {
    if (sameListKind(result.at(-1), block)) {
      result.push({ type: 'paragraph', children: [textNode('Text.')] });
    }
    result.push(block);
  }
  return result;
}

function listArbitrary(depth: number, nested: boolean): fc.Arbitrary<MdList> {
  const nestedList = depth > 0 ? listArbitrary(depth - 1, true) : null;
  // Tight items: a paragraph, then an optional nested list (Section 10.4, the pairs of a tight item).
  const tightItem: fc.Arbitrary<MdListItem> = fc
    .tuple(
      paragraphArbitrary(false),
      nestedList === null ? fc.constant(null) : fc.option(nestedList, { freq: 3 }),
    )
    .map(([paragraph, list]) => ({
      type: 'listItem',
      children: list === null ? [paragraph] : [paragraph, list],
    }));
  const firstBlocks: fc.WeightedArbitrary<MdBlock>[] = [
    { arbitrary: paragraphArbitrary(false), weight: 6 },
    { arbitrary: codeArbitrary, weight: 1 },
    // M2b: a div on the line of the list marker (`- ::: note`, rule D11).
    { arbitrary: divArbitrary(Math.max(depth - 1, 0), true), weight: 1 },
  ];
  const looseItem: fc.Arbitrary<MdListItem> = fc
    .tuple(fc.oneof(...firstBlocks), blocksArbitrary(depth, true, 0, 2))
    .map(([first, rest]) => ({
      type: 'listItem',
      children: separateLists([first, ...rest]),
    }));
  return fc
    .record({
      ordered: fc.boolean(),
      start: nested ? fc.constant(1) : fc.integer({ min: 0, max: 12 }),
      delimiter: fc.constantFrom<'period' | 'paren'>('period', 'paren'),
      spread: fc.boolean(),
    })
    .chain(({ ordered, start, delimiter, spread }) =>
      fc
        .array(spread ? looseItem : tightItem, { minLength: 1, maxLength: 3 })
        .map((children): MdList => {
          // N9: a list with one item that has zero or one child is tight.
          const loose =
            spread && !(children.length === 1 && (children[0]?.children.length ?? 0) <= 1);
          return {
            type: 'list',
            ordered,
            start: ordered ? start : null,
            delimiter: ordered ? delimiter : null,
            spread: loose,
            children,
          };
        }),
    );
}

const rootBlockArbitrary: fc.Arbitrary<MdBlock> = fc.oneof(
  { arbitrary: paragraphArbitrary(true), weight: 5 },
  { arbitrary: blockArbitrary(2, false), weight: 8 },
  { arbitrary: rawBlockArbitrary, weight: 1 },
  { arbitrary: divChainArbitrary, weight: 1 },
);

const footnoteContentArbitrary: fc.Arbitrary<MdBlock[]> = fc.array(paragraphArbitrary(false), {
  minLength: 1,
  maxLength: 2,
});

/**
 * G2: a random root in normal form. Footnote references get the labels 1, 2 and so on, in order. The
 * definitions are at the end of the root (rule N8).
 */
export function treeArbitrary(): fc.Arbitrary<MdRoot> {
  return fc
    .tuple(
      fc.array(rootBlockArbitrary, { minLength: 1, maxLength: 5 }),
      fc.array(footnoteContentArbitrary, { maxLength: 6 }),
    )
    .map(([blocks, notes]) => {
      const children = separateLists(blocks.map((block) => structuredClone(block)));
      let count = 0;
      for (const block of children) {
        if (block.type !== 'paragraph') continue;
        const runs = nodesToRuns(block.children).flatMap((run): GeneratedRun[] => {
          if (run.kind !== 'atom' || run.node.type !== 'footnoteReference') return [run];
          if (count >= notes.length) return [];
          count += 1;
          return [{ ...run, node: { type: 'footnoteReference', label: String(count) } }];
        });
        block.children = runsToNodes(fixRuns(runs));
      }
      const definitions = notes.slice(0, count).map((content, index): MdFootnoteDefinition => ({
        type: 'footnoteDefinition',
        label: String(index + 1),
        children: structuredClone(content),
      }));
      return {
        type: 'root',
        children: [...children.filter((block) => !isEmptyParagraph(block)), ...definitions],
      };
    });
}

function isEmptyParagraph(block: MdBlock): boolean {
  return block.type === 'paragraph' && block.children.length === 0;
}

// ---------------------------------------------------------------------------------------
// P7: text with the characters of the escape table
// ---------------------------------------------------------------------------------------

/** P7, M2b: text that has the form of a div fence, an attribute block, a span or a label. */
const M2B_TEXT_PIECES = [':::', '::: note', '{#a}', '[a]{.c}', '$$ x $$ {#eq:a}', ']{', '{-}'];

/** P7: text with the characters of Section 10.3, single spaces and no white space at the ends. */
export const escapeTextArbitrary: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      {
        arbitrary: fc.string({
          unit: fc.constantFrom(...ESCAPE_CHARACTERS),
          minLength: 1,
          maxLength: 8,
        }),
        weight: 6,
      },
      { arbitrary: fc.constantFrom(...M2B_TEXT_PIECES), weight: 1 },
    ),
    {
      minLength: 1,
      maxLength: 6,
    },
  )
  .map((words) => words.join(' '));
