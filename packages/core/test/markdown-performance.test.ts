// Speed tests and pathological input tests of the Markdown mapper (docs/M2-DESIGN.md Section 12.5 and
// docs/M2B-DESIGN.md Section 12.4).
//
// - The document test: a document with 20,000 words. Parse, write and the ProseMirror path have time limits.
// - The pathological inputs: each input has 20,000 characters. The parse takes less than 1000 ms. The
//   time must also grow linearly: the time for 20,000 characters must be less than 3 times the time for
//   10,000 characters. A quadratic algorithm gives a factor of 4. markdown-performance-write.test.ts
//   does the same tests for the writer.
// - Deep nesting: no stack overflow. M2b adds deep divs and deep spans. The tests do not call
//   Node.fromJSON of prosemirror-model for deep divs, because it uses recursion (O8).
//
// The limits are high, because a CI runner can be slower than a development computer and other test
// files run at the same time. The tests use the minimum time of a number of runs, because a single run
// can include a garbage collection. Vitest loads the development build of micromark, which is slower
// than the production build.

import { describe, expect, it } from 'vitest';
import {
  listCitations,
  mdastToProseMirror,
  normalizeMarkdownTree,
  parseMarkdown,
  proseMirrorToMdast,
  semanticTree,
  writeMarkdown,
  type MdAttributes,
  type MdBlock,
  type MdInline,
  type MdRoot,
} from '../src/markdown/index.js';
import {
  INPUT_LENGTH,
  PATHOLOGICAL_INPUTS,
  PATHOLOGICAL_LIMIT_MS,
  TEST_TIMEOUT_MS,
  expectFastAndLinear,
  makeInput,
  minimumTimeOf,
} from './helpers/markdown-performance.js';

// ---------------------------------------------------------------------------------------
// The document test
// ---------------------------------------------------------------------------------------

const DOCUMENT_PARSE_LIMIT_MS = 1000;
const DOCUMENT_WRITE_LIMIT_MS = 500;
const DOCUMENT_PROSEMIRROR_LIMIT_MS = 500;

const WORDS = [
  'the',
  'tumour',
  'volume',
  'grew',
  'faster',
  'in',
  'mice',
  'with',
  'high',
  'levels',
  'of',
  'protein',
  'X',
  'and',
  'we',
  'measured',
  'it',
  'every',
  'three',
  'days',
  'cells',
  'model',
  'data',
  'showed',
  'a',
  'small',
  'change',
  'after',
  'treatment',
  'group',
  'control',
  'mean',
  'was',
  'not',
  'different',
  'from',
  'zero',
  'at',
  'day',
  '21',
  'but',
  'the',
  'effect',
  'stayed',
  'for',
  'two',
  'weeks',
  'é',
];

/** A small pseudo-random number generator with a fixed seed. Thus the document is always the same. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** The counts of the document of Section 12.5. */
const DOCUMENT_COUNTS = {
  words: 20_000,
  citationGroups: 300,
  inlineMath: 50,
  displayMath: 20,
  footnotes: 10,
  tables: 5,
  lists: 3,
};

/** The paragraphs that a table follows. */
const TABLE_PARAGRAPHS = [10, 50, 90, 130, 170];
/** The paragraphs that a list follows. */
const LIST_PARAGRAPHS = [30, 96, 162];

/**
 * Make the document of Section 12.5. It has 20,000 words in paragraphs of 100 words, and headings.
 * It also has 300 citation groups, 50 inline math nodes, 20 display math nodes, 10 footnotes,
 * 5 tables and 3 lists.
 */
function makeDocument(): string {
  const next = random(12_345);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const paragraphs = DOCUMENT_COUNTS.words / 100;
  // Each paragraph gets an equal part of the inline items. The remainder goes to the first paragraphs.
  const share = (count: number, index: number): number =>
    Math.floor(count / paragraphs) + (index < count % paragraphs ? 1 : 0);
  const blocks: string[] = [];
  let note = 0;
  for (let index = 0; index < paragraphs; index += 1) {
    if (index % 20 === 0) blocks.push(`## Section ${index / 20 + 1}`);
    const words = Array.from({ length: 100 }, () => pick(WORDS));
    const inserts: string[] = [];
    for (let item = 0; item < share(DOCUMENT_COUNTS.citationGroups, index); item += 1) {
      inserts.push(
        next() < 0.5
          ? `[see @smith${item}${index}, p. ${item + 3}; @fig:growth]`
          : `@lee${index}${item} [p. ${item + 1}]`,
      );
    }
    for (let item = 0; item < share(DOCUMENT_COUNTS.inlineMath, index); item += 1) {
      inserts.push(`$x_${item} + \\alpha^2$`);
    }
    for (let item = 0; item < share(DOCUMENT_COUNTS.displayMath, index); item += 1) {
      inserts.push(`$$ \\frac{a}{b} = ${item} $$`);
    }
    if (index % (paragraphs / DOCUMENT_COUNTS.footnotes) === 0) {
      note += 1;
      inserts.push(`[^${note}]`);
    }
    // Each insert replaces no word. It goes after a word, so the text keeps 100 words.
    for (const insert of inserts) {
      const at = Math.floor(next() * words.length);
      words[at] = `${words[at] ?? ''} ${insert}`;
    }
    blocks.push(`${words.join(' ')}.`);
    if (TABLE_PARAGRAPHS.includes(index)) {
      const rows = Array.from(
        { length: 6 },
        (_, row) => `| ${row} | ${pick(WORDS)} ${pick(WORDS)} | $x_${row}$ | ${pick(WORDS)} |`,
      );
      blocks.push(['| ID | Group | Value | Note |', '|---|:--|--:|:-:|', ...rows].join('\n'));
    }
    if (LIST_PARAGRAPHS.includes(index)) {
      blocks.push(
        Array.from({ length: 5 }, (_, item) => `${item + 1}. ${pick(WORDS)} ${pick(WORDS)}`).join(
          '\n',
        ),
      );
    }
  }
  for (let index = 1; index <= DOCUMENT_COUNTS.footnotes; index += 1) {
    blocks.push(`[^${index}]: A note with ${pick(WORDS)} and @smith${index}.`);
  }
  return `${blocks.join('\n\n')}\n`;
}

/** Count the nodes of each type, with an explicit stack. */
function countTypes(tree: MdRoot): Map<string, number> {
  const counts = new Map<string, number>();
  const stack: unknown[] = [tree];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    const record = node as { type?: string; children?: unknown[] };
    if (typeof record.type === 'string')
      counts.set(record.type, (counts.get(record.type) ?? 0) + 1);
    if (Array.isArray(record.children)) stack.push(...record.children);
  }
  return counts;
}

describe('the speed of the Markdown mapper on a large document', () => {
  const text = makeDocument();

  it('makes a document with the content of Section 12.5', () => {
    const tree = parseMarkdown(text);
    const counts = countTypes(tree);
    expect(counts.get('citationGroup')).toBe(
      DOCUMENT_COUNTS.citationGroups + DOCUMENT_COUNTS.footnotes,
    );
    expect(counts.get('inlineMath')).toBe(DOCUMENT_COUNTS.inlineMath + DOCUMENT_COUNTS.tables * 6);
    expect(counts.get('displayMath')).toBe(DOCUMENT_COUNTS.displayMath);
    expect(counts.get('footnoteDefinition')).toBe(DOCUMENT_COUNTS.footnotes);
    expect(counts.get('footnoteReference')).toBe(DOCUMENT_COUNTS.footnotes);
    expect(counts.get('table')).toBe(DOCUMENT_COUNTS.tables);
    expect(counts.get('list')).toBe(DOCUMENT_COUNTS.lists);
    expect(counts.get('rawBlock') ?? 0).toBe(0);
    expect(counts.get('rawInline') ?? 0).toBe(0);
    expect(listCitations(tree).length).toBeGreaterThan(DOCUMENT_COUNTS.citationGroups);
    expect(text.split(/\s+/).length).toBeGreaterThan(DOCUMENT_COUNTS.words);
  });

  it(`parses the document in less than ${DOCUMENT_PARSE_LIMIT_MS} ms`, () => {
    parseMarkdown(text);
    expect(minimumTimeOf(() => parseMarkdown(text), 3)).toBeLessThan(DOCUMENT_PARSE_LIMIT_MS);
  });

  it(`writes the document in less than ${DOCUMENT_WRITE_LIMIT_MS} ms`, () => {
    const tree = parseMarkdown(text);
    writeMarkdown(tree);
    expect(minimumTimeOf(() => writeMarkdown(tree), 3)).toBeLessThan(DOCUMENT_WRITE_LIMIT_MS);
  });

  it(`maps the document to ProseMirror and back in less than ${DOCUMENT_PROSEMIRROR_LIMIT_MS} ms`, () => {
    const tree = parseMarkdown(text);
    const roundTrip = (): MdRoot => proseMirrorToMdast(mdastToProseMirror(tree));
    expect(semanticTree(roundTrip())).toEqual(semanticTree(tree));
    expect(minimumTimeOf(roundTrip, 3)).toBeLessThan(DOCUMENT_PROSEMIRROR_LIMIT_MS);
  });
});

describe('the parse of pathological input', () => {
  for (const input of PATHOLOGICAL_INPUTS) {
    const checkGrowth = input.parseQuadraticInMicromark !== true;
    const growth = checkGrowth
      ? 'with linear growth'
      : 'with no growth check, because micromark is quadratic for this input (O13)';
    it(
      `parses ${INPUT_LENGTH} characters of ${input.name} in less than ${PATHOLOGICAL_LIMIT_MS} ms, ${growth}`,
      { timeout: TEST_TIMEOUT_MS },
      () => {
        expectFastAndLinear(
          (length) => makeInput(input, length),
          (text) => {
            parseMarkdown(text);
          },
          input.name,
          'characters',
          checkGrowth,
        );
      },
    );
  }
});
describe('deep nesting', () => {
  // Section 12.5: part A uses an explicit stack, not recursion. Thus deep nesting does not overflow the
  // stack in normalizeMarkdownTree, semanticTree and the writer. The tests make the trees directly, so
  // that the speed of the parser for deep lists has no effect. The parse tests above check the parser.
  // A tree for the size n has n / 2 levels, as the text of n characters "> " has.

  /**
   * The types of the nodes on the path of first children, with a loop. A text node gives "text:" and
   * its value. A div or a span gives its type and its classes, for example "span.c". The function reads
   * the fields "children", "blocks", "items" and "content".
   */
  function firstChildChain(start: unknown): string[] {
    const chain: string[] = [];
    let node = start as Record<string, unknown> | undefined;
    while (node !== undefined) {
      const kind = String(node.type ?? node.kind ?? '');
      const classes = (node.attributes as MdAttributes | undefined)?.classes ?? [];
      if (kind === 'text') chain.push(`text:${String(node.value ?? node.text)}`);
      else if (kind === 'div' || kind === 'span') chain.push([kind, ...classes].join('.'));
      else if (kind !== 'root') chain.push(kind);
      const next = [node.children, node.blocks, node.items, node.content].find(Array.isArray);
      let child: unknown = next?.[0];
      while (Array.isArray(child)) child = child[0];
      node = child as Record<string, unknown> | undefined;
    }
    return chain;
  }

  /** A paragraph in `depth` containers. `wrap` makes one container around a block. */
  function deepTree(wrap: (child: MdBlock, level: number) => MdBlock, depth: number): MdRoot {
    let block: MdBlock = { type: 'paragraph', children: [{ type: 'text', value: 'x' }] };
    for (let level = 0; level < depth; level += 1) block = wrap(block, level);
    return { type: 'root', children: [block] };
  }

  const quote = (child: MdBlock): MdBlock => ({ type: 'blockquote', children: [child] });
  const list = (child: MdBlock): MdBlock => ({
    type: 'list',
    ordered: false,
    start: null,
    delimiter: null,
    spread: false,
    children: [{ type: 'listItem', children: [child] }],
  });
  const mixed = (child: MdBlock, level: number): MdBlock =>
    level % 2 === 0 ? quote(child) : list(child);

  /** The attributes of the divs and the spans of the deep trees. */
  const attributes = (name = 'c'): MdAttributes => ({ id: null, classes: [name], keyValues: [] });
  const div = (child: MdBlock): MdBlock => ({
    type: 'div',
    attributes: attributes(),
    children: [child],
  });
  const quotedDivs = (child: MdBlock, level: number): MdBlock =>
    level % 2 === 0 ? div(child) : quote(child);

  const TREES: ReadonlyArray<readonly [string, (child: MdBlock, level: number) => MdBlock]> = [
    ['block quotes', quote],
    ['bullet lists', list],
    ['block quotes and lists', mixed],
    ['divs', div],
    ['divs and block quotes', quotedDivs],
  ];

  /**
   * A paragraph with the text "x" in `depth` spans. The span of each level has a different class
   * (c0 is the innermost span). Spans with equal attributes on one text are one span (rule N17).
   */
  function deepSpans(depth: number): MdRoot {
    let inline: MdInline = { type: 'text', value: 'x' };
    for (let level = 0; level < depth; level += 1) {
      inline = { type: 'span', attributes: attributes(`c${level}`), children: [inline] };
    }
    return { type: 'root', children: [{ type: 'paragraph', children: [inline] }] };
  }

  /** The depth of the span write test: the text has about 20,000 characters. */
  const SPAN_DEPTH = 2000;

  for (const [name, wrap] of TREES) {
    it(
      `normalizes ${INPUT_LENGTH / 2} levels of ${name} in less than ${PATHOLOGICAL_LIMIT_MS} ms, with linear growth`,
      { timeout: TEST_TIMEOUT_MS },
      () => {
        expectFastAndLinear(
          (size) => deepTree(wrap, size / 2),
          (tree) => {
            normalizeMarkdownTree(tree);
          },
          `normalizeMarkdownTree, ${name}`,
          'levels times 2',
        );
      },
    );

    it(
      `makes the semantic tree of ${INPUT_LENGTH / 2} levels of ${name} in less than ${PATHOLOGICAL_LIMIT_MS} ms, with linear growth`,
      { timeout: TEST_TIMEOUT_MS },
      () => {
        expectFastAndLinear(
          (size) => deepTree(wrap, size / 2),
          (tree) => {
            semanticTree(tree);
          },
          `semanticTree, ${name}`,
          'levels times 2',
        );
      },
    );
  }

  it(
    `normalizes ${INPUT_LENGTH / 2} levels of spans in less than ${PATHOLOGICAL_LIMIT_MS} ms, with linear growth`,
    { timeout: TEST_TIMEOUT_MS },
    () => {
      expectFastAndLinear(
        (size) => deepSpans(size / 2),
        (tree) => {
          normalizeMarkdownTree(tree);
        },
        'normalizeMarkdownTree, spans',
        'levels times 2',
      );
    },
  );

  it(
    `makes the semantic tree of ${INPUT_LENGTH / 2} levels of spans in less than ${PATHOLOGICAL_LIMIT_MS} ms, with linear growth`,
    { timeout: TEST_TIMEOUT_MS },
    () => {
      expectFastAndLinear(
        (size) => deepSpans(size / 2),
        (tree) => {
          semanticTree(tree);
        },
        'semanticTree, spans',
        'levels times 2',
      );
    },
  );

  for (const [name, make] of [
    ['divs', (depth: number) => deepTree(div, depth)],
    ['divs and block quotes', (depth: number) => deepTree(quotedDivs, depth)],
    ['spans', deepSpans],
  ] as const) {
    it(
      `maps ${INPUT_LENGTH / 2} levels of ${name} to ProseMirror JSON and back in less than ${PATHOLOGICAL_LIMIT_MS} ms, with linear growth`,
      { timeout: TEST_TIMEOUT_MS },
      () => {
        expectFastAndLinear(
          (size) => make(size / 2),
          (tree) => {
            proseMirrorToMdast(mdastToProseMirror(tree));
          },
          `mdastToProseMirror and proseMirrorToMdast, ${name}`,
          'levels times 2',
        );
        // toEqual uses recursion, so the test compares the chain of first children with a loop.
        const tree = make(INPUT_LENGTH / 2);
        const back = proseMirrorToMdast(mdastToProseMirror(tree));
        expect(firstChildChain(back)).toEqual(firstChildChain(tree));
      },
    );
  }

  it(
    `writes ${SPAN_DEPTH} levels of spans, and a new parse gives the same tree`,
    { timeout: TEST_TIMEOUT_MS },
    () => {
      // Each level has 9 or 10 characters, for example "[" and "]{.c123}". Thus the text has about
      // 20,000 characters.
      const tree = deepSpans(SPAN_DEPTH);
      const levels = Array.from({ length: SPAN_DEPTH }, (_, level) => level);
      const written = writeMarkdown(tree);
      expect(written).toBe(
        `${'['.repeat(SPAN_DEPTH)}x${levels.map((level) => `]{.c${level}}`).join('')}\n`,
      );
      const spans = levels.map((level) => `span.c${SPAN_DEPTH - 1 - level}`);
      expect(firstChildChain(parseMarkdown(written))).toEqual(['paragraph', ...spans, 'text:x']);
      // The semantic tree has no deep nesting: the spans are marks of one run.
      expect(semanticTree(parseMarkdown(written))).toEqual(semanticTree(tree));
    },
  );

  it(
    `writes ${Math.floor(INPUT_LENGTH / 6)} levels of divs, and a new parse gives the same tree`,
    { timeout: TEST_TIMEOUT_MS },
    () => {
      // Rule W25: the fence of a div has 3 colons plus its nesting height. Thus the text grows
      // quadratically with the depth. This depth is the depth of the parse of 20,000 characters "::: a".
      const depth = Math.floor(INPUT_LENGTH / 6);
      const tree = deepTree(div, depth);
      const written = writeMarkdown(tree);
      expect(written.startsWith(`${':'.repeat(depth + 2)} c\n${':'.repeat(depth + 1)} c\n`)).toBe(
        true,
      );
      expect(written.endsWith(`\n${':'.repeat(depth + 1)}\n${':'.repeat(depth + 2)}\n`)).toBe(true);
      const expected = [...Array<string>(depth).fill('div.c'), 'paragraph', 'text:x'];
      expect(firstChildChain(parseMarkdown(written))).toEqual(expected);
    },
  );

  it(
    `writes ${INPUT_LENGTH / 2} levels of block quotes, and a new parse gives the same tree`,
    { timeout: TEST_TIMEOUT_MS },
    () => {
      const depth = INPUT_LENGTH / 2;
      const tree = deepTree(quote, depth);
      const written = writeMarkdown(tree);
      expect(written).toBe(`${'> '.repeat(depth)}x\n`);
      // toEqual uses recursion, so the test compares the chain of first children with a loop.
      const expected = [...Array<string>(depth).fill('blockquote'), 'paragraph', 'text:x'];
      expect(firstChildChain(parseMarkdown(written))).toEqual(expected);
      const semantic = firstChildChain(semanticTree(parseMarkdown(written)).blocks[0]);
      expect(semantic).toHaveLength(depth + 2);
      expect(semantic).toEqual(firstChildChain(semanticTree(tree).blocks[0]));
    },
  );
});
