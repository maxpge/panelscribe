// Random Markdown text and random Markdown trees (docs/M2-DESIGN.md Section 12.4).
//
// - G1 (`markdownTextArbitrary`): random text with syntax characters and syntax pieces.
// - G2 (`treeArbitrary`): random trees in normal form. The writer must write each tree so that a new
//   parse gives the same semantic tree, and Pandoc gives the same result (scripts/markdown-oracle.mjs --fuzz).
// - `escapeTextArbitrary` (P7) and `citationGroupArbitrary` (P8).
//
// The trees do not contain the cases of Section 8.2 (known differences) and the cases that the canonical
// form cannot write (Section 10). Each such limit has a comment.
//
// The file has only type imports from the source. Thus Node can run it with type stripping
// (scripts/markdown-oracle.mjs imports it).

import fc from 'fast-check';
import type {
  MdBlock,
  MdBlockquote,
  MdCitationGroup,
  MdCitationItem,
  MdCode,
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

// ---------------------------------------------------------------------------------------
// G1: Markdown text
// ---------------------------------------------------------------------------------------

/** The syntax characters of Section 12.4. */
export const SYNTAX_CHARACTERS: readonly string[] = [...'*_[]()@$^~{}<>|#-+.:;!\\`'];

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
 * A citation group for a table cell. Pandoc finds the cells of a pipe table before it reads the
 * citations (rule T5). A "$" in a key can then start a math span to a later "$" in the row. Then
 * the "|" between them does not split the cells. The canonical form has no escape for "$" in a key.
 */
const cellCitationGroupArbitrary: fc.Arbitrary<MdCitationGroup> = citationGroupArbitrary.filter(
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
// G2: inline content
// ---------------------------------------------------------------------------------------

// The generator makes runs (Section 9.2): a text or an inline atom with a set of marks. The limits
// of the writer apply to adjacent runs, because the nesting of the nodes can change in the normal form.
// Then the runs become nodes with the algorithm of Section 9.3.

type GeneratedMark =
  | { type: 'bold' }
  | { type: 'italic' }
  | { type: 'code' }
  | { type: 'link'; url: string; title: string | null };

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
  /** Table cells: no "$" in citation keys (see `cellCitationGroupArbitrary`). */
  cell: boolean;
}

const RAW_INLINES: MdRawInline[] = [
  { type: 'rawInline', reason: 'tex-inline', value: '\\cite{smith2020}' },
  { type: 'rawInline', reason: 'html-inline', value: '<span class="x">' },
  { type: 'rawInline', reason: 'html-inline', value: '<!-- note -->' },
  { type: 'rawInline', reason: 'superscript', value: '^2^' },
];

function textNode(value: string): MdText {
  return { type: 'text', value };
}

function sameMark(a: GeneratedMark, b: GeneratedMark): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'link' && b.type === 'link') return a.url === b.url && a.title === b.title;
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

/** True if the run starts with "[" in the output: a new link, a bracketed group or a footnote call. */
function startsWithBracket(run: GeneratedRun | undefined, before: GeneratedRun): boolean {
  if (run === undefined) return false;
  const link = run.marks.find((mark) => mark.type === 'link');
  if (link !== undefined && !hasMark(before.marks, link)) return true;
  if (run.kind !== 'atom') return false;
  return (
    run.node.type === 'footnoteReference' ||
    (run.node.type === 'citationGroup' && run.node.mode === 'bracketed')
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
 */
function fixRuns(input: GeneratedRun[]): GeneratedRun[] {
  let runs = input.map((run) => ({ ...run, marks: [...run.marks] }));
  for (let pass = 0; pass < 20; pass += 1) {
    const before = JSON.stringify(runs);
    runs = joinRuns(runs);
    runs = trimRuns(runs);
    for (const type of ['bold', 'italic', 'link'] as const) runs = moveSpacesOut(runs, type);
    runs = applyLimits(runs);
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

function applyLimits(runs: GeneratedRun[]): GeneratedRun[] {
  const result: GeneratedRun[] = [];
  runs.forEach((run, index) => {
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

const MARK_ORDER = { link: 0, bold: 1, italic: 2, code: 3 } as const;

/** Make inline nodes from runs (Section 9.3). */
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
      const node: MdInline =
        mark.type === 'link'
          ? { type: 'link', url: mark.url, title: mark.title, children }
          : { type: mark.type === 'bold' ? 'strong' : 'emphasis', children };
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

/** The items of one segment. A segment has one set of marks. */
function itemArbitrary(context: InlineContext, linked: boolean): fc.Arbitrary<GeneratedRun> {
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
    const groups = context.cell ? cellCitationGroupArbitrary : citationGroupArbitrary;
    choices.push({
      arbitrary: groups.map((node): GeneratedRun => ({ kind: 'atom', node, marks: [] })),
      weight: 3,
    });
  }
  if (context.displayMath) {
    choices.push({
      arbitrary: displayMathArbitrary.map((value): GeneratedRun => ({
        kind: 'atom',
        node: { type: 'displayMath', value },
        marks: [],
      })),
      weight: 1,
    });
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
  return fc.tuple(plain, linked).chain(([{ bold, italic }, link]) => {
    const marks: GeneratedMark[] = [];
    if (link !== null) marks.push(link);
    if (bold) marks.push({ type: 'bold' });
    if (italic) marks.push({ type: 'italic' });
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
  return fc
    .array(fc.tuple(itemArbitrary(context, linked), fc.constantFrom(...SEPARATORS)), {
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
  const result = fc
    .array(fc.tuple(segmentArbitrary(context), between), { minLength: 1, maxLength: 4 })
    .map((pairs) => {
      const runs: GeneratedRun[] = [];
      pairs.forEach(([segment, separator], index) => {
        runs.push(...structuredClone(segment));
        if (index === pairs.length - 1) return;
        runs.push(
          separator === null
            ? { kind: 'atom', node: { type: 'break' }, marks: [] }
            : { kind: 'text', text: separator, marks: [] },
        );
      });
      return runsToNodes(fixRuns(runs));
    });
  inlineCache.set(cacheKey, result);
  return result;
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
        runs.push({ kind: 'atom', node, marks });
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
  cell: false,
};

function paragraphArbitrary(notes: boolean): fc.Arbitrary<MdParagraph> {
  return inlineArbitrary({ ...PARAGRAPH_CONTEXT, notes })
    .filter((children) => children.length > 0)
    .map((children) => ({ type: 'paragraph', children }));
}

const headingArbitrary: fc.Arbitrary<MdHeading> = fc
  .tuple(
    fc.constantFrom<MdHeading['depth']>(1, 2, 3, 4, 5, 6),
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
  .map(([depth, children]) => ({ type: 'heading', depth, children }));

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
  cell: true,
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
  { type: 'rawBlock', reason: 'fenced-div', value: '::: note\nText.\n:::' },
];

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
  const looseItem: fc.Arbitrary<MdListItem> = fc
    .tuple(
      fc.oneof(
        { arbitrary: paragraphArbitrary(false), weight: 6 },
        { arbitrary: codeArbitrary, weight: 1 },
      ),
      blocksArbitrary(depth, true, 0, 2),
    )
    .map(([first, rest]) => ({ type: 'listItem', children: separateLists([first, ...rest]) }));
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
  { arbitrary: fc.constantFrom(...RAW_BLOCKS).map((block) => structuredClone(block)), weight: 1 },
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

/** P7: text with the characters of Section 10.3, single spaces and no white space at the ends. */
export const escapeTextArbitrary: fc.Arbitrary<string> = fc
  .array(fc.string({ unit: fc.constantFrom(...ESCAPE_CHARACTERS), minLength: 1, maxLength: 8 }), {
    minLength: 1,
    maxLength: 6,
  })
  .map((words) => words.join(' '));
