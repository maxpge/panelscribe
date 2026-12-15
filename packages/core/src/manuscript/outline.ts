// The data of the outline of a section (docs/M3-DESIGN.md Section 9.1).
//
// The editor gives the headings of its document and the newest word count of the worker. The function
// joins them by the heading index. It is pure, thus the outline of the section screen and the outline
// of the Result pane give the same rows.

import type { ManuscriptWordCount } from './word-count.js';

/** The deepest heading level that the outline shows (docs/M3-DESIGN.md Section 9.1). */
export const OUTLINE_MAX_LEVEL = 4;

/** One heading of the editor document, in document order. */
export interface OutlineHeading {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  /** The plain text of the heading. */
  title: string;
}

/** One row of the outline. */
export interface OutlineRow {
  /** The index of the heading in document order, from 0 (`WordCountPart.headingIndex`). */
  headingIndex: number;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  /**
   * The words from this heading to the next row of the outline. Deeper headings that the outline does not
   * show count in their parent row. Null if the word count does not agree with the headings.
   */
  ownWords: number | null;
  /** `ownWords` and the words of the deeper rows under this row. Null as for `ownWords`. */
  totalWords: number | null;
  /** True if the cursor is in this row. */
  current: boolean;
}

/** The outline of one file. */
export interface OutlineData {
  /** `ManuscriptWordCount.text`, or null before the first word count. */
  totalWords: number | null;
  /** The words before the first heading, or null. */
  beforeFirstHeading: number | null;
  rows: OutlineRow[];
}

export interface OutlineOptions {
  /** The index of the heading of the part that contains the cursor, or null before the first heading. */
  currentHeadingIndex?: number | null;
  /** The deepest level that the outline shows. The default is OUTLINE_MAX_LEVEL. */
  maxLevel?: number;
}

/**
 * Make the rows of the outline. The word counts apply only if the word count has one part for each
 * heading with the same level. Else the counts are null: the worker result is older than the document,
 * and the outline shows the counts again after the next save.
 */
export function buildOutline(
  headings: readonly OutlineHeading[],
  words: ManuscriptWordCount | null,
  options: OutlineOptions = {},
): OutlineData {
  const maxLevel = options.maxLevel ?? OUTLINE_MAX_LEVEL;
  const current = options.currentHeadingIndex ?? null;
  const parts = words?.parts ?? null;
  const counted =
    parts !== null &&
    parts.length === headings.length &&
    parts.every((part, index) => part.level === headings[index]?.level);
  const rows: OutlineRow[] = [];
  let row: OutlineRow | null = null;
  let currentRow: OutlineRow | null = null;
  for (const [index, heading] of headings.entries()) {
    const own = counted ? (parts[index]?.own ?? 0) : null;
    if (heading.level <= maxLevel || row === null) {
      row = {
        headingIndex: index,
        level: heading.level,
        title: heading.title,
        ownWords: own,
        totalWords: own,
        current: false,
      };
      rows.push(row);
    } else if (row.ownWords !== null && own !== null) {
      // A deeper heading counts in the part of its parent row.
      row.ownWords += own;
      row.totalWords = row.ownWords;
    }
    if (current !== null && index <= current) currentRow = row;
  }
  if (currentRow !== null) currentRow.current = true;
  // The total of each row: its own words and the words of the deeper rows that follow it.
  const open: OutlineRow[] = [];
  for (const item of rows) {
    while (open.length > 0 && (open[open.length - 1] as OutlineRow).level >= item.level) open.pop();
    for (const parent of open) {
      if (parent.totalWords !== null && item.ownWords !== null) parent.totalWords += item.ownWords;
    }
    open.push(item);
  }
  return {
    totalWords: words?.text ?? null,
    beforeFirstHeading: words === null ? null : words.beforeFirstHeading,
    rows,
  };
}

/**
 * Give the index of the heading of the part that contains a position, or null before the first heading.
 * `headingStarts` are the document positions of the headings, in order.
 */
export function partAtPosition(headingStarts: readonly number[], position: number): number | null {
  let low = 0;
  let high = headingStarts.length - 1;
  let found: number | null = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((headingStarts[middle] as number) <= position) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}
