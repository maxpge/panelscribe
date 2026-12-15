// Load the Markdown fixtures of packages/core/test/fixtures/markdown (docs/M2-DESIGN.md Section 12.1).
//
// Each fixture has a manifest entry and these files:
//
// - "<name>.md": the input. For the source "tree", the canonical output of the tree.
// - "<name>.out.md": the canonical output, if it is not equal to the input (tag "not-canonical").
// - "<name>.tree.json": the input tree, only for the source "tree".
// - "<name>.pandoc.json" and "<name>.out.pandoc.json": the normalized Pandoc result of the two
//   Markdown files (scripts/markdown-oracle.mjs writes them).
//
// The source "file" uses readMarkdownFile and writeMarkdownFile. The other sources use the body
// functions. The field "raw" gives the reasons of the raw nodes of the input, in source order.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MdInline, MdRoot } from '../../src/markdown/types.js';
import type { OracleDocument } from './markdown-oracle.js';

export const FIXTURE_DIR = fileURLToPath(new URL('../fixtures/markdown/', import.meta.url));
export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * The groups and their minimum counts (docs/M2-DESIGN.md Section 12.1 and docs/M2B-DESIGN.md
 * Section 12.1). M2b adds 6 known differences, 7 manuscript fixtures and 6 groups.
 */
export const GROUP_MINIMUMS = {
  blocks: 18,
  lists: 18,
  citations: 22,
  math: 12,
  footnotes: 11,
  tables: 14,
  inline: 12,
  raw: 30,
  escapes: 20,
  files: 6,
  'known-differences': 21,
  security: 2,
  manuscript: 31,
  divs: 34,
  spans: 22,
  attributes: 24,
  headings: 14,
  'math-labels': 10,
  comments: 12,
} as const;

export type FixtureGroup = keyof typeof GROUP_MINIMUMS;

export const FIXTURE_TAGS = [
  'known-difference',
  'pandoc-changes',
  'pandoc-error',
  'not-canonical',
] as const;

export type FixtureTag = (typeof FIXTURE_TAGS)[number];

/** One entry of manifest.json. */
export interface FixtureEntry {
  name: string;
  group: FixtureGroup;
  /** "tree": the input is a tree. "file": the input is a full file with front matter. */
  source?: 'tree' | 'file';
  rules: string[];
  tags: FixtureTag[];
  raw: string[];
  /**
   * The labels of the input (`listLabels`, docs/M2B-DESIGN.md Section 9.1), if the fixture checks
   * them. Each item is the source, the label and the prefix ("-" for null), separated by one space.
   * Then " footnote" or " unused" if the label is in a footnote or in a footnote with no reference.
   */
  labels?: string[];
  /**
   * The labels of the canonical output, if they are not in the order of `labels`. Example: the
   * writer puts a footnote definition with no reference at the end (rule N8), thus its labels come
   * after the labels of the last block.
   */
  outputLabels?: string[];
  description: string;
}

/** A Pandoc result of a fixture file. A fixture with the tag "pandoc-error" has an error. */
export type FixtureGolden = OracleDocument | { error: string };

/** A fixture with its files. */
export interface Fixture extends FixtureEntry {
  /** "<group>/<name>". */
  id: string;
  /** The input text. For the source "tree", the canonical output of the tree. */
  input: string;
  /** The input tree of the source "tree". Else null. */
  tree: MdRoot | null;
  /** The canonical output. */
  output: string;
  /** The Pandoc result of the input file. */
  inputGolden: FixtureGolden;
  /** The Pandoc result of the output file. */
  outputGolden: FixtureGolden;
}

export function readManifest(): FixtureEntry[] {
  const text = readFileSync(join(FIXTURE_DIR, 'manifest.json'), 'utf8');
  return (JSON.parse(text) as { fixtures: FixtureEntry[] }).fixtures;
}

/** The path of a fixture file with no extension. */
export function fixtureBase(entry: Pick<FixtureEntry, 'group' | 'name'>): string {
  return join(FIXTURE_DIR, entry.group, entry.name);
}

function readGolden(path: string): FixtureGolden {
  return JSON.parse(readFileSync(path, 'utf8')) as FixtureGolden;
}

/** Read the files of a fixture. Node does not remove a byte order mark from UTF-8 text. */
export function loadFixture(entry: FixtureEntry): Fixture {
  const base = fixtureBase(entry);
  const input = readFileSync(`${base}.md`, 'utf8');
  const hasOutput = existsSync(`${base}.out.md`);
  const inputGolden = readGolden(`${base}.pandoc.json`);
  return {
    ...entry,
    id: `${entry.group}/${entry.name}`,
    input,
    tree:
      entry.source === 'tree'
        ? (JSON.parse(readFileSync(`${base}.tree.json`, 'utf8')) as MdRoot)
        : null,
    output: hasOutput ? readFileSync(`${base}.out.md`, 'utf8') : input,
    inputGolden,
    outputGolden: hasOutput ? readGolden(`${base}.out.pandoc.json`) : inputGolden,
  };
}

export function loadFixtures(): Fixture[] {
  return readManifest().map(loadFixture);
}

/** All files in the fixture folder, relative to the folder, with "/" as the separator. */
export function listFixtureFiles(): string[] {
  const files: string[] = [];
  const stack = [FIXTURE_DIR];
  for (let dir = stack.pop(); dir !== undefined; dir = stack.pop()) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      if (item.isDirectory()) stack.push(path);
      else files.push(relative(FIXTURE_DIR, path).split('\\').join('/'));
    }
  }
  return files.sort();
}

/** The Markdown files of the fixture project (docs/M2-DESIGN.md Section 12.1). */
export function listProjectMarkdownFiles(): string[] {
  const root = join(REPO_ROOT, 'fixtures', 'projects', 'minimal');
  const files: string[] = [];
  const stack = [root];
  for (let dir = stack.pop(); dir !== undefined; dir = stack.pop()) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      if (item.isDirectory()) stack.push(path);
      else if (item.name.endsWith('.md')) files.push(path);
    }
  }
  return files.sort();
}

/**
 * Make the affix parser of the oracle (docs/M2-DESIGN.md Section 12.2, step 6).
 * The affix is the inline content of a paragraph. "x " in front of it stops block syntax.
 */
export function affixParser(parse: (body: string) => MdRoot): (affix: string) => MdInline[] {
  return (affix) => {
    const tree = parse(`x ${affix}`);
    const first = tree.children[0];
    if (first?.type !== 'paragraph') return [];
    const children = [...first.children];
    const head = children[0];
    if (head?.type === 'text') children[0] = { ...head, value: head.value.slice(1) };
    return children;
  };
}
