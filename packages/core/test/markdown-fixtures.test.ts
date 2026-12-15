// Tests of the Markdown fixture set (docs/M2-DESIGN.md Section 12.1).
//
// These tests check the fixture files and the manifest. They do not use the mapper, except for the
// lists of raw reasons. markdown-roundtrip.test.ts uses the fixtures.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RAW_BLOCK_REASONS, RAW_INLINE_REASONS } from '../src/markdown/index.js';
import {
  FIXTURE_DIR,
  FIXTURE_TAGS,
  GROUP_MINIMUMS,
  REPO_ROOT,
  fixtureBase,
  listFixtureFiles,
  readManifest,
  type FixtureEntry,
} from './helpers/markdown-fixtures.js';

const manifest = readManifest();

/**
 * The rule IDs that each need one or more fixtures: Sections 7 to 10 of docs/M2-DESIGN.md, and
 * the rule families of docs/M2B-DESIGN.md Section 12.1.
 */
const REQUIRED_RULE_RANGES: ReadonlyArray<readonly [string, number, number?]> = [
  ['B', 24],
  ['C', 12],
  ['X', 10],
  ['F', 8],
  ['T', 11],
  ['I', 10],
  ['P', 18],
  ['N', 20],
  ['W', 9],
  ['W', 35, 19],
  ['L', 8],
  ['AT', 10],
  ['D', 14],
  ['SP', 7],
  ['H', 6],
  ['MA', 5],
  ['CA', 6],
  ['LB', 9],
  ['E', 4],
  ['K', 11],
];

const REQUIRED_RULES = REQUIRED_RULE_RANGES.flatMap(([prefix, last, first = 1]) =>
  Array.from({ length: last - first + 1 }, (_, index) => `${prefix}${first + index}`),
);

/**
 * A fixture can also give a rule of Section 6 (M1 to M8), rule C13 or a writer rule W10 to W18.
 * Unit tests check these rules.
 */
const KNOWN_RULES = new Set([
  ...REQUIRED_RULES,
  ...Array.from({ length: 8 }, (_, index) => `M${index + 1}`),
  'C13',
  ...Array.from({ length: 9 }, (_, index) => `W${index + 10}`),
]);

/** The raw reasons that M2b changes. Each keeps a fixture in the group "raw" (Section 7.7). */
const M2B_RAW_REASONS = ['fenced-div', 'bracketed-span', 'heading-attributes', 'math-attributes'];

/** The form of an item of the field "labels" of a manifest entry. */
const LABEL_ITEM = /^(?:heading|equation|div|span|panel) \S+ \S+(?: footnote| unused)?$/;

const RAW_REASONS = new Set<string>([...RAW_BLOCK_REASONS, ...RAW_INLINE_REASONS]);

function id(entry: FixtureEntry): string {
  return `${entry.group}/${entry.name}`;
}

/** The files that an entry must have. */
function expectedFiles(entry: FixtureEntry): string[] {
  const base = `${entry.group}/${entry.name}`;
  const files = [`${base}.md`, `${base}.pandoc.json`];
  if (entry.source === 'tree') files.push(`${base}.tree.json`);
  if (entry.tags.includes('not-canonical')) files.push(`${base}.out.md`, `${base}.out.pandoc.json`);
  return files;
}

describe('the manifest of the Markdown fixtures', () => {
  it('has one entry for each group and name', () => {
    const ids = manifest.map(id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has only known groups, tags, sources, rule IDs and raw reasons', () => {
    for (const entry of manifest) {
      const where = id(entry);
      expect(Object.keys(GROUP_MINIMUMS), where).toContain(entry.group);
      expect(entry.name, where).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect([undefined, 'tree', 'file'], where).toContain(entry.source);
      expect(entry.description.length, where).toBeGreaterThan(0);
      expect(entry.rules.length, where).toBeGreaterThan(0);
      for (const tag of entry.tags) expect(FIXTURE_TAGS, where).toContain(tag);
      for (const rule of entry.rules) expect(KNOWN_RULES.has(rule), `${where}: ${rule}`).toBe(true);
      for (const reason of entry.raw) {
        expect(RAW_REASONS.has(reason), `${where}: ${reason}`).toBe(true);
      }
    }
  });

  it('has the minimum number of fixtures in each group, and 333 or more fixtures', () => {
    const counts = new Map<string, number>();
    for (const entry of manifest) counts.set(entry.group, (counts.get(entry.group) ?? 0) + 1);
    for (const [group, minimum] of Object.entries(GROUP_MINIMUMS)) {
      expect(counts.get(group) ?? 0, group).toBeGreaterThanOrEqual(minimum);
    }
    // M2a: 204 or more. M2b adds 129 or more (docs/M2B-DESIGN.md Section 12.1).
    expect(manifest.length).toBeGreaterThanOrEqual(333);
  });

  it('has one or more fixtures for each required rule ID', () => {
    const used = new Set(manifest.flatMap((entry) => entry.rules));
    expect(REQUIRED_RULES.filter((rule) => !used.has(rule))).toEqual([]);
  });

  it('has one or more fixtures for each raw block reason and each raw inline reason', () => {
    const used = new Set(manifest.flatMap((entry) => entry.raw));
    expect([...RAW_REASONS].filter((reason) => !used.has(reason))).toEqual([]);
  });

  it('keeps a fixture in the group "raw" for each raw reason that M2b changes', () => {
    const used = new Set(
      manifest.filter((entry) => entry.group === 'raw').flatMap((entry) => entry.raw),
    );
    expect(M2B_RAW_REASONS.filter((reason) => !used.has(reason))).toEqual([]);
  });

  it('gives the labels of a fixture in the correct form', () => {
    for (const entry of manifest.filter((item) => item.labels !== undefined)) {
      for (const label of entry.labels ?? []) expect(label, id(entry)).toMatch(LABEL_ITEM);
    }
    for (const entry of manifest.filter((item) => item.outputLabels !== undefined)) {
      expect(entry.labels, id(entry)).toBeDefined();
      expect([...(entry.outputLabels ?? [])].sort(), id(entry)).toEqual(
        [...(entry.labels ?? [])].sort(),
      );
    }
  });

  it('puts each case K1 to K11 in the group "known-differences" with the tag "known-difference"', () => {
    for (const entry of manifest.filter((item) => item.rules.some((rule) => /^K\d+$/.test(rule)))) {
      expect(entry.group, id(entry)).toBe('known-differences');
      expect(entry.tags, id(entry)).toContain('known-difference');
    }
  });

  it('gives the tag "pandoc-changes" only with the tags "known-difference" and "not-canonical"', () => {
    for (const entry of manifest.filter((item) => item.tags.includes('pandoc-changes'))) {
      expect(entry.tags, id(entry)).toContain('known-difference');
      expect(entry.tags, id(entry)).toContain('not-canonical');
    }
  });

  it('uses the source "file" for each fixture of the group "files"', () => {
    for (const entry of manifest) {
      expect(entry.group === 'files', id(entry)).toBe(entry.source === 'file');
    }
  });

  it('uses trees for each fixture of the group "escapes"', () => {
    for (const entry of manifest.filter((item) => item.group === 'escapes')) {
      expect(entry.source, id(entry)).toBe('tree');
    }
  });
});

describe('the files of the Markdown fixtures', () => {
  const files = listFixtureFiles();

  it('has the files of each manifest entry', () => {
    const present = new Set(files);
    const missing = manifest.flatMap(expectedFiles).filter((file) => !present.has(file));
    expect(missing).toEqual([]);
  });

  it('has no file that is not in the manifest', () => {
    const expected = new Set(['manifest.json', ...manifest.flatMap(expectedFiles)]);
    expect(files.filter((file) => !expected.has(file))).toEqual([]);
  });

  it('has an output file only if it is not equal to the input file', () => {
    for (const entry of manifest.filter((item) => item.tags.includes('not-canonical'))) {
      const base = fixtureBase(entry);
      const input = readFileSync(`${base}.md`);
      const output = readFileSync(`${base}.out.md`);
      expect(input.equals(output), id(entry)).toBe(false);
    }
  });

  it('contains only correct UTF-8 text', () => {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (const file of files) {
      const bytes = readFileSync(join(FIXTURE_DIR, file));
      expect(() => decoder.decode(bytes), file).not.toThrow();
    }
  });

  it('has CR characters and byte order marks only in the group "files"', () => {
    const special = new Set<string>();
    for (const file of files.filter((item) => item.endsWith('.md'))) {
      const text = readFileSync(join(FIXTURE_DIR, file), 'utf8');
      if (text.includes('\r') || text.startsWith('\ufeff')) special.add(file.split('/')[0] ?? '');
    }
    expect([...special]).toEqual(['files']);
  });

  it('is kept byte for byte by Git (".gitattributes" sets "-text")', () => {
    const lines = readFileSync(join(REPO_ROOT, '.gitattributes'), 'utf8').split('\n');
    expect(lines).toContain('packages/core/test/fixtures/markdown/** -text');
  });
});
