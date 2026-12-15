// Property tests of the Markdown mapper (docs/M2-DESIGN.md Section 12.4 and docs/M2B-DESIGN.md
// Section 12.3).
//
// The generators are in helpers/markdown-generators.ts:
//
// - G1: random Markdown text (`markdownTextArbitrary`).
// - G2: random trees in normal form (`treeArbitrary`).
// - P7 uses `escapeTextArbitrary`. P8 uses `citationGroupArbitrary`. P9 uses
//   `writableAttributesArbitrary`.
//
// Each property uses a fixed seed and runs 200 times. These environment variables change the values:
//
// - PANELSCRIBE_FC_RUNS: the number of runs of each property.
// - PANELSCRIBE_FC_SEED: the seed. Use the seed of a failure message to run the same inputs again.
//
// A failure message gives the seed, the path and the shrunk counterexample.

import fc from 'fast-check';
import { Node as PmNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import {
  checkMarkdownTree,
  createProseMirrorSchema,
  listRawNodes,
  mdastToProseMirror,
  normalizeMarkdownText,
  parseMarkdown,
  proseMirrorToMdast,
  semanticTree,
  writeMarkdown,
  type MdAttributes,
  type MdBlock,
  type MdCitationGroup,
  type MdInline,
  type MdRoot,
} from '../src/markdown/index.js';
import {
  citationGroupArbitrary,
  escapeTextArbitrary,
  markdownTextArbitrary,
  treeArbitrary,
  writableAttributesArbitrary,
} from './helpers/markdown-generators.js';

const DEFAULT_RUNS = 200;
const DEFAULT_SEED = 20261214;

/** Read a positive integer from an environment variable. */
function integerFromEnvironment(name: string, fallback: number): number {
  const text = process.env[name];
  if (text === undefined || text === '') return fallback;
  const value = Number(text);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`The value of ${name} is not an integer: ${text}`);
  }
  return value;
}

const RUNS = integerFromEnvironment('PANELSCRIBE_FC_RUNS', DEFAULT_RUNS);
const SEED = integerFromEnvironment('PANELSCRIBE_FC_SEED', DEFAULT_SEED);

/** The time limit of one property test. The properties parse and write many inputs. */
const PROPERTY_TIMEOUT_MS = 60_000;

/**
 * Run a property with the fixed seed. If the property fails, the test fails with the fast-check
 * report: the seed, the path, the shrunk counterexample and the error.
 */
function checkProperty<T>(property: fc.IProperty<T>): void {
  const details = fc.check(property, { numRuns: RUNS, seed: SEED });
  if (!details.failed) return;
  const report = fc.defaultReportMessage(details) ?? 'The property failed.';
  expect.fail(
    `${report}\n\nThe error of the shrunk counterexample:\n${describeError(details.errorInstance)}\n\n` +
      `Seed: ${SEED}. Runs: ${RUNS}. ` +
      `To run the same inputs again, set PANELSCRIBE_FC_SEED=${SEED}.`,
  );
}

/** The message of an error. For a failed compare, also the two values as JSON. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const compare = error as Error & { actual?: unknown; expected?: unknown };
  if (!('actual' in compare) || !('expected' in compare)) return error.message;
  const json = (value: unknown): string => JSON.stringify(value)?.slice(0, 4000) ?? 'undefined';
  return `${error.message}\nActual:   ${json(compare.actual)}\nExpected: ${json(compare.expected)}`;
}

const schema = createProseMirrorSchema();

/** Map a tree to ProseMirror JSON, check the JSON against the schema, and map it back. */
function throughProseMirror(tree: MdRoot): MdRoot {
  const json = mdastToProseMirror(tree);
  const node = PmNode.fromJSON(schema, json);
  node.check();
  expect(node.toJSON()).toEqual(json);
  return proseMirrorToMdast(json);
}

/** A root with one block. */
function rootOf(...children: MdBlock[]): MdRoot {
  return { type: 'root', children };
}

/** A root with one paragraph. */
function paragraphOf(...children: MdInline[]): MdRoot {
  return rootOf({ type: 'paragraph', children });
}

function textOf(value: string): MdInline {
  return { type: 'text', value };
}

/** The attributes of the divs, headings and spans of a tree, in source order. */
function attributesOf(tree: MdRoot): MdAttributes[] {
  const found: MdAttributes[] = [];
  const stack: unknown[] = [tree];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (typeof node !== 'object' || node === null) continue;
    const record = node as { type?: string; attributes?: MdAttributes; children?: unknown[] };
    if (record.attributes !== undefined && record.type !== 'displayMath') {
      const { id, classes, keyValues } = record.attributes;
      found.push({ id, classes: [...classes], keyValues: keyValues.map(([k, v]) => [k, v]) });
    }
    if (Array.isArray(record.children)) stack.push(...[...record.children].reverse());
  }
  return found;
}

/**
 * The maximum runs of letters (Unicode category L) in a text, with the count of each run.
 * The writer can write a character as a numeric character reference (Section 10.2, flanking), and
 * U+00A0 as `&nbsp;`. The function decodes these references first. P3 uses input with no `&`, so
 * each reference in the output comes from the writer.
 */
function letterWords(text: string, decodeReferences: boolean): Map<string, number> {
  // M2b (P3): the writer writes `#x` for `id=x` and `.a .b` for `class="a b"`. Thus the words `id`
  // and `class` directly before `=` in the input do not count.
  const source = decodeReferences ? text : text.replace(/(?<!\p{L})(?:id|class)(?==)/gu, '');
  const decoded = decodeReferences
    ? source
        .replace(/&#(\d+);/g, (_, digits: string) => String.fromCodePoint(Number(digits)))
        .replace(/&#[xX]([0-9a-fA-F]+);/g, (_, digits: string) =>
          String.fromCodePoint(Number.parseInt(digits, 16)),
        )
        .replace(/&nbsp;/g, ' ')
    : source;
  const counts = new Map<string, number>();
  for (const match of decoded.matchAll(/\p{L}+/gu)) {
    counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
  }
  return counts;
}

/** The words of the input that the output does not contain as many times. */
function lostWords(input: string, output: string): string[] {
  const before = letterWords(input, false);
  const after = letterWords(output, true);
  const lost: string[] = [];
  for (const [word, count] of before) {
    if ((after.get(word) ?? 0) < count) lost.push(word);
  }
  return lost;
}

describe('the property tests of the Markdown mapper', () => {
  it(
    `P1: parseMarkdown does not throw for random text (A8, seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(markdownTextArbitrary(), (text) => {
          parseMarkdown(text);
        }),
      );
    },
  );

  it(
    `P2: a write and a new parse keep the semantic tree, and the writer is idempotent (A1, A3, seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(markdownTextArbitrary(), (text) => {
          const tree = parseMarkdown(text);
          const written = writeMarkdown(tree);
          const again = parseMarkdown(written);
          expect(semanticTree(again)).toEqual(semanticTree(tree));
          expect(writeMarkdown(again)).toBe(written);
        }),
      );
    },
  );

  it(
    `P3: the written text contains each word of letters of the input (A6, seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(markdownTextArbitrary({ footnotes: false }), (text) => {
          const written = writeMarkdown(parseMarkdown(text));
          expect(lostWords(text, written)).toEqual([]);
        }),
      );
    },
  );

  it(
    `P4: random text gives a correct ProseMirror document and the same results on the ProseMirror path (A4, seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(markdownTextArbitrary(), (text) => {
          const tree = parseMarkdown(text);
          const mapped = throughProseMirror(tree);
          expect(semanticTree(mapped)).toEqual(semanticTree(tree));
          const written = writeMarkdown(mapped);
          expect(written).toBe(writeMarkdown(tree));
          expect(writeMarkdown(throughProseMirror(parseMarkdown(written)))).toBe(written);
        }),
      );
    },
  );

  it(
    `P4: random trees give a correct ProseMirror document and the same results on the ProseMirror path (A4, seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(treeArbitrary(), (tree) => {
          const mapped = throughProseMirror(tree);
          expect(semanticTree(mapped)).toEqual(semanticTree(tree));
          // P6 checks that the writer can write each tree. This property checks only the ProseMirror path.
          if (checkMarkdownTree(tree).length === 0) {
            expect(writeMarkdown(mapped)).toBe(writeMarkdown(tree));
          }
        }),
      );
    },
  );

  it(
    `P5: each line of each raw value is a substring of the input (A5, seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(markdownTextArbitrary(), (text) => {
          const normalized = normalizeMarkdownText(text).text;
          const lost: string[] = [];
          for (const raw of listRawNodes(parseMarkdown(text))) {
            for (const line of raw.value.split('\n')) {
              if (!normalized.includes(line)) lost.push(`${raw.reason}: ${JSON.stringify(line)}`);
            }
          }
          expect(lost).toEqual([]);
        }),
      );
    },
  );

  it(
    `P6: random trees have no problem, and a write and a new parse keep the semantic tree (seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(treeArbitrary(), (tree) => {
          expect(checkMarkdownTree(tree)).toEqual([]);
          const written = writeMarkdown(tree);
          const again = parseMarkdown(written);
          expect(semanticTree(again)).toEqual(semanticTree(tree));
          expect(writeMarkdown(again)).toBe(written);
        }),
      );
    },
  );

  it(
    `P7: text with the characters of the escape table parses back to the same text (seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(escapeTextArbitrary, (text) => {
          const tree = paragraphOf({ type: 'text', value: text });
          expect(checkMarkdownTree(tree)).toEqual([]);
          expect(semanticTree(parseMarkdown(writeMarkdown(tree)))).toEqual(semanticTree(tree));
        }),
      );
    },
  );

  // Section 10.3: the escapes depend on the context. A heading and a table cell have no paragraph start.
  // A list item and a block quote add a container prefix.
  const ESCAPE_CONTEXTS: ReadonlyArray<readonly [string, (text: string) => MdRoot]> = [
    [
      'a heading',
      (text) => rootOf({ type: 'heading', depth: 2, children: [{ type: 'text', value: text }] }),
    ],
    [
      'a table cell',
      (text) =>
        rootOf({
          type: 'table',
          align: [null, null],
          columnWidths: null,
          children: [
            {
              type: 'tableRow',
              children: [
                { type: 'tableCell', children: [{ type: 'text', value: 'a' }] },
                { type: 'tableCell', children: [{ type: 'text', value: 'b' }] },
              ],
            },
            {
              type: 'tableRow',
              children: [
                { type: 'tableCell', children: [{ type: 'text', value: text }] },
                { type: 'tableCell', children: [{ type: 'text', value: text }] },
              ],
            },
          ],
        }),
    ],
    [
      'a list item',
      (text) =>
        rootOf({
          type: 'list',
          ordered: false,
          start: null,
          delimiter: null,
          spread: false,
          children: [
            {
              type: 'listItem',
              children: [{ type: 'paragraph', children: [{ type: 'text', value: text }] }],
            },
          ],
        }),
    ],
    [
      'a block quote',
      (text) =>
        rootOf({
          type: 'blockquote',
          children: [{ type: 'paragraph', children: [{ type: 'text', value: text }] }],
        }),
    ],
    [
      'a paragraph after a hard break',
      (text) =>
        paragraphOf({ type: 'text', value: 'a' }, { type: 'break' }, { type: 'text', value: text }),
    ],
    // M2b: a div, a span and a comment text (docs/M2B-DESIGN.md Section 12.3, P7).
    [
      'a div',
      (text) =>
        rootOf({
          type: 'div',
          attributes: { id: null, classes: ['note'], keyValues: [] },
          children: [{ type: 'paragraph', children: [textOf(text)] }],
        }),
    ],
    [
      'a span',
      (text) =>
        paragraphOf(
          textOf('a '),
          {
            type: 'span',
            attributes: { id: null, classes: ['c'], keyValues: [] },
            children: [textOf(text)],
          },
          textOf(' b'),
        ),
    ],
    [
      'a comment text',
      (text) =>
        paragraphOf(
          textOf('a '),
          {
            type: 'commentStart',
            attributes: { id: null, classes: ['comment-start'], keyValues: [['comment-id', '0']] },
            children: [textOf(text)],
          },
          textOf('b'),
        ),
    ],
  ];

  for (const [context, make] of ESCAPE_CONTEXTS) {
    it(
      `P7: text with the characters of the escape table in ${context} parses back to the same text (seed ${SEED})`,
      { timeout: PROPERTY_TIMEOUT_MS },
      () => {
        checkProperty(
          fc.property(escapeTextArbitrary, (text) => {
            const tree = make(text);
            expect(checkMarkdownTree(tree)).toEqual([]);
            expect(semanticTree(parseMarkdown(writeMarkdown(tree)))).toEqual(semanticTree(tree));
          }),
        );
      },
    );
  }

  /** The citation groups of a tree, in source order, with no positions. */
  function groupsOf(tree: MdRoot): MdCitationGroup[] {
    const groups: MdCitationGroup[] = [];
    const stack: unknown[] = [tree];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      if (typeof node !== 'object' || node === null) continue;
      const record = node as { type?: string; children?: unknown[] };
      if (record.type === 'citationGroup') {
        const { type, mode, items } = node as MdCitationGroup;
        groups.push({ type, mode, items: items.map((item) => ({ ...item })) });
      }
      if (Array.isArray(record.children)) stack.push(...[...record.children].reverse());
    }
    return groups;
  }

  it(
    `P8: a citation group with random items parses back to the same items (seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(
          citationGroupArbitrary,
          fc.constantFrom(
            ['', ''],
            ['See ', '.'],
            ['Growth was faster (', ').'],
            ['As ', ' showed, X is up.'],
          ),
          (group, [before, after]) => {
            const children: MdInline[] = [];
            if (before !== '') children.push({ type: 'text', value: before });
            children.push(group);
            if (after !== '') children.push({ type: 'text', value: after });
            const tree = paragraphOf(...children);
            expect(checkMarkdownTree(tree)).toEqual([]);
            const again = parseMarkdown(writeMarkdown(tree));
            expect(groupsOf(again)).toEqual([group]);
            expect(semanticTree(again)).toEqual(semanticTree(tree));
          },
        ),
      );
    },
  );

  it(
    `P9: random writable attributes on a span, an empty span, a div and a heading parse back to the same attributes (seed ${SEED})`,
    { timeout: PROPERTY_TIMEOUT_MS },
    () => {
      checkProperty(
        fc.property(
          writableAttributesArbitrary({ special: true }),
          writableAttributesArbitrary(),
          writableAttributesArbitrary({ nonEmpty: true }),
          (spanAttributes, divAttributes, headingAttributes) => {
            const tree = rootOf({
              type: 'div',
              attributes: divAttributes,
              children: [
                {
                  type: 'heading',
                  depth: 2,
                  attributes: headingAttributes,
                  children: [textOf('Title')],
                },
                {
                  type: 'paragraph',
                  children: [
                    {
                      type: 'span',
                      attributes: spanAttributes,
                      children: [textOf('a')],
                    },
                    textOf(' and '),
                    { type: 'span', attributes: spanAttributes, children: [] },
                  ],
                },
              ],
            });
            expect(checkMarkdownTree(tree)).toEqual([]);
            const again = parseMarkdown(writeMarkdown(tree));
            expect(attributesOf(again)).toEqual(attributesOf(tree));
            expect(semanticTree(again)).toEqual(semanticTree(tree));
          },
        ),
      );
    },
  );
});
