// Tests of the outline data (docs/M3-DESIGN.md Sections 8.3 and 9.1).

import { describe, expect, it } from 'vitest';
import {
  buildOutline,
  countManuscriptWords,
  partAtPosition,
  readMarkdownFile,
  type OutlineHeading,
} from '../src/index.js';

const TEXT = [
  'Intro words here.',
  '# One',
  'a b',
  '## Two',
  'c d e',
  '##### Deep',
  'f g',
  '## Four',
  'h',
  '# Five',
  'i',
  '',
].join('\n\n');

const WORDS = countManuscriptWords(readMarkdownFile(TEXT).tree);
const HEADINGS: OutlineHeading[] = WORDS.parts.map(({ level, title }) => ({ level, title }));

describe('buildOutline', () => {
  it('gives one row for each heading to level 4, with own and total words', () => {
    const outline = buildOutline(HEADINGS, WORDS);
    expect(outline.totalWords).toBe(WORDS.text);
    expect(outline.beforeFirstHeading).toBe(3);
    expect(
      outline.rows.map((row) => [
        row.headingIndex,
        row.level,
        row.title,
        row.ownWords,
        row.totalWords,
      ]),
    ).toEqual([
      [0, 1, 'One', 3, 12],
      // The level 5 heading counts in the part of its parent row.
      [1, 2, 'Two', 4 + 3, 7],
      [3, 2, 'Four', 2, 2],
      [4, 1, 'Five', 2, 2],
    ]);
  });

  it('marks the row that contains the cursor', () => {
    const current = (index: number | null): number[] =>
      buildOutline(HEADINGS, WORDS, { currentHeadingIndex: index })
        .rows.filter((row) => row.current)
        .map((row) => row.headingIndex);
    expect(current(null)).toEqual([]);
    expect(current(0)).toEqual([0]);
    // The cursor in the level 5 part is in the row of its parent.
    expect(current(2)).toEqual([1]);
    expect(current(4)).toEqual([4]);
  });

  it('gives no word counts if the word count does not agree with the headings', () => {
    const extra: OutlineHeading[] = [...HEADINGS, { level: 2, title: 'New' }];
    const outline = buildOutline(extra, WORDS);
    expect(outline.rows.every((row) => row.ownWords === null && row.totalWords === null)).toBe(
      true,
    );
    const changed = HEADINGS.map((heading, index) =>
      index === 0 ? { ...heading, level: 2 as const } : heading,
    );
    expect(buildOutline(changed, WORDS).rows[0]?.ownWords).toBeNull();
  });

  it('gives null counts before the first word count', () => {
    const outline = buildOutline(HEADINGS, null);
    expect(outline.totalWords).toBeNull();
    expect(outline.beforeFirstHeading).toBeNull();
    expect(outline.rows).toHaveLength(4);
  });

  it('shows a deep heading as a row if no row comes before it', () => {
    const headings: OutlineHeading[] = [
      { level: 6, title: 'Deep' },
      { level: 1, title: 'Top' },
    ];
    expect(buildOutline(headings, null).rows.map((row) => row.title)).toEqual(['Deep', 'Top']);
  });

  it('uses the maximum level of the options', () => {
    expect(buildOutline(HEADINGS, WORDS, { maxLevel: 1 }).rows.map((row) => row.ownWords)).toEqual([
      3 + 4 + 3 + 2,
      2,
    ]);
  });

  it('gives no rows for a file with no heading', () => {
    expect(buildOutline([], WORDS).rows).toEqual([]);
  });
});

describe('partAtPosition', () => {
  it('gives the last heading at or before the position', () => {
    const starts = [10, 20, 30];
    expect(partAtPosition(starts, 0)).toBeNull();
    expect(partAtPosition(starts, 10)).toBe(0);
    expect(partAtPosition(starts, 25)).toBe(1);
    expect(partAtPosition(starts, 99)).toBe(2);
    expect(partAtPosition([], 5)).toBeNull();
  });
});
