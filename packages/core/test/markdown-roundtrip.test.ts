// Round-trip tests of the Markdown mapper on the fixtures (docs/M2-DESIGN.md Sections 2 and 12.3).
//
// For each fixture:
//
// - A8: the parser does not throw. A tree fixture has no problem in checkMarkdownTree.
// - The raw nodes have the reasons of the manifest, in source order. A5: each line of a raw value is
//   a substring of the parsed text.
// - A2: the writer writes the canonical output. The canonical output does not change in a new write.
// - A3: the writer is idempotent. A1: a write and a new parse keep the semantic tree.
// - A4: the ProseMirror document agrees with the schema, and the ProseMirror path gives the same results.
// - A7: the tree agrees with the Pandoc result of the input, and with the Pandoc result of the output
//   (writer safety). A known difference has no compare with the input.
// - A10: the input and the output have the same Pandoc result, except with the tag "pandoc-changes".
// - A15 (docs/M2B-DESIGN.md): a fixture with the field "labels" gives these labels in source order.
//
// The Markdown files of the fixture project are canonical: a write gives the same text.
//
// The Pandoc results are the committed files of scripts/markdown-oracle.mjs. The tests do not run Pandoc.

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { Node as PmNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import {
  checkMarkdownTree,
  createProseMirrorSchema,
  listLabels,
  listRawNodes,
  mdastToProseMirror,
  normalizeMarkdownText,
  normalizeMarkdownTree,
  parseMarkdown,
  proseMirrorToMdast,
  readMarkdownFile,
  semanticTree,
  writeMarkdown,
  writeMarkdownFile,
  type LabelOccurrence,
  type MdRoot,
} from '../src/markdown/index.js';
import {
  REPO_ROOT,
  affixParser,
  listProjectMarkdownFiles,
  loadFixtures,
  type Fixture,
  type FixtureGolden,
} from './helpers/markdown-fixtures.js';
import {
  matchBlocks,
  normalizeTreeForOracle,
  oracleEqual,
  oracleText,
  type OracleBlock,
} from './helpers/markdown-oracle.js';

const schema = createProseMirrorSchema();
const parseAffix = affixParser(parseMarkdown);

/** A label in the form of the field "labels" of the manifest (helpers/markdown-fixtures.ts). */
function labelItem(occurrence: LabelOccurrence): string {
  const place = occurrence.inUnusedFootnote ? ' unused' : occurrence.inFootnote ? ' footnote' : '';
  return `${occurrence.source} ${occurrence.label} ${occurrence.prefix ?? '-'}${place}`;
}

/** The labels of a tree in the form of the manifest. */
function labelsOf(tree: MdRoot): string[] {
  return listLabels(tree).map(labelItem);
}

/** A body tree, with the front matter of a full file. */
interface Doc {
  frontMatter: string | null;
  tree: MdRoot;
  /** The text that the parser read: the body with LF line ends and no byte order mark. */
  body: string;
}

/** The read and write functions of a fixture source. */
interface Codec {
  read(text: string): Doc;
  write(doc: Pick<Doc, 'frontMatter' | 'tree'>): string;
}

const BODY_CODEC: Codec = {
  read: (text) => ({
    frontMatter: null,
    tree: parseMarkdown(text),
    body: normalizeMarkdownText(text).text,
  }),
  write: (doc) => writeMarkdown(doc.tree),
};

const FILE_CODEC: Codec = {
  read: (text) => {
    const file = readMarkdownFile(text);
    return { frontMatter: file.frontMatter, tree: file.tree, body: file.body };
  },
  write: (doc) => writeMarkdownFile(doc),
};

/** True for a Result file (FORMAT.md Section 4.3). Only these files have front matter. */
function isResultFile(path: string): boolean {
  return relative(REPO_ROOT, path)
    .split('\\')
    .join('/')
    .startsWith('fixtures/projects/minimal/results/');
}

/** Map a tree to ProseMirror and back. The document must agree with the schema. */
function throughProseMirror(tree: MdRoot): MdRoot {
  const json = mdastToProseMirror(tree);
  PmNode.fromJSON(schema, json).check();
  return proseMirrorToMdast(json);
}

function oracleBlocks(tree: MdRoot): OracleBlock[] {
  return normalizeTreeForOracle(normalizeMarkdownTree(tree), parseAffix);
}

/** Check A7: the tree agrees with a Pandoc result. Show both sides if not. */
function expectPandocAgreement(tree: MdRoot, golden: FixtureGolden): void {
  if ('error' in golden) throw new Error(`Pandoc stopped with an error: ${golden.error}`);
  const blocks = oracleBlocks(tree);
  const agree = matchBlocks(blocks, golden.blocks);
  if (!agree) {
    expect.fail(
      `The tree does not agree with Pandoc.\n  tree:   ${oracleText(blocks, 3000)}\n` +
        `  Pandoc: ${oracleText(golden.blocks, 3000)}`,
    );
  }
}

/** Check A5: each line of the value of each raw node is a substring of the parsed text. */
function expectRawBytesKept(doc: Doc): void {
  for (const raw of listRawNodes(doc.tree)) {
    for (const line of raw.value.split('\n')) {
      expect(doc.body.includes(line), `${raw.reason}: ${JSON.stringify(line)}`).toBe(true);
    }
  }
}

/**
 * The position points of a tree that have a field other than line, column and offset. A micromark
 * point also has the fields `_index` and `_bufferIndex`. The API (for example `listLabels` and the
 * CLI output) must not show them.
 */
function pointsWithOtherFields(tree: MdRoot): string[] {
  const found: string[] = [];
  const stack: unknown[] = [tree];
  while (stack.length > 0) {
    const node = stack.pop() as { type?: string; position?: unknown; children?: unknown[] };
    const position = node.position as { start?: object; end?: object } | undefined;
    for (const point of [position?.start, position?.end]) {
      if (point === undefined) continue;
      const keys = Object.keys(point).sort();
      if (keys.join(' ') !== 'column line offset') found.push(`${node.type}: ${keys.join(' ')}`);
    }
    if (Array.isArray(node.children)) stack.push(...node.children);
  }
  return found;
}

/** Run a function once, when a test needs its result. */
function lazy<T>(make: () => T): () => T {
  let done = false;
  let value: T | undefined;
  return () => {
    if (!done) {
      value = make();
      done = true;
    }
    return value as T;
  };
}

function fixtureTests(fixture: Fixture): void {
  const codec = fixture.source === 'file' ? FILE_CODEC : BODY_CODEC;
  const tags = new Set<string>(fixture.tags);
  const fromTree = fixture.tree !== null;

  /** The input document: the parsed input, or the tree of a tree fixture. */
  const input = lazy((): Doc => {
    if (fixture.tree !== null) return { frontMatter: null, tree: fixture.tree, body: '' };
    return codec.read(fixture.input);
  });
  const written = lazy(() => codec.write(input()));

  if (fromTree) {
    it('finds no problem in the input tree', () => {
      expect(checkMarkdownTree(input().tree)).toEqual([]);
    });
  } else {
    it('parses the input and does not throw (A8)', () => {
      expect(() => input()).not.toThrow();
    });

    it('gives the raw nodes of the manifest in source order', () => {
      expect(listRawNodes(input().tree).map((raw) => raw.reason)).toEqual(fixture.raw);
    });

    it('keeps the bytes of each raw node of the input (A5)', () => {
      expectRawBytesKept(input());
    });

    it('gives position points with only the fields line, column and offset', () => {
      expect(pointsWithOtherFields(input().tree)).toEqual([]);
    });
  }

  it('keeps the bytes of each raw node of the output (A5)', () => {
    expectRawBytesKept(codec.read(fixture.output));
  });

  const labels = fixture.labels;
  if (labels !== undefined) {
    it('gives the labels of the manifest in source order, for the input and the output (A15)', () => {
      expect(labelsOf(input().tree)).toEqual(labels);
      expect(labelsOf(codec.read(fixture.output).tree)).toEqual(fixture.outputLabels ?? labels);
    });
  }

  it('writes the canonical output (A2)', () => {
    expect(written()).toBe(fixture.output);
  });

  it('writes the canonical output again after a parse of the output (A2)', () => {
    expect(codec.write(codec.read(fixture.output))).toBe(fixture.output);
  });

  it('writes the same text after a parse of the written text (A3)', () => {
    const text = written();
    expect(codec.write(codec.read(text))).toBe(text);
  });

  it('keeps the semantic tree after the write and a new parse (A1)', () => {
    const before = input();
    const after = codec.read(written());
    expect(semanticTree(after.tree)).toEqual(semanticTree(before.tree));
    expect(after.frontMatter).toBe(before.frontMatter);
  });

  it('gives a correct ProseMirror document and the same results on the ProseMirror path (A4)', () => {
    const before = input();
    const mapped = throughProseMirror(before.tree);
    expect(semanticTree(mapped)).toEqual(semanticTree(before.tree));
    expect(codec.write({ frontMatter: before.frontMatter, tree: mapped })).toBe(written());
    const output = codec.read(fixture.output);
    const mappedOutput = throughProseMirror(output.tree);
    expect(codec.write({ frontMatter: output.frontMatter, tree: mappedOutput })).toBe(
      fixture.output,
    );
  });

  if (tags.has('pandoc-error')) return;

  if (!tags.has('known-difference')) {
    it('agrees with the Pandoc result of the input (A7)', () => {
      expectPandocAgreement(input().tree, fixture.inputGolden);
    });
  }

  if (tags.has('not-canonical')) {
    // A known difference keeps its Pandoc result in the output, unless the save changes it.
    if (!tags.has('known-difference') || tags.has('pandoc-changes')) {
      it('agrees with the Pandoc result of the output (A7, writer safety)', () => {
        expectPandocAgreement(input().tree, fixture.outputGolden);
      });
    }

    if (tags.has('pandoc-changes')) {
      it('has a different Pandoc result for the output (tag "pandoc-changes")', () => {
        expect(oracleEqual(fixture.inputGolden, fixture.outputGolden)).toBe(false);
      });
    } else {
      it('has the same Pandoc result for the input and the output (A10)', () => {
        expect(oracleEqual(fixture.inputGolden, fixture.outputGolden)).toBe(true);
      });
    }
  }
}

describe('the round trip of the Markdown fixtures', () => {
  for (const fixture of loadFixtures()) {
    describe(fixture.id, () => fixtureTests(fixture));
  }
});

describe('the round trip of the Markdown files of the fixture project', () => {
  for (const path of listProjectMarkdownFiles()) {
    describe(relative(REPO_ROOT, path).split('\\').join('/'), () => {
      const text = readFileSync(path, 'utf8');
      const file = lazy(() => FILE_CODEC.read(text));
      const written = lazy(() => FILE_CODEC.write(file()));

      it('reads the file and keeps the bytes of each raw node (A8, A5)', () => {
        expectRawBytesKept(file());
      });

      it('keeps the semantic tree and the front matter after the write and a new parse (A1)', () => {
        const after = FILE_CODEC.read(written());
        expect(semanticTree(after.tree)).toEqual(semanticTree(file().tree));
        expect(after.frontMatter).toBe(file().frontMatter);
      });

      // FORMAT.md Section 4: only a Result file (results/<id>.md) starts with front matter. Section
      // files and legend files have no front matter.
      if (isResultFile(path)) {
        it('writes the front matter bytes with no change', () => {
          const frontMatter = file().frontMatter;
          expect(frontMatter).not.toBeNull();
          expect(normalizeMarkdownText(text).text.startsWith(frontMatter ?? '')).toBe(true);
          expect(written().startsWith(frontMatter ?? '')).toBe(true);
          expect(written().slice((frontMatter ?? '').length)).toBe(
            `\n${writeMarkdown(file().tree)}`,
          );
        });
      } else {
        it('finds no front matter and writes only the body', () => {
          expect(file().frontMatter).toBeNull();
          expect(readMarkdownFile(text).frontMatterUnclosed).toBe(false);
          expect(written()).toBe(writeMarkdown(file().tree));
        });
      }

      it('writes the same text after a parse of the written text (A2, A3)', () => {
        expect(FILE_CODEC.write(FILE_CODEC.read(written()))).toBe(written());
      });

      it('is canonical: the write gives the same text (A2)', () => {
        expect(written()).toBe(text);
      });

      it('gives a correct ProseMirror document and the same text on the ProseMirror path (A4)', () => {
        const mapped = throughProseMirror(file().tree);
        expect(semanticTree(mapped)).toEqual(semanticTree(file().tree));
        expect(FILE_CODEC.write({ frontMatter: file().frontMatter, tree: mapped })).toBe(written());
      });
    });
  }
});
